import type { Liquid } from 'liquidjs'
import type {CollectionSlug, Payload, SendEmailOptions, Where} from 'payload';

import { AtomicUpdateUnavailableError, claimUpdate } from '@xtr-dev/payload-tx'

import type {
  BaseEmailDocument,
  BaseEmailTemplateDocument,
  EmailLayout,
  MailingService as IMailingService,
  MailingPluginConfig, RetryFailedEmailsOptions, TemplateVariables
} from '../types/index.js'
import type { MustacheModule, TemplateEngineAdapter } from './templateEngines.js'

import { withIntlFallback } from '../utils/formatOptions.js'
import { resolveCollectionSlug, sanitizeDisplayName, stripLineBreaks } from '../utils/helpers.js'
import { SKIP_EMAIL_JOB_CONTEXT_KEY } from '../utils/jobContext.js'
import { findEmailJobs } from '../utils/jobScheduler.js'
import { createContextLogger } from '../utils/logger.js'
import { resolvePartVariables } from '../utils/perPart.js'
import { serializeRichTextToHTML, serializeRichTextToText } from '../utils/richTextSerializer.js'
import {
  CustomRendererAdapter,
  LiquidEngineAdapter,
  MustacheEngineAdapter,
  SimpleEngineAdapter,
  TemplateRenderError,
} from './templateEngines.js'

/** Default `retryDelay`: five minutes. */
const DEFAULT_RETRY_DELAY_MS = 300000

/** Default `processingTimeout`: fifteen minutes. */
const DEFAULT_PROCESSING_TIMEOUT_MS = 900000

/** Upper bound on stale `processing` emails recovered per processEmails/retryFailedEmails call. */
const MAX_STALE_CLAIMS_RECOVERED = 50

export class MailingService implements IMailingService {
  private config: MailingPluginConfig
  // Lazily-built engine adapters, cached after first use. `simpleAdapter` has no
  // dependencies to load and doubles as the fallback when an optional engine
  // package is missing or a render throws.
  private customAdapter: null | TemplateEngineAdapter = null
  private emailsCollection: string
  private liquid: false | Liquid | null = null
  private liquidAdapter: null | TemplateEngineAdapter = null
  // Separate engine with auto HTML-escaping enabled, used when substituting
  // variables into the HTML body so untrusted values cannot inject markup.
  private liquidEscaped: false | Liquid | null = null
  // Shared in-flight promise for LiquidJS initialization. Concurrent first
  // callers await this single promise so the dynamic `import('liquidjs')` and
  // engine construction run exactly once, even when several emails render
  // before initialization completes.
  private liquidInitPromise: null | Promise<void> = null
  private logger: ReturnType<typeof createContextLogger>
  private mustacheAdapter: null | TemplateEngineAdapter = null
  private mustacheModule: false | MustacheModule | null = null
  private readonly simpleAdapter: TemplateEngineAdapter = new SimpleEngineAdapter()
  private templatesCollection: string
  public payload: Payload

  constructor(payload: Payload, config: MailingPluginConfig) {
    this.payload = payload
    this.config = config

    this.templatesCollection = resolveCollectionSlug(config.collections?.templates, 'email-templates')
    this.emailsCollection = resolveCollectionSlug(config.collections?.emails, 'emails')

    this.logger = createContextLogger(payload, 'MAILING')

    // Use Payload's configured email adapter
    if (!this.payload.email) {
      throw new Error('Payload email configuration is required. Please configure email in your Payload config.')
    }
  }

