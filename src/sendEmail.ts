import type { Payload, PayloadRequest } from 'payload'

import { deferUntilCommitted } from '@xtr-dev/payload-tx'

import type { BaseEmailDocument } from './types/index.js'

import { processJobById } from './utils/emailProcessor.js'
import { getMailing, parseAndValidateEmails, renderTemplateWithId, sanitizeFromName } from './utils/helpers.js'
import { ensureEmailJob } from './utils/jobScheduler.js'
import { createContextLogger } from './utils/logger.js'
import { findSendTimeVariables, isSendTimeVariableName, sendTimePlaceholder } from './utils/sendTimeVariables.js'
import { schemaForSlug, validateTemplateVariables } from './utils/variableSchema.js'

// The shape sendEmail's `data` option actually accepts: recipient/sender fields as
// the caller writes them (a single address or a comma-separated/array list), not the
// normalized string[] / single-string shape BaseEmailDocument stores. sendEmail runs
// each of these through parseAndValidateEmails before the row is created, so the
// public input type must be wider than the stored document type it feeds into.
type SendEmailData<T extends BaseEmailDocument> = {
  bcc?: null | string | string[]
  cc?: null | string | string[]
  from?: null | string | string[]
  replyTo?: null | string | string[]
  to?: string | string[]
} & Omit<Partial<T>, 'bcc' | 'cc' | 'from' | 'replyTo' | 'to'>

/**
 * Thrown by `sendEmail` when `processImmediately` is set and the email row was
 * created and its processing job queued, but the email was not sent inline:
 * the delivery itself failed (e.g. the SMTP server is down), or the job could
 * not be run.
 *
 * The email is not lost. After a failed delivery it is back to `pending` with a
 * retry job that the regular queue run (or `processEmails`) picks up once
 * `retryDelay` has passed; only when that was its last allowed attempt
 * (`retryAttempts: 1`) is it `failed`. Callers that only need "accepted for
 * delivery" can catch this error and treat the send as queued. Validation,
 * template and create errors stay plain `Error`s, so they still mean no email
 * was created.
 */
export class ImmediateProcessingError<TEmail extends BaseEmailDocument = BaseEmailDocument> extends Error {
  /**
   * The email document that was created, as it is after the inline attempt:
   * `status` tells whether it waits for a retry (`pending`) or has given up
   * (`failed`), and `error` holds the delivery error.
   */
  readonly email: TEmail
  /** ID of the queued job that was run inline. */
  readonly jobId: string

  constructor(email: TEmail, jobId: string, cause: unknown) {
    super(`Failed to process email ${email.id} immediately: ${String(cause)}`, { cause })
    this.name = 'ImmediateProcessingError'
    this.email = email
    this.jobId = jobId
  }
}

// Options for sending emails
export interface SendEmailOptions<T extends BaseEmailDocument = BaseEmailDocument> {
  // Common options
  collectionSlug?: string // defaults to 'emails'
  // Direct email data
  data?: SendEmailData<T>
  processImmediately?: boolean // if true, creates job and processes it immediately
  queue?: string // queue name for the job, defaults to mailing config queue
  /**
   * The request of the operation this send belongs to, typically the `req` a
   * hook received. The email and its send job are then written in that
   * request's database transaction: they are stored when it commits and gone
   * when it rolls back, and nothing is sent before the commit.
   *
   * With `processImmediately` inside an open transaction, the send cannot
   * happen before `sendEmail` returns, because the email is not stored yet.
   * It runs right after the commit instead (the operation that owns the
   * transaction returns once the send has been tried), `sendEmail` resolves
   * with the `pending` email, and a failed delivery is logged and retried like
   * any other instead of thrown as an `ImmediateProcessingError`.
   *
   * On a database without transactions (SQLite by default, MongoDB without a
   * replica set), and for a request that is not in a transaction, `req` makes
   * no difference to when the email is stored or sent.
   */
  req?: PayloadRequest
  // Template-based email
  template?: {
    /**
     * Names of template variables whose value must not be stored, such as an
     * access token in a link. The email is rendered and stored with a
     * placeholder for each of them, and on every send attempt the plugin's
     * `resolveSendTimeVariables` option supplies the values for the message
     * that is actually sent. A value passed in `variables` under one of these
     * names is ignored.
     *
     * Only top-level names of letters, digits and underscores can be listed.
     * In the template, output such a variable as it is (`{{ orderToken }}`,
     * also inside a link URL): a filter or a comparison would work on the
     * placeholder, not on the value.
     */
    sendTimeVariables?: string[]
    slug: string
    variables?: Record<string, any>
  }
}

