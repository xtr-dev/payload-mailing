import type { CollectionConfig, Payload, PayloadRequest, RichTextField, SendEmailOptions } from 'payload'

import type { InternalLinkResolver } from '../utils/richTextSerializer.js'
import type { TemplateSchemas } from '../utils/variableSchema.js'

// Payload ID type (string or number)
export type PayloadID = number | string

// Payload relation type - can be populated (object with id) or unpopulated (just the ID)
export type PayloadRelation<T extends { id: PayloadID }> = PayloadID | T

// JSON value type that matches Payload's JSON field type
export type JSONValue = { [k: string]: unknown } | boolean | null | number | string | undefined | unknown[]

// Generic base interfaces that work with any ID type and null values
export interface BaseEmailDocument {
  attempts?: null | number
  bcc?: null | string[]
  cc?: null | string[]
  createdAt?: Date | null | string
  error?: null | string
  from?: null | string
  fromName?: null | string
  html: string
  id: number | string
  lastAttemptAt?: Date | null | string
  priority?: null | number
  replyTo?: null | string
  scheduledAt?: Date | null | string
  sentAt?: Date | null | string
  status?: 'failed' | 'pending' | 'processing' | 'sent' | null
  subject: string
  template?: any
  templateSlug?: null | string
  text?: null | string
  to: string[]
  updatedAt?: Date | null | string
  variables?: JSONValue
}

/**
 * A variable a template declares it expects. Used to validate that callers
 * supply the variables a template depends on: when `required` is true, sending
 * the template without a non-empty value for `name` is rejected.
 */
export interface TemplateVariableDefinition {
  description?: null | string
  name: string
  required?: boolean | null
}

export interface BaseEmailTemplateDocument {
  content?: any
  createdAt?: Date | null | string
  id: number | string
  // Name of the configured layout to wrap this template's body in, or 'none'
  // / null to opt out. When unset, the plugin's defaultLayout (if any) applies.
  layout?: null | string
  name: string
  slug: string
  subject?: null | string
  updatedAt?: Date | null | string
  // Variables this template declares it expects; required ones are validated at
  // send time. Absent for drafts (e.g. the in-admin preview), which skips checks.
  variables?: null | TemplateVariableDefinition[]
}

export type TemplateRendererHook = (template: string, variables: Record<string, any>) => Promise<string> | string

export type TemplateEngine = 'liquidjs' | 'mustache' | 'simple'

/** What `beforeSend` gets as its third argument. */
export interface BeforeSendContext {
  payload: Payload
  /**
   * The request of the job run that sends the email. Absent when the send was
   * started by `processEmails()` or `retryFailedEmails()`, which have none.
   */
  req?: PayloadRequest
}

/**
 * Called for every send attempt, right before the message goes to the email
 * adapter, with the message and the stored email. The message already has its
 * send-time variables filled in. What the hook returns is sent and not stored.
 */
export type BeforeSendHook = (
  options: SendEmailOptions,
  email: BaseEmailDocument,
  context: BeforeSendContext,
) => Promise<SendEmailOptions> | SendEmailOptions

export interface ResolveSendTimeVariablesArgs {
  /**
   * The stored email, read with `depth: 1` and without access control, so its
   * relationship fields hold the related documents.
   */
  email: BaseEmailDocument
  /** The send-time variables this email uses, each once. */
  names: string[]
  payload: Payload
  /**
   * The request of the job run that sends the email. Absent when the send was
   * started by `processEmails()` or `retryFailedEmails()`, which have none.
   */
  req?: PayloadRequest
}

/**
 * Returns the values of an email's send-time variables, keyed by name. A value
 * is a non-empty string, a number or a boolean. Throwing, or leaving a name
 * out, fails the send attempt.
 */
export type SendTimeVariablesResolver = (
  args: ResolveSendTimeVariablesArgs,
) => Promise<Record<string, unknown>> | Record<string, unknown>

/**
 * A reusable email layout. The rendered template body is injected into the
 * layout at the `{{ content }}` slot, producing the final HTML (and, when a
 * `text` layout is provided, the final plain-text body). Layout strings are
 * rendered through the same template engine as templates themselves, so they
 * can use the same variables, filters, and `{{ content }}` slot syntax.
 */
