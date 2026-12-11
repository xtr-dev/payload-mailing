import type { Payload, Plugin } from 'payload'

import { testAdapterName } from '@xtr-dev/payload-tx/testing'
import { describe, expect, test } from 'vitest'

import { sendEmail } from '../src/index.js'
import { startApp } from './helpers.js'

describe('versions and drafts on the emails collection', () => {
  test('an app whose emails collection has drafts does not start', async () => {
    await expect(
      startApp({
        name: 'emails-drafts-override',
        plugin: { collections: { emails: { versions: { drafts: true } } } },
      }),
    ).rejects.toThrow(/emails collection "emails" has drafts enabled \(versions\.drafts\)/)
  })

  test('an app in which a later plugin gives the emails collection drafts does not start', async () => {
    // The instance never comes back from a failed start, so the plugin keeps
    // it from its own onInit to close the database connection afterwards.
    let started: Payload | undefined
    const addDrafts: Plugin = (config) => ({
      ...config,
      collections: (config.collections ?? []).map((collection) =>
        collection.slug === 'emails' ? { ...collection, versions: { drafts: true } } : collection,
      ),
      onInit: async (payload) => {
        started = payload
        await config.onInit?.(payload)
      },
    })

    try {
      const start = startApp({ name: 'emails-drafts-later-plugin', pluginsAfterMailing: [addDrafts] })

      if (testAdapterName() === 'postgres') {
        // Postgres refuses the schema before any onInit runs: drafts add a
        // `_status` select to the collection, and its enum gets the name the
        // enum of the plugin's own `status` field already has.
        await expect(start).rejects.toThrow(/enum_emails_status/)
        expect(started).toBeUndefined()
      } else {
        await expect(start).rejects.toThrow(/emails collection "emails" has drafts enabled \(versions\.drafts\)/)
        // The plugin's own startup was reached, so the refusal came from there
        // and not from building the config.
        expect(started).toBeDefined()
      }
    } finally {
      await started?.destroy()
    }
  })

  test('an emails collection with versions but without drafts sends, and a failed send is retried', async () => {
    const app = await startApp({
      name: 'emails-versions-no-drafts',
      plugin: { collections: { emails: { versions: true } }, retryDelay: 0 },
    })
    try {
      const delivered = await sendEmail(app.payload, {
        data: { html: '<p>Hi</p>', subject: 'versioned', to: 'person@example.com' },
        processImmediately: true,
      })
      expect(delivered.status).toBe('sent')
      expect(await app.payload.findByID({ id: delivered.id, collection: 'emails' })).toMatchObject({
        attempts: 0,
        status: 'sent',
      })

      // A failed attempt followed by a retry takes the claim twice, with an
      // update through the Local API in between: the path on which a claim
      // that Payload's next update undid would show.
      app.setSendError(new Error('smtp down'))
      const retried = await sendEmail(app.payload, {
        data: { html: '<p>Hi</p>', subject: 'versioned-retry', to: 'person@example.com' },
      })
      await app.payload.jobs.run({ limit: 10 })
      expect(await app.payload.findByID({ id: retried.id, collection: 'emails' })).toMatchObject({
        attempts: 1,
        status: 'pending',
      })

      app.setSendError(undefined)
      await app.payload.jobs.run({ limit: 10 })
      expect(await app.payload.findByID({ id: retried.id, collection: 'emails' })).toMatchObject({
        attempts: 1,
        status: 'sent',
      })
      expect(app.sent.filter(({ subject }) => subject === 'versioned-retry')).toHaveLength(1)
    } finally {
      await app.payload.destroy()
    }
  })
})