  /**
   * Claims an email for one send attempt by moving it from `expectedStatus` to
   * `processing`, and tells whether this caller got it.
   *
   * Several runs can pick the same email: overlapping `processEmails()` calls,
   * two jobs for one email, a job next to a `processEmails()` call. The claim
   * is what makes them send it once. It is a single conditional statement
   * (`claimUpdate`): the database changes the row only while it still has
   * `expectedStatus`, so of any number of concurrent claims exactly one changes
   * it and the others are told they did not. Payload's own bulk `update` cannot
   * do this: it first selects the matching documents and then updates each one
   * by id, so every run that selected the row before the first update goes on
   * to "win".
   *
   * `expectedAttempts` narrows the claim to one particular attempt: the email
   * must also still have that `attempts` count. A caller that read the email
   * (or a job that was queued for it) at some earlier moment passes the count
   * it saw. If another run has sent, or failed to send, the email since then,
   * the count has moved and the claim fails, so an outdated job cannot retry an
   * email before the `retryDelay` of its latest attempt has passed. An email
   * that was never attempted can have `attempts` 0 or no value at all, and both
   * are accepted for an expected count of 0.
   *
   * The claim writes straight to the database, which also keeps it from
   * rewriting the email's recipients: `to`, `cc` and `bcc` are stored as rows
   * of their own that a document update deletes and inserts again, and on a
   * database without transactions two such updates at once left every address
   * stored several times.
   *
   * @returns `true` if this run won the claim, `false` if another run already
   *   claimed it (or the email no longer matches).
   */
  private async claimEmail(
    emailId: string,
    expectedStatus: 'failed' | 'pending',
    expectedAttempts?: null | number,
  ): Promise<boolean> {
    const set = { lastAttemptAt: new Date(), status: 'processing' }

    // "Never attempted" is stored as 0 by the field's default and as an empty
    // field on documents written without it, so both forms are tried. Each try
    // is atomic by itself and at most one of them can match.
    const attemptForms: (null | number | undefined)[] =
      expectedAttempts === undefined ? [undefined] : expectedAttempts ? [expectedAttempts] : [0, null]

    try {
      for (const attempts of attemptForms) {
        const claimed = await claimUpdate(this.payload, {
          id: emailId,
          collection: this.emailsCollection,
          onlyIf: attempts === undefined ? { status: expectedStatus } : { attempts, status: expectedStatus },
          set,
        })
        if (claimed) {
          return true
        }
      }
      return false
    } catch (error) {
      if (!(error instanceof AtomicUpdateUnavailableError)) {
        throw error
      }
    }

    // Only reached on a database adapter `claimUpdate` has no atomic statement
    // for (anything but Payload's Postgres, SQLite and MongoDB adapters). The
    // guarded bulk update narrows the window in which two runs both claim the
    // email, but cannot close it.
    const conditions: Where[] = [{ id: { equals: emailId } }, { status: { equals: expectedStatus } }]
    if (expectedAttempts !== undefined) {
      conditions.push(
        expectedAttempts
          ? { attempts: { equals: expectedAttempts } }
          : { or: [{ attempts: { equals: 0 } }, { attempts: { exists: false } }] },
      )
    }
    const { docs } = await this.payload.update({
      collection: this.emailsCollection,
      data: {
        lastAttemptAt: set.lastAttemptAt.toISOString(),
        status: 'processing',
      },
      where: { and: conditions },
    })

    return docs.length > 0
  }

  private ensureInitialized(): void {
    if (!this.payload || !this.payload.db) {
      throw new Error('MailingService payload not properly initialized')
    }
    if (!this.payload.email) {
      throw new Error('Email adapter not configured. Please ensure Payload has email configured.')
    }
  }

  private async ensureLiquidJSInitialized(): Promise<void> {
    if (this.liquid !== null) {return} // Already initialized or failed

    // Cache the initialization promise so concurrent first callers all await
    // the same run instead of each importing liquidjs and constructing their
    // own engines (the last writer would otherwise win and the others' engines
    // would be discarded mid-render).
    if (!this.liquidInitPromise) {
      this.liquidInitPromise = this.initializeLiquidJS()
    }

    await this.liquidInitPromise
  }

  /**
   * Formats an email address with optional display name
   */
  private formatEmailAddress(email: string, displayName?: null | string): string {
    if (displayName && displayName.trim()) {
      const sanitizedName = this.sanitizeDisplayName(displayName)
      return `"${sanitizedName}" <${email}>`
    }
    return email
  }

  /**
   * The sender of an email that has no `from` of its own: the plugin's
   * `defaultFrom` (with `defaultFromName`), and without that the default
   * sender of Payload's email adapter (`defaultFromAddress`, with the plugin's
   * `defaultFromName` or else the adapter's `defaultFromName`). The adapter's
   * default is what Payload's own `sendEmail` uses for a message without a
   * sender, so a host that configured it there does not have to repeat it in
   * the plugin options. Returns '' when neither is set.
   */
  private getDefaultFrom(): string {
    const fromEmail = this.config.defaultFrom
    const fromName = this.config.defaultFromName

    if (fromEmail) {
      return this.formatEmailAddress(fromEmail, fromName)
    }

    const adapter = this.payload.email as { defaultFromAddress?: unknown; defaultFromName?: unknown } | undefined
    if (typeof adapter?.defaultFromAddress === 'string' && adapter.defaultFromAddress) {
      const adapterName = typeof adapter.defaultFromName === 'string' ? adapter.defaultFromName : undefined
      return this.formatEmailAddress(adapter.defaultFromAddress, fromName && fromName.trim() ? fromName : adapterName)
    }

    return ''
  }

