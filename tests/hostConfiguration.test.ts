import type { Payload } from 'payload'

import { afterAll, beforeAll, describe, expect, test } from 'vitest'

import type { TestApp } from './helpers.js'

import { getMailing, sendEmail } from '../src/index.js'
import { startApp } from './helpers.js'

let app: TestApp
let payload: Payload

beforeAll(async () => {
  app = await startApp({
    name: 'host-configuration',
    plugin: {
      // An override object that also renames the collection.
      collections: { emails: { slug: 'outbox' } },
      // No sender in the plugin options: the adapter's default has to do.
      defaultFrom: undefined,
      retryAttempts: 0,
    },
  })
  payload = app.payload
})

afterAll(async () => {
  await payload.destroy()
})

describe('host configuration', () => {
  test('an emails collection renamed through an override object sends', async () => {
    expect(getMailing(payload).collections.emails).toBe('outbox')

    const email = await sendEmail(payload, {
      data: { html: '<p>Hi</p>', subject: 'renamed', to: 'person@example.com' },
      processImmediately: true,
    })

    expect(email.status).toBe('sent')
    expect(await payload.findByID({ id: email.id, collection: 'outbox' })).toMatchObject({ status: 'sent' })
  })

  test('without defaultFrom or a from of its own, an email goes out from the adapter default sender', () => {
    const message = app.sent.find(({ subject }) => subject === 'renamed')
    expect(message?.from).toBe('"Adapter Default" <adapter-default@example.com>')
  })

  test('a subject with line breaks reaches the adapter as one line', async () => {
    await sendEmail(payload, {
      data: { html: '<p>Hi</p>', subject: 'two\r\nlines', to: 'person@example.com' },
      processImmediately: true,
    })

    expect(app.sent.some(({ subject }) => subject === 'two lines')).toBe(true)
  })

  test('retryAttempts: 0 fails an email at its first failed attempt', async () => {
    app.setSendError(new Error('smtp down'))
    const email = await sendEmail(payload, {
      data: { html: '<p>Hi</p>', subject: 'no-retry', to: 'person@example.com' },
    })
    await payload.jobs.run({ limit: 10 })
    app.setSendError(undefined)

    expect(await payload.findByID({ id: email.id, collection: 'outbox' })).toMatchObject({
      attempts: 1,
      status: 'failed',
    })
  })
})
