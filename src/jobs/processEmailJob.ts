import type { PayloadRequest } from 'payload'

import { processEmailById } from '../utils/emailProcessor.js'

/**
 * Data passed to the individual email processing job
 */
export interface ProcessEmailJobInput {
  /**
   * The email's `attempts` count when this job was queued. The job sends the
   * email only while the count is still this one, so a job left over from an
   * attempt that another run has already made does nothing. Jobs queued
   * without it (by an earlier version of the plugin, or by host code) send the
   * email whenever it is `pending`.
   */
  attempts?: null | number
  /**
   * The ID of the email to process
   */
  emailId: number | string
}

/**
 * Job definition for processing a single email
 */
export const processEmailJob = {
  slug: 'process-email',
  handler: async ({ input, req }: { input: ProcessEmailJobInput; req: PayloadRequest }) => {
    const payload = (req as any).payload
    const { attempts, emailId } = input

    if (!emailId) {
      throw new Error('Email ID is required for processing')
    }

    try {
      // Process the individual email
      await processEmailById(payload, String(emailId), {
        expectedAttempts: typeof attempts === 'number' ? attempts : undefined,
        req,
      })

      return {
        output: {
          emailId: String(emailId),
          message: `Email ${emailId} processed successfully`,
          status: 'sent',
          success: true
        }
      }
    } catch (error) {
      throw new Error(`Failed to process email ${emailId}: ${String(error)}`)
    }
  },
  inputSchema: [
    {
      name: 'emailId',
      type: 'text' as const,
      admin: {
        description: 'The ID of the email to process and send'
      },
      label: 'Email ID',
      required: true
    },
    {
      name: 'attempts',
      type: 'number' as const,
      admin: {
        description: 'Send only while the email still has this number of attempts (set by the plugin; leave empty to send whenever the email is pending)'
      },
      label: 'Expected attempts'
    }
  ],
  label: 'Process Individual Email',
  outputSchema: [
    {
      name: 'success',
      type: 'checkbox' as const
    },
    {
      name: 'emailId',
      type: 'text' as const
    },
    {
      name: 'status',
      type: 'text' as const
    }
  ]
}

export default processEmailJob