  /**
   * Selects (and caches) the template engine adapter for the configured engine.
   * A custom `templateRenderer` hook takes precedence over the built-in engines.
   * When an optional engine package is missing, the simple replacer is used as a
   * fallback, preserving the behaviour from before engines were adapter-based.
   */
  private async getEngineAdapter(): Promise<TemplateEngineAdapter> {
    if (this.config.templateRenderer) {
      if (!this.customAdapter) {
        this.customAdapter = new CustomRendererAdapter(
          this.config.templateRenderer,
          (message, error) => this.logger.error(message, error),
          this.config.strictTemplates === true,
        )
      }
      return this.customAdapter
    }

    const engine = this.config.templateEngine || 'liquidjs'

    if (engine === 'liquidjs') {
      await this.ensureLiquidJSInitialized()
      if (this.liquid && this.liquidEscaped) {
        if (!this.liquidAdapter) {
          this.liquidAdapter = new LiquidEngineAdapter(
            this.liquid,
            this.liquidEscaped,
            this.simpleAdapter,
            (message, error) => this.logger.error(message, error),
            this.config.strictTemplates === true,
          )
        }
        return this.liquidAdapter
      }
      // LiquidJS failed to load; fall back to the simple replacer, unless strict
      // mode asks for failures instead of degraded output.
      if (this.config.strictTemplates) {
        throw new TemplateRenderError('LiquidJS', new Error('the liquidjs package could not be loaded'))
      }
      return this.simpleAdapter
    }

    if (engine === 'mustache') {
      const mustache = await this.loadMustache()
      if (mustache) {
        if (!this.mustacheAdapter) {
          this.mustacheAdapter = new MustacheEngineAdapter(
            mustache,
            this.simpleAdapter,
            (message, error) => this.logger.error(message, error),
            this.config.strictTemplates === true,
          )
        }
        return this.mustacheAdapter
      }
      // Mustache failed to load; fall back to the simple replacer, unless strict
      // mode asks for failures instead of degraded output.
      if (this.config.strictTemplates) {
        throw new TemplateRenderError('Mustache', new Error('the mustache package could not be loaded'))
      }
      return this.simpleAdapter
    }

    return this.simpleAdapter
  }

  /**
   * Send attempts allowed before an email is marked `failed` (`retryAttempts`,
   * default 3). Only a missing option gets the default: `0` means what it
   * says, no retries, and behaves like `1` because the first attempt is always
   * made.
   */
  private getMaxAttempts(): number {
    return this.config.retryAttempts ?? 3
  }

  /**
   * How long in ms an email may stay `processing` before its claim counts as
   * abandoned (`processingTimeout`, default 15 minutes). See recoverStaleClaims.
   */
  private getProcessingTimeout(): number {
    return this.config.processingTimeout ?? DEFAULT_PROCESSING_TIMEOUT_MS
  }

  /** Minimum time in ms between two send attempts of one email (`retryDelay`, default 5 minutes). */
  private getRetryDelay(): number {
    return this.config.retryDelay ?? DEFAULT_RETRY_DELAY_MS
  }

  private async getTemplateBySlug(templateSlug: string): Promise<BaseEmailTemplateDocument | null> {
    let docs
    try {
      ;({ docs } = await this.payload.find({
        collection: this.templatesCollection as any,
        limit: 1,
        where: {
          slug: {
            equals: templateSlug,
          },
        },
      }))
    } catch (error) {
      // A query failure (e.g. DB connectivity) is a genuine error, not a
      // missing template. Log and rethrow so callers can surface it instead of
      // silently treating it as "template not found".
      this.logger.error(`Failed to query template with slug '${templateSlug}':`, error)
      throw error
    }

    return docs.length > 0 ? docs[0] as BaseEmailTemplateDocument : null
  }

  private async incrementAttempts(emailId: string): Promise<number> {
    const email = await this.payload.findByID({
      id: emailId,
      collection: this.emailsCollection,
    })

    const newAttempts = ((email as any).attempts || 0) + 1

    await this.payload.update({
      id: emailId,
      collection: this.emailsCollection,
      data: {
        attempts: newAttempts,
      },
    })

    return newAttempts
  }