/**
 * Send an email with full type safety
 *
 * @example
 * ```typescript
 * // With your generated Email type
 * import { Email } from './payload-types'
 *
 * const email = await sendEmail<Email>(payload, {
 *   template: {
 *     slug: 'welcome',
 *     variables: { name: 'John' }
 *   },
 *   data: {
 *     to: 'user@example.com',
 *     customField: 'value' // Your custom fields are type-safe!
 *   }
 * })
 * ```
 */
export const sendEmail = async <TEmail extends BaseEmailDocument = BaseEmailDocument>(
  payload: Payload,
  options: SendEmailOptions<TEmail>
): Promise<TEmail> => {
  const mailingConfig = getMailing(payload)
  const collectionSlug = options.collectionSlug || mailingConfig.collections.emails || 'emails'

  let emailData: Partial<TEmail> = { ...options.data } as Partial<TEmail>

  if (options.template) {
    let variables: Record<string, any> = options.template.variables || {}

    // Send-time variables are rendered as placeholders. Replacing them here,
    // before the render, is what keeps their values out of the database: the
    // stored subject, body and `variables` are all made from this object.
    const sendTimeNames = [...new Set(options.template.sendTimeVariables ?? [])]
    if (sendTimeNames.length > 0) {
      const invalid = sendTimeNames.filter((name) => !isSendTimeVariableName(name))
      if (invalid.length > 0) {
        throw new Error(
          `Invalid send-time variable name(s): ${invalid.map(String).join(', ')}. A name is a top-level template variable of letters, digits and underscores`,
        )
      }
      // Without a resolver every send attempt would fail, so the send is
      // refused now, while the caller can still be told.
      if (!mailingConfig.config.resolveSendTimeVariables) {
        throw new Error(
          'sendEmail was given template.sendTimeVariables, but the mailing plugin has no resolveSendTimeVariables option to get their values from when the email is sent',
        )
      }
    }

    // A slug with a code schema (the plugin's `templates` option) is checked
    // against it before the template is even looked up, so a send with
    // missing or mistyped data never creates an email. The schema replaces the
    // template's own declared Variables for that slug.
    const schema = schemaForSlug(mailingConfig.config?.templates, options.template.slug)
    if (schema) {
      validateTemplateVariables(options.template.slug, schema, variables, { sendTimeNames })
    }

    if (sendTimeNames.length > 0) {
      variables = { ...variables }
      for (const name of sendTimeNames) {
        variables[name] = sendTimePlaceholder(payload.secret, name)
      }
    }

    // Look up and render the template in a single operation to avoid duplicate lookups
    const { html, subject, templateId, text } = await renderTemplateWithId(
      payload,
      options.template.slug,
      variables,
      { checkDeclaredVariables: !schema },
    )

    if (sendTimeNames.length > 0) {
      // A listed variable whose placeholder is not in the result will not be
      // filled in when the email is sent: the template does not use it, or a
      // filter changed the placeholder into something else.
      const rendered = findSendTimeVariables(payload.secret, subject, html, text)
      const absent = sendTimeNames.filter((name) => !rendered.includes(name))
      if (absent.length > 0) {
        createContextLogger(payload, 'SEND').warn(
          `Send-time variable(s) ${absent.join(', ')} do not appear in the rendered template "${options.template.slug}". Output them without filters, e.g. {{ ${absent[0]} }}`,
        )
      }
    }

    emailData = {
      ...emailData,
      html,
      subject,
      template: templateId,
      text,
      variables,
    } as Partial<TEmail>
  }

  // Validate required fields
  if (!emailData.to) {
    throw new Error('Field "to" is required for sending emails')
  }

  if (options.template) {
    if (!emailData.subject || !emailData.html) {
      throw new Error(`Template rendering failed: template "${options.template.slug}" did not provide required subject and html content`)
    }
  } else {
    if (!emailData.subject || !emailData.html) {
      throw new Error('Fields "subject" and "html" are required when sending direct emails without a template')
    }
  }

  if (emailData.to) {
    emailData.to = parseAndValidateEmails(emailData.to as string | string[])
  }

  // parseAndValidateEmails silently collapses a whitespace/comma-only string (e.g.
  // " , ") to an empty array rather than throwing, since it has no invalid-looking
  // candidates to reject. The `!emailData.to` check above already ran against the
  // raw (still-truthy) string, so re-check non-emptiness here, after normalization,
  // or a caller-supplied garbage `to` reaches payload.create with zero recipients.
  if (!emailData.to || (emailData.to as string[]).length === 0) {
    throw new Error('Field "to" is required for sending emails')
  }

  if (emailData.cc) {
    emailData.cc = parseAndValidateEmails(emailData.cc as string | string[])
  }
  if (emailData.bcc) {
    emailData.bcc = parseAndValidateEmails(emailData.bcc as string | string[])
  }
  if (emailData.replyTo) {
    const validated = parseAndValidateEmails(emailData.replyTo as string | string[])
    emailData.replyTo = validated && validated.length > 0 ? validated[0] : undefined
  }
  if (emailData.from) {
    const validated = parseAndValidateEmails(emailData.from as string | string[])
    emailData.from = validated && validated.length > 0 ? validated[0] : undefined
  }

  emailData.fromName = sanitizeFromName(emailData.fromName as string)

  if (emailData.scheduledAt instanceof Date) {
    emailData.scheduledAt = emailData.scheduledAt.toISOString()
  }
  if (emailData.sentAt instanceof Date) {
    emailData.sentAt = emailData.sentAt.toISOString()
  }
  if (emailData.lastAttemptAt instanceof Date) {
    emailData.lastAttemptAt = emailData.lastAttemptAt.toISOString()
  }
  if (emailData.createdAt instanceof Date) {
    emailData.createdAt = emailData.createdAt.toISOString()
  }
  if (emailData.updatedAt instanceof Date) {
    emailData.updatedAt = emailData.updatedAt.toISOString()
  }

  // Pass a context object into the create operation. The Emails afterChange hook
  // runs synchronously within this call and writes the IDs of the job(s) it
  // queues onto this same object (Payload assigns `req.context` to the object we
  // pass here by reference), letting us run the job below without polling for it.
  // The afterChange hook queues ordinary sends, so carry the per-send queue
  // override through the same context object it uses to hand back job IDs.
  const createContext: { emailJobIds?: (number | string)[], emailQueueName?: string } = {}
  if (options.queue) {
    createContext.emailQueueName = options.queue
  }

  const { req } = options
  // Context keys the caller's request already had under the names used here,
  // to put back after the create (see below).
  const callerContext = req?.context as Record<string, unknown> | undefined
  const callerContextBefore = {
    emailJobIds: callerContext?.emailJobIds,
    emailQueueName: callerContext?.emailQueueName,
  }

  const email = await payload.create({
    collection: collectionSlug,
    context: createContext,
    data: emailData,
    // Only present when the caller gave a request, so the create joins that
    // request's transaction. Without it Payload runs the create on its own.
    ...(req ? { req } : {}),
  })

  let handedOffJobIds = createContext.emailJobIds
  if (req) {
    // Payload merges the context passed above into the caller's request, where
    // the hook then also leaves the job IDs. Take the IDs from there, and
    // remove both keys again: the request goes on to other operations, and a
    // later email created with it must not inherit this send's queue or jobs.
    const merged = req.context as Record<string, unknown> | undefined
    if (merged) {
      handedOffJobIds = handedOffJobIds ?? (merged.emailJobIds as typeof handedOffJobIds)
      for (const key of ['emailJobIds', 'emailQueueName'] as const) {
        if (callerContextBefore[key] === undefined) {
          delete merged[key]
        } else {
          merged[key] = callerContextBefore[key]
        }
      }
    }
  }

  if (!email || typeof email !== 'object' || !email.id) {
    throw new Error('Failed to create email: invalid response from database')
  }

  if (options.processImmediately) {
    const logger = createContextLogger(payload, 'IMMEDIATE')

    if (!payload.jobs) {
      throw new Error('PayloadCMS jobs not configured - cannot process email immediately')
    }

    /**
     * Runs the email's job in this process and resolves with the email as it
     * is afterwards, or throws an ImmediateProcessingError. Must only be called
     * once the email is stored where other connections can see it.
     */
    const processNow = async (): Promise<TEmail> => {
      // Resolve the processing job without polling. The job is queued
      // synchronously while `payload.create` runs its afterChange hook, which hands
      // the job ID(s) back through the shared request context — so the ID is
      // already available here. If the context is empty (e.g. a custom email
      // collection that doesn't run the plugin's hook, or an email created in a
      // non-pending status), queue the job directly; `ensureEmailJob` returns the
      // new job ID without any lookup. Both paths obtain the ID from the queue
      // operation itself rather than querying for it, which also avoids the
      // payload-jobs `input.emailId` lookup that some database adapters can't run.
      let jobId = Array.isArray(handedOffJobIds) && handedOffJobIds.length > 0
        ? String(handedOffJobIds[0])
        : undefined

      if (!jobId) {
        const { jobIds } = await ensureEmailJob(payload, email.id, {
          queueName: options.queue,
          scheduledAt: emailData.scheduledAt as Date | string | undefined,
        })
        jobId = String(jobIds[0])
      }

      try {
        await processJobById(payload, jobId)
      } catch (error) {
        logger.error(`Failed to process email ${email.id} immediately:`, error)
        throw new ImmediateProcessingError(email as TEmail, jobId, error)
      }

      // A resolved job run does not mean the email went out: Payload records a
      // failing task on the job instead of rejecting, and the mailing service
      // turns a delivery error into a `pending` email with a delayed retry job.
      // The email's own status is the only reliable outcome, so read it back.
      let processed: TEmail
      try {
        processed = await payload.findByID({
          id: email.id,
          collection: collectionSlug,
        }) as TEmail
      } catch (error) {
        logger.error(`Could not confirm that email ${email.id} was sent immediately:`, error)
        throw new ImmediateProcessingError(email as TEmail, jobId, error)
      }

      // An email scheduled for later keeps its job waiting until `scheduledAt`
      // (the job runner skips a job whose `waitUntil` is in the future), so the
      // inline run leaves it untouched. That is the requested outcome, not a
      // failed send.
      const scheduledFor = processed.scheduledAt ? new Date(processed.scheduledAt).getTime() : NaN
      if (processed.status === 'pending' && !processed.attempts && scheduledFor > Date.now()) {
        logger.debug(`Email ${email.id} is scheduled for ${String(processed.scheduledAt)}; not sent immediately`)
        return processed
      }

      if (processed.status !== 'sent') {
        const reason = processed.error
          ? processed.error
          : `the email was not sent by the inline job run (status: ${processed.status})`
        logger.error(`Email ${email.id} was not sent immediately: ${reason}`)
        throw new ImmediateProcessingError(processed, jobId, new Error(reason))
      }

      logger.debug(`Successfully processed email ${email.id} immediately`)
      // Return the email as it is after the send (`status: 'sent'`, `sentAt`)
      // rather than the `pending` row from before the job ran.
      return processed
    }

    if (!req) {
      return processNow()
    }

    // The caller's request may be in a transaction that is still open. The
    // email and its job are then invisible to the job runner, and sending now
    // would send an email that a rollback still removes. So the send waits for
    // the commit, and is dropped with the email on a rollback.
    const deferral = await deferUntilCommitted(payload, req, async () => {
      try {
        await processNow()
      } catch (error) {
        // Nobody is left to catch this: `sendEmail` returned before the commit.
        // processNow has logged the cause, and the email is stored with its
        // status, error and (when it has attempts left) a retry job.
        if (!(error instanceof ImmediateProcessingError)) {
          logger.error(`Failed to process email ${email.id} after its transaction committed:`, error)
        }
      }
    })

    if (deferral.status === 'no-transaction') {
      // The request is not in a transaction (or the database has none), so the
      // email is already stored: send it now, as without `req`.
      return processNow()
    }

    if (deferral.status === 'transaction-ended') {
      // The request still names a transaction that has been committed or
      // rolled back, and which of the two is not known. Running the job here
      // could be for an email that was never stored, so it is left to the job
      // runner: if the email exists, so does its queued job.
      logger.warn(
        `Email ${email.id} was created with a request whose transaction has already ended; ` +
        'it is not sent immediately and is left to its queued job',
      )
    }

    // 'deferred' or 'transaction-ended': the email as it was created. Its
    // outcome is on the stored document once the send has run.
    return email as TEmail
  }

  return email as TEmail
}