export interface EmailLayout {
  /**
   * HTML layout wrapper. Must contain a `{{ content }}` slot where the rendered
   * template HTML body is injected (e.g. `<html><body>{{ content }}</body></html>`).
   */
  html: string
  /**
   * Optional plain-text layout wrapper. Must contain a `{{ content }}` slot
   * where the rendered plain-text body is injected so the text/MIME alternative
   * stays correct. When omitted, the plain-text body is left unwrapped,
   * preserving the current (pre-layout) plain-text behavior.
   */
  text?: string
}

/**
 * @deprecated No longer used. `sendEmail({ processImmediately: true })` no longer
 * polls for the auto-scheduled job — the job ID is handed back synchronously via
 * the request context when the email is created — so these tuning options have no
 * effect and will be removed in a future release.
 */
export interface JobPollingConfig {
  initialDelay?: number       // Initial delay in milliseconds (default: 25)
  maxAttempts?: number        // Maximum number of polling attempts (default: 5)
  maxBackoffDelay?: number    // Maximum delay between attempts in milliseconds (default: 400)
  maxTotalTime?: number       // Maximum total polling time in milliseconds (default: 3000)
}

export interface MailingPluginConfig {
  /**
   * The two previews in the admin panel: the live render of a template on the
   * templates collection (`templates`), and the stored HTML body of an email
   * on the emails collection (`emails`). Both are on by default.
   *
   * Each is a `ui` field with a client component from
   * `@xtr-dev/payload-mailing/client`, which has to be in the host's import
   * map. `false` leaves out both, for an app that does not regenerate its
   * import map, and with them the list cell that shows `to`, `cc` and `bcc`
   * as addresses, the plugin's third component from that map; the emails
   * list then prints those fields as JSON arrays. An object turns the previews
   * off one at a time and keeps the cell. Without the template
   * preview the `sampleVariables` field is left out as well. The
   * `/mailing/preview-template` endpoint is registered whatever this is set to.
   */
  adminPreview?: { emails?: boolean; templates?: boolean } | boolean
  beforeSend?: BeforeSendHook
  collections?: {
    emails?: Partial<CollectionConfig> | string
    templates?: Partial<CollectionConfig> | string
  }
  /**
   * Default currency (ISO 4217 code, e.g. `'EUR'`) for the `formatCurrency`
   * Liquid filter when a template does not pass one. Defaults to `'USD'`.
   */
  currency?: string
  defaultFrom?: string
  defaultFromName?: string
  /**
   * Name of the layout (a key of `layouts`) applied to templates that do not
   * select their own layout. When omitted, templates with no explicit layout
   * render exactly as they did before layouts existed (no wrapping).
   */
  defaultLayout?: string
  initOrder?: 'after' | 'before'
  /** @deprecated No longer used — immediate sends no longer poll. See {@link JobPollingConfig}. */
  jobPolling?: JobPollingConfig
  /**
   * Named, reusable email layouts. Each key is a layout name selectable per
   * template (via the template's `layout` field) and usable as `defaultLayout`.
   * The rendered template body is injected into the layout's `{{ content }}`
   * slot. Defining layouts in config keeps them versioned in code with no new
   * collection or migration; a collection-based alternative may be offered in a
   * future release for editor-managed layouts.
   */
  layouts?: { [name: string]: EmailLayout }
  /**
   * BCP 47 locale (e.g. `'nl-NL'`) used by the `formatDate` and
   * `formatCurrency` Liquid filters. A template can still pass its own locale
   * as the last filter argument. When unset, the filters behave as in earlier
   * releases: the runtime's locale for `formatDate` (`'en-US'` for its "long"
   * format) and `'en-US'` for `formatCurrency`.
   */
  locale?: string
  /**
   * Time in ms after which an email still `processing` counts as abandoned (its
   * process crashed mid-send). `processEmails()` and `retryFailedEmails()` then
   * release it as a failed attempt so it is retried. Keep it well above your
   * slowest send, since a send still running past it can be sent twice.
   * Default `900000` (15 minutes).
   */
  processingTimeout?: number
  queue?: string
  /**
   * Turns an internal rich-text link (a link to another Payload document, made
   * with the editor's "internal link" option) into an absolute URL for the
   * email. Receives the link's `fields`; `fields.doc` holds `relationTo` and
   * `value` (the linked document when populated, otherwise its ID). Return
   * `undefined`/`null` to render the link text without a link. Without this
   * hook, internal links render as plain text.
   */
  resolveInternalLink?: InternalLinkResolver
  /**
   * Supplies the values of send-time variables: template variables that
   * `sendEmail` was told (`template.sendTimeVariables`) to keep out of the
   * database, such as an access token in a link. The stored email has a
   * placeholder where the value goes. This function is called on every send
   * attempt, in whichever process makes it, and its values go into the message
   * that is handed to the email adapter: HTML-escaped in the HTML body, as they
   * are in the text body and the subject.
   *
   * When it throws, or returns no value for a variable the email uses, the
   * attempt fails and is retried like a failed delivery. The message of an
   * error it throws is stored in the email's `error` field, so keep secrets
   * out of it.
   */
  resolveSendTimeVariables?: SendTimeVariablesResolver
  retryAttempts?: number
  retryDelay?: number
  richTextEditor?: RichTextField['editor']
  /**
   * When `true`, a template that fails to parse or render (a Liquid syntax
   * error, an unknown Liquid filter, a throwing `templateRenderer`, …) throws a
   * `TemplateRenderError` instead of silently falling back to plain `{{ name }}`
   * substitution. It also throws when the configured engine package
   * (`liquidjs` / `mustache`) cannot be loaded, instead of using the simple
   * replacer. Unknown Liquid filters are only an error in strict mode. So is
   * a link whose URL gets a script-capable scheme (`javascript:`, `data:`,
   * `vbscript:`) from a template variable; without strict mode that link is
   * rendered with `href="#"`. `sendEmail` then rejects and nothing is queued, and the admin
   * preview shows the error. Defaults to `false` (log and fall back), which is
   * the behaviour of earlier releases.
   */
  strictTemplates?: boolean
  templateEngine?: TemplateEngine
  templateRenderer?: TemplateRendererHook
  /**
   * Variable schemas per template slug: what your code provides when it sends
   * that template. `sendEmail` refuses a send whose variables are missing a
   * required value or have the wrong type, before an email is created.
   * Variables the schema does not name are allowed.
   *
   * The template editor lists the schema's variables and, with the default
   * LiquidJS engine, warns about variables the template uses that the schema
   * does not provide and about required ones the template never uses. For a
   * slug listed here, the schema replaces the Variables declared on the
   * template document, which the editor then shows read-only.
   *
   * Wrap the object in `defineTemplates` and use `createMailer` to have
   * TypeScript check slugs and variables as well.
   */
  templates?: TemplateSchemas
  /**
   * What the template editor does with the warnings of a template that has a
   * code schema (see `templates`). `'warn'` (default) shows them and saves.
   * `'block'` refuses the save until they are fixed.
   */
  templateSchemaWarnings?: 'block' | 'warn'
  /**
   * IANA time zone (e.g. `'Europe/Amsterdam'`) for the `formatDate` Liquid
   * filter. When unset, dates are shown in the server's time zone.
   */
  timeZone?: string
}