  /**
   * Performs the one-time LiquidJS engine setup. Invoked through the cached
   * `liquidInitPromise` so the dynamic import and engine construction never run
   * concurrently.
   */
  private async initializeLiquidJS(): Promise<void> {
    try {
      const liquidModule = await import('liquidjs')
      const { Liquid: LiquidEngine } = liquidModule

      // Two engines share identical filters but differ in output handling:
      // `liquid` emits variable output verbatim (correct for plain-text bodies
      // and subjects), while `liquidEscaped` HTML-escapes every `{{ output }}`
      // so untrusted variables cannot inject markup into the HTML body. Authors
      // opt back into raw HTML per-variable with the `| raw` filter.
      // In strict mode an unknown filter is an error too, instead of being
      // silently skipped (liquidjs' default).
      const strictFilters = this.config.strictTemplates === true
      this.liquid = new LiquidEngine({ strictFilters })
      this.liquidEscaped = new LiquidEngine({ outputEscape: 'escape', strictFilters })

      this.registerLiquidFilters(this.liquid)
      this.registerLiquidFilters(this.liquidEscaped)
    } catch (error) {
      this.logger.warn('LiquidJS not available. Falling back to simple variable replacement. Install liquidjs or use a different templateEngine.', error)
      // Mark both as failed to avoid retries.
      this.liquid = false
      this.liquidEscaped = false
    }
  }

  /**
   * Dynamically imports the optional `mustache` package, caching the result.
   * Returns `null` (and warns once) when the package is not installed.
   */
  private async loadMustache(): Promise<MustacheModule | null> {
    if (this.mustacheModule !== null) {
      return this.mustacheModule || null
    }
    try {
      const mustacheModule = await import('mustache')
      this.mustacheModule = (mustacheModule.default || mustacheModule) as MustacheModule
      return this.mustacheModule
    } catch (error) {
      this.logger.warn('Mustache not available. Falling back to simple variable replacement. Install mustache package.', error)
      this.mustacheModule = false
      return null
    }
  }

  /**
   * Releases emails whose send was interrupted: a process that crashes (or is
   * killed) between the `processing` claim and the final status update leaves
   * the email `processing`, and no run would ever claim it again.
   *
   * A claim stamps `lastAttemptAt`, so an email still `processing` more than
   * `processingTimeout` after it was claimed is treated as abandoned (rows
   * without `lastAttemptAt` fall back to `updatedAt`). The interrupted try
   * counts as a failed attempt: the email goes back to `pending` with a delayed
   * retry job, or to `failed` once `retryAttempts` are used up, exactly like a
   * send error. `lastAttemptAt` keeps the interrupted claim's time, so the
   * `retryDelay` wait is measured from that try.
   *
   * Each release is one conditional statement (`claimUpdate`) that changes the
   * row only while it is still `processing` with the `lastAttemptAt` and
   * `attempts` that were just read. Concurrent recoveries therefore release a
   * row once (and queue one retry job), and a row that was finished, or was
   * released and claimed again, since the read is left alone. A send that
   * genuinely runs longer than `processingTimeout` can be released and sent a
   * second time, which is why the default is generous.
   */
  private async recoverStaleClaims(): Promise<void> {
    const staleBefore = new Date(Date.now() - this.getProcessingTimeout()).toISOString()
    const isStale: Where = {
      and: [
        {
          status: {
            equals: 'processing',
          },
        },
        {
          or: [
            {
              lastAttemptAt: {
                less_than_equal: staleBefore,
              },
            },
            {
              and: [
                {
                  lastAttemptAt: {
                    exists: false,
                  },
                },
                {
                  updatedAt: {
                    less_than_equal: staleBefore,
                  },
                },
              ],
            },
          ],
        },
      ],
    }

    const { docs: staleEmails } = await this.payload.find({
      collection: this.emailsCollection,
      depth: 0,
      limit: MAX_STALE_CLAIMS_RECOVERED,
      sort: 'lastAttemptAt',
      where: isStale,
    })

    for (const email of staleEmails) {
      const attempts = ((email as any).attempts || 0) + 1
      const willRetry = attempts < this.getMaxAttempts()

      const error = `Send interrupted: the email was still processing ${this.getProcessingTimeout()} ms after it was claimed (the process probably crashed); it may or may not have been delivered`
      const status = willRetry ? 'pending' : 'failed'

      let released: boolean
      try {
        // No hook runs for this write, so the Emails afterChange hook does not
        // queue an undelayed job next to the delayed retry job queued below.
        released = await claimUpdate(this.payload, {
          id: email.id,
          collection: this.emailsCollection,
          onlyIf: {
            attempts: (email as any).attempts ?? null,
            lastAttemptAt: (email as any).lastAttemptAt ?? null,
            status: 'processing',
          },
          set: { attempts, error, status },
        })
      } catch (claimError) {
        if (!(claimError instanceof AtomicUpdateUnavailableError)) {
          throw claimError
        }
        // The adapter has no atomic statement (see claimEmail): release with a
        // bulk update guarded on the row still being stale, which two
        // recoveries at the same moment can both pass.
        const { docs } = await this.payload.update({
          collection: this.emailsCollection,
          // Keeps the afterChange hook from queueing an undelayed job; the
          // retry job is queued below with the retry delay.
          context: { [SKIP_EMAIL_JOB_CONTEXT_KEY]: true },
          data: { attempts, error, status },
          where: {
            and: [
              {
                id: {
                  equals: email.id,
                },
              },
              isStale,
            ],
          },
        })
        released = docs.length > 0
      }

      if (!released) {
        continue
      }

      this.logger.warn(`Email ${email.id} was stuck in processing; released it as ${willRetry ? 'pending' : 'failed'}`)
      if (willRetry) {
        await this.scheduleRetry(String(email.id), attempts)
      }
    }
  }

