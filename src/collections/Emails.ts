import type { CollectionConfig, PayloadRequest } from 'payload'

import { hasActiveTransaction } from '@xtr-dev/payload-tx'

import { loadEmailJobIds } from '../utils/emailJobsLookup.js'
import { getMailing, resolveID } from '../utils/helpers.js'
import { SKIP_EMAIL_JOB_CONTEXT_KEY } from '../utils/jobContext.js'
import { ensureEmailJob } from '../utils/jobScheduler.js'
import { createContextLogger } from '../utils/logger.js'
import { denyAllAccess } from './access.js'
import { splitAddressString, validateAddressList, validateSingleAddress } from './addressFields.js'

/** How the `jobs` field of an email was last read during one request. */
interface JobsReadSettings {
  overrideAccess: boolean
  /** Whether Payload would populate the jobs at the depth this read asked for. */
  populate: boolean
  showHiddenFields: boolean
}

/**
 * The `jobs` read settings per email, per request.
 *
 * A create or update reads its result back before the collection's afterChange
 * hook queues the email's job. That read finds no job, and the hook then puts
 * the new job into the returned document. Payload has already populated the
 * document by then, so the hook must populate the job itself when the read
 * asked for it, or the caller gets a bare id where a later read of the same
 * email gives a job document. The afterChange hook has no `depth` argument,
 * so the field's afterRead hook, which has one, records it here.
 */
const jobsReadSettings = new WeakMap<PayloadRequest, Map<string, JobsReadSettings>>()

/**
 * Returns the jobs as documents, in the order of `jobIds`, when the read that
 * produced `doc` asked for population, and the ids otherwise. A job the
 * request may not read stays an id, which is what Payload's own population
 * leaves for a relation it cannot read.
 */
const jobsForResult = async (
  req: PayloadRequest,
  jobIds: (number | string)[],
  settings: JobsReadSettings | undefined,
): Promise<unknown[]> => {
  if (!settings?.populate) {
    return jobIds
  }
  try {
    const { docs } = await req.payload.find({
      collection: 'payload-jobs',
      depth: 0,
      limit: jobIds.length,
      overrideAccess: settings.overrideAccess,
      pagination: false,
      req,
      showHiddenFields: settings.showHiddenFields,
      where: { id: { in: jobIds } },
    })
    const byId = new Map(docs.map((job) => [String(job.id), job]))
    return jobIds.map((id) => byId.get(String(id)) ?? id)
  } catch {
    // A request without read access to payload-jobs is refused outright.
    return jobIds
  }
}