// Simple helper type for template variables
export interface TemplateVariables {
  [key: string]: any
}

export interface RetryFailedEmailsOptions {
  /**
   * When `true`, emails whose `attempts` reached `retryAttempts` are skipped,
   * so permanently failed emails stay `failed`. Defaults to `false`: every
   * `failed` email gets one more attempt, including those that used up their
   * attempts.
   */
  onlyWithAttemptsLeft?: boolean
}

export interface ProcessEmailItemOptions {
  /**
   * The request this send runs in (the job run's), handed on to
   * `resolveSendTimeVariables` and `beforeSend`.
   */
  req?: PayloadRequest
}

export interface MailingService {
  /**
   * Sends one email if it can be claimed: it must still have `expectedStatus`
   * (default `pending`) and, when `expectedAttempts` is given, still have that
   * `attempts` count (`0` and `null` both mean "never attempted"). Resolves
   * without sending when the claim is lost.
   */
  processEmailItem(
    emailId: string,
    expectedStatus?: 'failed' | 'pending',
    expectedAttempts?: null | number,
    options?: ProcessEmailItemOptions,
  ): Promise<void>
  processEmails(): Promise<void>
  renderTemplate(templateSlug: string, variables: TemplateVariables): Promise<{ html: string; subject: string; text: string }>
  renderTemplateDocument(template: BaseEmailTemplateDocument, variables: TemplateVariables): Promise<{ html: string; subject: string; text: string }>
  retryFailedEmails(options?: RetryFailedEmailsOptions): Promise<void>
}

export interface MailingContext {
  collections: {
    emails: string
    templates: string
  }
  config: MailingPluginConfig
  payload: Payload
  service: MailingService
}