  /**
   * Registers the built-in template filters (equivalent to Handlebars helpers)
   * on a LiquidJS engine instance.
   *
   * `formatDate` and `formatCurrency` use the plugin's `locale`, `currency` and
   * `timeZone` options; a template can override the locale (and currency) per
   * call through an extra filter argument. Without those options the output is
   * the same as in earlier releases (runtime locale for "short" and the default
   * format, en-US for "long", USD for currency).
   */
  private registerLiquidFilters(engine: Liquid): void {
    const { currency: defaultCurrency = 'USD', locale: defaultLocale, timeZone } = this.config
    const zone = timeZone ? { timeZone } : {}

    const formatDate = (d: Date, format: string | undefined, locale: string | undefined): string => {
      if (format === 'short') {
        return d.toLocaleDateString(locale, zone)
      }
      if (format === 'long') {
        return d.toLocaleDateString(locale || 'en-US', {
          day: 'numeric',
          month: 'long',
          year: 'numeric',
          ...zone,
        })
      }
      return d.toLocaleString(locale, zone)
    }

    // A bad locale or currency passed as a filter argument falls back to the
    // configured defaults (validated at plugin init) instead of failing the
    // whole render, which would send the template through the simple replacer.
    engine.registerFilter('formatDate', (date: any, format?: string, locale?: string) => {
      if (!date) {return ''}
      const d = new Date(date)
      return withIntlFallback(
        () => formatDate(d, format, locale || defaultLocale),
        () => formatDate(d, format, defaultLocale),
      )
    })

    engine.registerFilter('formatCurrency', (amount: any, currency?: string, locale?: string) => {
      if (typeof amount !== 'number') {return amount}
      const format = (useLocale: string, useCurrency: string) =>
        new Intl.NumberFormat(useLocale, { currency: useCurrency, style: 'currency' }).format(amount)
      return withIntlFallback(
        () => format(locale || defaultLocale || 'en-US', currency || defaultCurrency),
        () => format(defaultLocale || 'en-US', defaultCurrency),
      )
    })

    engine.registerFilter('capitalize', (str: any) => {
      if (typeof str !== 'string') {return str}
      return str.charAt(0).toUpperCase() + str.slice(1)
    })
  }

  private async renderEmailTemplate(template: BaseEmailTemplateDocument, variables: Record<string, any> = {}): Promise<{ html: string; text: string }> {
    if (!template.content) {
      return { html: '', text: '' }
    }

    const adapter = await this.getEngineAdapter()

    // Serialize richtext to HTML and text. The HTML body leaves the engine's
    // own template tags unescaped so expressions like `{% if n > 5 %}` parse;
    // the fully escaped serialization is what an adapter falls back to when the
    // body does not parse, so markup inside a broken tag is never sent raw.
    // Both HTML variants render links the same way (fields.url, autolink,
    // resolveInternalLink).
    const serializeOptions = { resolveInternalLink: this.config.resolveInternalLink }
    const templateSyntax = adapter.templateSyntax || 'none'
    const escapedHtml = serializeRichTextToHTML(template.content, serializeOptions)
    let html = templateSyntax === 'none'
      ? escapedHtml
      : serializeRichTextToHTML(template.content, { ...serializeOptions, templateSyntax })
    let text = serializeRichTextToText(template.content, serializeOptions)

    // Variables made with perPart() carry a separate value for each MIME part,
    // so markup meant for the HTML body never shows up in the text body.
    const htmlVariables = resolvePartVariables(variables, 'html')
    const textVariables = resolvePartVariables(variables, 'text')

    // Apply template variables to the rendered content. Only the HTML body
    // escapes substituted values — the plain-text body must keep characters
    // like `&` verbatim, otherwise recipients see literal entities (`&amp;`).
    html = await adapter.renderHtml(html, htmlVariables, escapedHtml)
    text = await adapter.render(text, textVariables)

    // Wrap the rendered body in the resolved layout, if any. The body is the
    // `content` slot and is injected verbatim — it was already escaped during
    // its own render pass — while the layout's own variables are HTML-escaped
    // (HTML layout) or emitted verbatim (text layout). Each engine adapter
    // applies that split according to its own escaping model.
    const layout = this.resolveLayout(template)
    if (layout) {
      html = await adapter.composeLayout(layout.html, html, htmlVariables, true)

      // Only wrap plain text when the layout defines a text variant; otherwise
      // keep the unwrapped body so the text/MIME alternative matches today's output.
      if (layout.text) {
        text = await adapter.composeLayout(layout.text, text, textVariables, false)
      }
    }

    return { html, text }
  }