const Emails: CollectionConfig = {
  slug: 'emails',
  // Deny all access by default; grant explicitly via the plugin's
  // `collections.emails.access` override. See src/collections/access.ts.
  access: { ...denyAllAccess },
  admin: {
    defaultColumns: ['subject', 'to', 'status', 'jobs', 'scheduledAt', 'sentAt'],
    description: 'Email delivery and status tracking',
    group: 'Mailing',
    useAsTitle: 'subject',
  },
  defaultPopulate: {
    attempts: true,
    bcc: true,
    cc: true,
    createdAt: true,
    error: true,
    from: true,
    html: true,
    // `jobs` is left out: it is looked up in `payload-jobs` on every read, and
    // a document that only refers to an email should not pay for that.
    lastAttemptAt: true,
    priority: true,
    replyTo: true,
    scheduledAt: true,
    sentAt: true,
    status: true,
    templateSlug: true,
    text: true,
    to: true,
    variables: true,
  },
  fields: [
    {
      name: 'template',
      type: 'relationship',
      admin: {
        description: 'Email template used (optional if custom content provided)',
      },
      relationTo: 'email-templates' as const,
    },
    {
      name: 'templateSlug',
      type: 'text',
      admin: {
        description: 'Slug of the email template (auto-populated from template relationship)',
        readOnly: true,
      },
    },
    {
      name: 'to',
      type: 'text',
      admin: {
        description: 'Recipient email addresses',
      },
      hasMany: true,
      hooks: { beforeValidate: [splitAddressString] },
      required: true,
      validate: validateAddressList,
    },
    {
      name: 'cc',
      type: 'text',
      admin: {
        description: 'CC email addresses',
      },
      hasMany: true,
      hooks: { beforeValidate: [splitAddressString] },
      validate: validateAddressList,
    },
    {
      name: 'bcc',
      type: 'text',
      admin: {
        description: 'BCC email addresses',
      },
      hasMany: true,
      hooks: { beforeValidate: [splitAddressString] },
      validate: validateAddressList,
    },
    {
      name: 'from',
      type: 'text',
      admin: {
        description: 'Sender email address (optional, uses default if not provided)',
      },
      validate: validateSingleAddress,
    },
    {
      name: 'fromName',
      type: 'text',
      admin: {
        description: 'Sender display name (optional, e.g., "John Doe" for "John Doe <john@example.com>")',
      },
    },
    {
      name: 'replyTo',
      type: 'text',
      admin: {
        description: 'Reply-to email address',
      },
      validate: validateSingleAddress,
    },
    {
      name: 'subject',
      type: 'text',
      admin: {
        description: 'Email subject line',
      },
      required: true,
    },
    {
      name: 'html',
      type: 'textarea',
      admin: {
        description: 'Rendered HTML content of the email',
        rows: 8,
      },
      required: true,
    },
    {
      name: 'text',
      type: 'textarea',
      admin: {
        description: 'Plain text version of the email',
        rows: 6,
      },
    },
    {
      name: 'variables',
      type: 'json',
      admin: {
        description: 'Template variables used to render this email',
      },
    },
    {
      name: 'scheduledAt',
      type: 'date',
      admin: {
        date: {
          pickerAppearance: 'dayAndTime',
        },
        description: 'When this email should be sent (leave empty for immediate)',
      },
    },
    {
      name: 'sentAt',
      type: 'date',
      admin: {
        date: {
          pickerAppearance: 'dayAndTime',
        },
        description: 'When this email was actually sent',
      },
    },
    {
      name: 'status',
      type: 'select',
      admin: {
        description: 'Current status of this email',
      },
      defaultValue: 'pending',
      options: [
        { label: 'Pending', value: 'pending' },
        { label: 'Processing', value: 'processing' },
        { label: 'Sent', value: 'sent' },
        { label: 'Failed', value: 'failed' },
      ],
      required: true,
    },
    {
      name: 'attempts',
      type: 'number',
      admin: {
        description: 'Number of failed send attempts',
      },
      defaultValue: 0,
    },
    {
      name: 'lastAttemptAt',
      type: 'date',
      admin: {
        date: {
          pickerAppearance: 'dayAndTime',
        },
        description: 'When the last send attempt was made',
      },
    },
    {
      name: 'error',
      type: 'textarea',
      admin: {
        description: 'Last error message if send failed',
        rows: 3,
      },
    },
    {
      name: 'priority',
      type: 'number',
      admin: {
        description: 'Email priority (1=highest, 10=lowest)',
      },
      defaultValue: 5,
    },
    {
      // The `process-email` jobs of this email. Nothing is stored for it: a
      // job names its email in its input, so the jobs are looked up in
      // `payload-jobs` whenever an email is read, and the list is also right
      // for a job the plugin queued later (a retry) or one that is gone.
      name: 'jobs',
      type: 'relationship',
      admin: {
        allowCreate: false,
        description: 'Queued jobs that send this email. Empty once the email was sent and its job removed',
        readOnly: true,
      },
      hasMany: true,
      hooks: {
        afterRead: [
          async ({ currentDepth, depth, originalDoc, overrideAccess, req, showHiddenFields }) => {
            const emailId = resolveID(originalDoc as { id: number | string } | undefined)
            if (emailId === undefined) {
              return []
            }
            let readsOfRequest = jobsReadSettings.get(req)
            if (!readsOfRequest) {
              readsOfRequest = new Map()
              jobsReadSettings.set(req, readsOfRequest)
            }
            readsOfRequest.set(String(emailId), {
              overrideAccess: overrideAccess === true,
              // The test Payload's relationship population applies: a top-level
              // read has `currentDepth` 1, and `depth` 0 populates nothing.
              populate: depth !== undefined && depth > 0 && (currentDepth ?? 1) <= depth,
              showHiddenFields: showHiddenFields === true,
            })
            try {
              // The request is the batch key: every email of one `find` result
              // is read with the same request, so they share one lookup.
              return await loadEmailJobIds(req.payload, req, emailId)
            } catch (error) {
              // The email itself was read. An unknown list (the field stays
              // absent) is better than failing that read, or the write whose
              // result is being read, over a field that only reports.
              createContextLogger(req.payload, 'EMAILS_HOOK').warn(
                `Could not look up the jobs of email ${emailId}: ${error instanceof Error ? error.message : String(error)}`,
              )
              return undefined
            }
          },
        ],
      },
      relationTo: 'payload-jobs',
      virtual: true,
    },
  ],
  hooks: {
    beforeChange: [
      async ({ data, req }) => {
        // Auto-populate templateSlug from template relationship
        if (data.template) {
          try {
            // Resolve the configured templates collection slug at runtime, since it
            // is customizable via the plugin's `collections.templates` option.
            // Fall back to the default slug if the mailing context is unavailable.
            let templatesCollection = 'email-templates'
            try {
              templatesCollection = getMailing(req.payload).collections.templates
            } catch {
              // Mailing context not initialized; keep the default slug.
            }
            // `data.template` is a bare ID (a string on MongoDB, a number on
            // the SQL adapters) or a populated template document.
            const templateId = resolveID(data.template)
            if (templateId === undefined) {
              throw new Error('Email template relation has no ID')
            }
            const template = await req.payload.findByID({
              id: templateId,
              collection: templatesCollection,
              req,
            })
            data.templateSlug = template.slug
          } catch (error) {
            // If template lookup fails, clear the slug
            data.templateSlug = undefined
          }
        } else {
          // Clear templateSlug if template is removed
          data.templateSlug = undefined
        }
        return data
      }
    ],
    // Simple approach: Only use afterChange hook for job management
    // This avoids complex interaction between hooks and ensures document ID is always available
    afterChange: [
      async ({ doc, req }) => {
        // Skip if:
        // 1. Email is not pending status
        // 2. Jobs are not configured
        // 3. The write asked not to queue a job (a failed send that the send
        //    path is re-queueing itself with the retry delay)
        //
        // An email that already has a job is not skipped here: ensureEmailJob
        // looks for one and only queues a job when there is none.

        const shouldSkip =
          doc.status !== 'pending' ||
          !req.payload.jobs ||
          (req.context as Record<string, unknown> | undefined)?.[SKIP_EMAIL_JOB_CONTEXT_KEY] === true

        if (shouldSkip) {
          return
        }

        // Whether this write is part of an open database transaction, asked
        // before the job is queued because a failed write ends the transaction
        // and the answer would then be "no". A stub or third-party adapter the
        // helper cannot inspect counts as "no transaction".
        const contextAtStart = req.context

        // Taken before the job is queued: queueing reads emails with the same
        // request, which records other settings for this email.
        const readSettings = jobsReadSettings.get(req)?.get(String(doc.id))

        let inTransaction = false
        try {
          inTransaction = await hasActiveTransaction(req.payload, req)
        } catch {
          inTransaction = false
        }

        try {
          // Ensure a job exists for this email
          // This function handles:
          // - Checking for existing jobs (duplicate prevention)
          // - Creating new job if needed
          // - Returning all job IDs
          const { jobIds } = await ensureEmailJob(req.payload, doc.id, {
            // Ties the job to the email as it is now: once another run has
            // made an attempt, this job no longer sends it.
            attempts: typeof doc.attempts === 'number' ? doc.attempts : 0,
            // sendEmail supplies a per-send queue override through the create
            // context. Direct creates retain ensureEmailJob's config fallback.
            queueName: (req.context as { emailQueueName?: string } | undefined)?.emailQueueName,
            // The job is written in the transaction that writes the email, so
            // the two are stored together or not at all. Queued on its own, the
            // job would be committed first: a job runner could run it before
            // the email is visible (it finds nothing to send and finishes, and
            // the email is left without a job), and it would stay behind when
            // the email is rolled back.
            req,
            scheduledAt: doc.scheduledAt,
          })

          // Hand the queued job ID(s) back to the caller through the request
          // context. sendEmail's `processImmediately` path reads this to run the
          // job right away instead of polling for it to appear.
          //
          // Payload replaces `req.context` with a copy whenever a nested Local
          // API call is given the request, which the job lookup above does. The
          // caller holds the object from before that call, so the IDs are
          // written to both.
          if (jobIds.length > 0) {
            for (const context of new Set([contextAtStart, req.context])) {
              if (context) {
                (context as { emailJobIds?: (number | string)[] }).emailJobIds = jobIds
              }
            }

            // The document was read back before this hook ran. If the job
            // was queued just now, its `jobs` is still empty, and the caller
            // of the create or update gets the job that is there now. A list
            // that already has jobs is the full one and stays, and so does a
            // field the read left out (`select`).
            if (Array.isArray(doc.jobs) && doc.jobs.length === 0) {
              return { ...doc, jobs: await jobsForResult(req, jobIds, readSettings) }
            }
          }
        } catch (error) {
          const logger = createContextLogger(req.payload, 'EMAILS_HOOK')
          logger.error(`Failed to ensure job for email ${doc.id}:`, error)
          // Without a transaction the email is stored whatever happens here, so
          // the error is only logged and `processEmails()` can still send the
          // email. Inside a transaction a failed write has already ended it
          // (Payload rolls it back, and Postgres refuses further statements),
          // so the email is not going to be stored either. Reporting success
          // would hand the caller a document that does not exist.
          if (inTransaction) {
            throw error
          }
        }
      }
    ]
  },
  indexes: [
    {
      fields: ['status', 'scheduledAt'],
    },
    {
      fields: ['priority', 'createdAt'],
    },
  ],
  timestamps: true,
}

export default Emails
