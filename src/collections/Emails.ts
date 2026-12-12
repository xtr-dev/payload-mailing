import type { CollectionConfig } from 'payload'

import { hasActiveTransaction } from '@xtr-dev/payload-tx'

import { getMailing, resolveID } from '../utils/helpers.js'
import { SKIP_EMAIL_JOB_CONTEXT_KEY } from '../utils/jobContext.js'
import { ensureEmailJob } from '../utils/jobScheduler.js'
import { createContextLogger } from '../utils/logger.js'
import { denyAllAccess } from './access.js'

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
    jobs: true,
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
      required: true,
    },
    {
      name: 'cc',
      type: 'text',
      admin: {
        description: 'CC email addresses',
      },
      hasMany: true,
    },
    {
      name: 'bcc',
      type: 'text',
      admin: {
        description: 'BCC email addresses',
      },
      hasMany: true,
    },
    {
      name: 'from',
      type: 'text',
      admin: {
        description: 'Sender email address (optional, uses default if not provided)',
      },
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
        description: 'Number of send attempts made',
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
      name: 'jobs',
      type: 'relationship',
      admin: {
        allowCreate: false,
        description: 'Processing jobs associated with this email',
        readOnly: true,
      },
      filterOptions: ({ id }) => {
        const emailId = resolveID(id)
        return {
          'input.emailId': {
            equals: emailId ? String(emailId) : '',
          },
        }
      },
      hasMany: true,
      relationTo: 'payload-jobs',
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
      async ({ doc, operation, previousDoc, req }) => {
        // Skip if:
        // 1. Email is not pending status
        // 2. Jobs are not configured
        // 3. The write asked not to queue a job (a failed send that the send
        //    path is re-queueing itself with the retry delay)
        // 4. Email already has jobs (unless status just changed to pending)

        const shouldSkip =
          doc.status !== 'pending' ||
          !req.payload.jobs ||
          (req.context as Record<string, unknown> | undefined)?.[SKIP_EMAIL_JOB_CONTEXT_KEY] === true ||
          (doc.jobs?.length > 0 && previousDoc?.status === 'pending')

        if (shouldSkip) {
          return
        }

        // Whether this write is part of an open database transaction, asked
        // before the job is queued because a failed write ends the transaction
        // and the answer would then be "no". A stub or third-party adapter the
        // helper cannot inspect counts as "no transaction".
        const contextAtStart = req.context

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
          //
          // Note: the job ids are not written to the email's `jobs` field here because:
          // 1. The jobs field has filterOptions that dynamically queries jobs by emailId
          // 2. Updating the relationship in afterChange causes transaction isolation issues
          //    (the new job isn't committed yet, so the relationship validation fails)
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