  /**
   * Resolves which configured layout (if any) applies to a template.
   *
   * Precedence: the template's own `layout` field wins, falling back to the
   * plugin's `defaultLayout` when the template leaves it at "default"/unset.
   * The "none" value explicitly opts out, even when a `defaultLayout` exists.
   * Returns `null` when no layout applies, in which case the body renders
   * exactly as it did before layouts existed (full back-compat).
   */
  private resolveLayout(template: BaseEmailTemplateDocument): EmailLayout | null {
    const layouts = this.config.layouts
    if (!layouts) {
      return null
    }

    const templateChoice = template.layout

    // 'none' is an explicit opt-out that overrides any configured defaultLayout.
    if (templateChoice === 'none') {
      return null
    }

    // A named choice other than the "use default" sentinel selects directly;
    // anything else (the 'default' sentinel, null, undefined) defers to
    // defaultLayout.
    const layoutName =
      templateChoice && templateChoice !== 'default' ? templateChoice : this.config.defaultLayout

    if (!layoutName) {
      return null
    }

    const layout = layouts[layoutName]
    if (!layout) {
      this.logger.warn(`Email layout '${layoutName}' is not configured. Sending without a layout.`)
      return null
    }

    return layout
  }

  /**
   * Sanitizes a display name for use in email headers to prevent header injection
   * Uses the centralized sanitization utility with quote escaping for headers
   */
  private sanitizeDisplayName(name: string): string {
    return sanitizeDisplayName(name, true) // escapeQuotes = true for email headers
  }

  /**
   * Queues a `process-email` job that retries a failed send once `retryDelay`
   * has passed (the job's `waitUntil`), so retries happen without the host
   * calling `processEmails()`. The job goes to the queue of the email's most
   * recent job, so a per-send `queue` override is kept, falling back to the
   * plugin's `queue`.
   *
   * The job is not a send guarantee on its own and does not need to be unique:
   * whichever run (this job, a `processEmails()` call, ...) wins the atomic
   * `pending` -> `processing` claim sends the email, and the others skip it.
   * When jobs are not configured or queueing fails, `processEmails()` still
   * picks the email up once `retryDelay` has passed.
   *
   * `attempts` is the email's count after the failed try. It travels in the
   * job's input, and the job only claims the email while the count is still
   * that one (see claimEmail), so the job does nothing if another run has
   * handled this retry before the job came up.
   */
  private async scheduleRetry(emailId: string, attempts: number): Promise<void> {
    if (!this.payload.jobs) {
      return
    }

    try {
      let queue = this.config.queue || 'default'
      // Finished jobs count here: the queue of the email's last job, run or not,
      // is the one its retry belongs on.
      const { docs: existingJobs } = await findEmailJobs(this.payload, emailId, { includeFinished: true })
      if (typeof existingJobs[0]?.queue === 'string' && existingJobs[0].queue) {
        queue = existingJobs[0].queue
      }

      const waitUntil = new Date(Date.now() + this.getRetryDelay())
      const job = await this.payload.jobs.queue({
        input: { attempts, emailId },
        queue,
        task: 'process-email',
        waitUntil,
      })
      this.logger.info(`Email ${emailId} send failed; retry job ${job.id} queued for ${waitUntil.toISOString()}`)
    } catch (error) {
      this.logger.error(`Failed to queue a retry job for email ${emailId}; processEmails() will still retry it:`, error)
    }
  }

