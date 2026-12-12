import type { CollectionConfig, Config, EmailAdapter, Payload, Plugin, SendEmailOptions } from 'payload'

import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { testDatabaseAdapter } from '@xtr-dev/payload-tx/testing'
import { BasePayload, buildConfig } from 'payload'

import type { MailingPluginConfig } from '../src/index.js'

import { mailingPlugin } from '../src/index.js'

export interface TestApp {
  payload: Payload
  /** Every message the email adapter was asked to deliver, in order. */
  sent: SendEmailOptions[]
  /**
   * Makes the adapter fail every delivery with this error until it is set back
   * to `undefined`.
   */
  setSendError: (error: Error | undefined) => void
}

/**
 * Boots a Payload instance with the mailing plugin on an empty database of its
 * own (see `testDatabaseAdapter`). The email adapter records what it is asked
 * to deliver instead of sending it, and takes `sendDelayMs` per message so that
 * two runs racing for the same email overlap for certain instead of by luck.
 */
export const startApp = async (options: {
  /** Host collections next to the plugin's own. */
  collections?: CollectionConfig[]
  /** Passed to `testDatabaseAdapter`, e.g. `{ transactions: false }`. */
  database?: Omit<Parameters<typeof testDatabaseAdapter>[0], 'name'>
  /** Payload's `localization`, for a host with localized fields. */
  localization?: Config['localization']
  name: string
  plugin?: Partial<MailingPluginConfig>
  /**
   * Host plugins listed after the mailing plugin, which therefore see, and can
   * change, the collections it registered.
   */
  pluginsAfterMailing?: Plugin[]
  sendDelayMs?: number
}): Promise<TestApp> => {
  const sent: SendEmailOptions[] = []
  let sendError: Error | undefined

  const email: EmailAdapter = () => ({
    name: 'recording-adapter',
    defaultFromAddress: 'adapter-default@example.com',
    defaultFromName: 'Adapter Default',
    sendEmail: async (message) => {
      if (options.sendDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, options.sendDelayMs))
      }
      if (sendError) {
        throw sendError
      }
      sent.push(message)
    },
  })

  const config = buildConfig({
    collections: options.collections ?? [],
    db: testDatabaseAdapter({ name: options.name, ...options.database }),
    editor: lexicalEditor(),
    email,
    ...(options.localization ? { localization: options.localization } : {}),
    plugins: [
      mailingPlugin({
        defaultFrom: 'noreply@example.com',
        ...options.plugin,
      }),
      ...(options.pluginsAfterMailing ?? []),
    ],
    secret: 'test-secret',
    telemetry: false,
    // Without this, Payload starts a `generate:types` process on every init.
    typescript: { autoGenerate: false },
  })

  const payload = await new BasePayload().init({ config })
  return {
    payload,
    sent,
    setSendError: (error) => {
      sendError = error
    },
  }
}

/** The `process-email` jobs queued for one email, whatever their state. */
export const jobsOfEmail = async (payload: Payload, emailId: number | string) => {
  const { docs } = await payload.find({
    collection: 'payload-jobs',
    depth: 0,
    limit: 1000,
    where: { taskSlug: { equals: 'process-email' } },
  })
  return docs.filter((job) => String((job.input as { emailId?: unknown })?.emailId) === String(emailId))
}