  async processEmailItem(
    emailId: string,
    expectedStatus: 'failed' | 'pending' = 'pending',
    expectedAttempts?: null | number,
  ): Promise<void> {
    // Win the atomic claim before doing any work; if a concurrent run already
    // claimed this row, skip it so the email is never sent twice.
    const claimed = await this.claimEmail(emailId, expectedStatus, expectedAttempts)
    if (!claimed) {
      return
    }

    try {
      const email = await this.payload.findByID({
        id: emailId,
        collection: this.emailsCollection,
        depth: 1,
      }) as BaseEmailDocument

      // Combine from and fromName for nodemailer using proper sanitization
      let fromField: string
      if (email.from) {
        fromField = this.formatEmailAddress(email.from, email.fromName)
      } else {
        fromField = this.getDefaultFrom()
      }

      let mailOptions: SendEmailOptions = {
        bcc: email.bcc || undefined,
        cc: email.cc || undefined,
        from: fromField,
        html: email.html,
        replyTo: email.replyTo || undefined,
        // The stored subject is whatever the template rendered or the caller
        // passed; as a header it must be a single line.
        subject: typeof email.subject === 'string' ? stripLineBreaks(email.subject) : email.subject,
        text: email.text || undefined,
        to: email.to,
      }

      if (!mailOptions.from) {
        throw new Error('Email from field is required')
      }
      if (!mailOptions.to || (Array.isArray(mailOptions.to) && mailOptions.to.length === 0)) {
        throw new Error('Email to field is required')
      }
      if (!mailOptions.subject) {
        throw new Error('Email subject is required')
      }
      if (!mailOptions.html && !mailOptions.text) {
        throw new Error('Email content is required')
      }

      // Call beforeSend hook if configured
      if (this.config.beforeSend) {
        try {
          mailOptions = await this.config.beforeSend(mailOptions, email)

          // Validate required properties remain intact after hook execution
          if (!mailOptions.from) {
            throw new Error('beforeSend hook must not remove the "from" property')
          }
          if (!mailOptions.to || (Array.isArray(mailOptions.to) && mailOptions.to.length === 0)) {
            throw new Error('beforeSend hook must not remove or empty the "to" property')
          }
          if (!mailOptions.subject) {
            throw new Error('beforeSend hook must not remove the "subject" property')
          }
          if (!mailOptions.html && !mailOptions.text) {
            throw new Error('beforeSend hook must not remove both "html" and "text" properties')
          }
        } catch (error) {
          this.logger.error('Error in beforeSend hook:', error)
          throw new Error(`beforeSend hook failed: ${error instanceof Error ? error.message : 'Unknown error'}`)
        }
      }

      // The hook may have set a subject of its own; it gets the same
      // single-line treatment before the message leaves.
      if (typeof mailOptions.subject === 'string') {
        mailOptions.subject = stripLineBreaks(mailOptions.subject)
      }

      // Send email using Payload's email adapter
      await this.payload.email.sendEmail(mailOptions)

      await this.payload.update({
        id: emailId,
        collection: this.emailsCollection,
        data: {
          error: null,
          sentAt: new Date().toISOString(),
          status: 'sent',
        },
      })

    } catch (error) {
      const attempts = await this.incrementAttempts(emailId)
      const willRetry = attempts < this.getMaxAttempts()

      await this.payload.update({
        id: emailId,
        collection: this.emailsCollection,
        // The retry job is queued below with the retry delay. Without this flag
        // the Emails afterChange hook would see the row go back to `pending` and
        // queue an undelayed job of its own (or, inside a job run, find the job
        // that is still running and queue nothing).
        context: { [SKIP_EMAIL_JOB_CONTEXT_KEY]: true },
        data: {
          error: error instanceof Error ? error.message : 'Unknown error',
          lastAttemptAt: new Date().toISOString(),
          status: willRetry ? 'pending' : 'failed',
        },
      })

      if (willRetry) {
        await this.scheduleRetry(emailId, attempts)
      } else {
        this.logger.error(`Email ${emailId} failed permanently after ${attempts} attempts:`, error)
      }
    }
  }

  async processEmails(): Promise<void> {
    this.ensureInitialized()
    await this.recoverStaleClaims()
    const currentTime = new Date().toISOString()
    const retryTime = new Date(Date.now() - this.getRetryDelay()).toISOString()

    // Each invocation processes at most 50 due-pending emails (highest priority,
    // oldest first). This bounds the work and memory of a single run; a backlog
    // larger than the cap is drained across successive calls. Drive repeated
    // calls from a scheduled job to keep a large queue moving.
    const { docs: pendingEmails } = await this.payload.find({
      collection: this.emailsCollection,
      limit: 50,
      // Local API multi-field sort is an array; a comma string is one field name.
      sort: ['priority', 'createdAt'],
      where: {
        and: [
          {
            status: {
              equals: 'pending',
            },
          },
          {
            or: [
              {
                scheduledAt: {
                  exists: false,
                },
              },
              {
                scheduledAt: {
                  less_than_equal: currentTime,
                },
              },
            ],
          },
          // An email that already failed a send waits `retryDelay` after that
          // attempt before it is tried again, matching the delayed retry job.
          {
            or: [
              {
                attempts: {
                  exists: false,
                },
              },
              {
                attempts: {
                  equals: 0,
                },
              },
              {
                lastAttemptAt: {
                  exists: false,
                },
              },
              {
                lastAttemptAt: {
                  less_than_equal: retryTime,
                },
              },
            ],
          },
        ],
      },
    })

    for (const email of pendingEmails) {
      // Claiming with the `attempts` count this query returned skips an email
      // that another run sent, or failed to send, after the query ran.
      await this.processEmailItem(String(email.id), 'pending', (email as any).attempts ?? null)
    }
  }

  async renderTemplate(templateSlug: string, variables: TemplateVariables): Promise<{ html: string; subject: string; text: string }> {
    this.ensureInitialized()
    const template = await this.getTemplateBySlug(templateSlug)

    if (!template) {
      throw new Error(`Email template not found: ${templateSlug}`)
    }

    return this.renderTemplateDocument(template, variables)
  }

  /**
   * Render a template document (for when you already have the template loaded)
   * This avoids duplicate template lookups
   * @internal
   */
  async renderTemplateDocument(template: BaseEmailTemplateDocument, variables: TemplateVariables): Promise<{ html: string; subject: string; text: string }> {
    this.ensureInitialized()

    const adapter = await this.getEngineAdapter()
    const emailContent = await this.renderEmailTemplate(template, variables)
    // The subject is plain text, so it uses the text value of perPart() variables.
    const subject = await adapter.render(template.subject || '', resolvePartVariables(variables, 'text'))

    return {
      html: emailContent.html,
      subject,
      text: emailContent.text
    }
  }

  /**
   * Gives `failed` emails one more send attempt each: up to 20 per call,
   * longest-waiting first, and only once `retryDelay` has passed since their
   * last attempt. Failed sends with attempts left never reach `failed`; they
   * are retried automatically (see scheduleRetry).
   *
   * By default this includes emails that used up their `retryAttempts`, which
   * makes it a manual "try these again" action: if the extra attempt fails too,
   * the email stays `failed` (its `attempts` count keeps growing), and calling
   * this on a schedule would retry such an email forever.
   *
   * With `onlyWithAttemptsLeft` it skips emails whose `attempts` reached
   * `retryAttempts`, so a permanently failed email is left alone. It then only
   * picks up `failed` emails that are below the limit again, e.g. after
   * `retryAttempts` was raised. This is what `processAllEmails` uses, so it is
   * safe to run on a schedule.
   */
  async retryFailedEmails(options: RetryFailedEmailsOptions = {}): Promise<void> {
    this.ensureInitialized()
    await this.recoverStaleClaims()
    const retryTime = new Date(Date.now() - this.getRetryDelay()).toISOString()

    const conditions: Where[] = [
      {
        status: {
          equals: 'failed',
        },
      },
      {
        or: [
          {
            lastAttemptAt: {
              exists: false,
            },
          },
          {
            lastAttemptAt: {
              less_than_equal: retryTime,
            },
          },
        ],
      },
    ]

    if (options.onlyWithAttemptsLeft) {
      conditions.push({
        or: [
          {
            attempts: {
              exists: false,
            },
          },
          {
            attempts: {
              less_than: this.getMaxAttempts(),
            },
          },
        ],
      })
    }

    const { docs: failedEmails } = await this.payload.find({
      collection: this.emailsCollection,
      limit: 20,
      // Oldest last attempt first, so repeated calls work through a backlog of
      // more than 20 failed emails instead of retrying the same ones.
      sort: 'lastAttemptAt',
      where: {
        and: conditions,
      },
    })

    for (const email of failedEmails) {
      await this.processEmailItem(String(email.id), 'failed', (email as any).attempts ?? null)
    }
  }

}
