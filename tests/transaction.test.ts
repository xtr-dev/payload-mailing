import type { CollectionConfig, Payload, PayloadRequest } from 'payload'

import { expectTransactions, testUsesTransactions } from '@xtr-dev/payload-tx/testing'
import { createLocalReq } from 'payload'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

import type { TestApp } from './helpers.js'

import { processEmails, sendEmail } from '../src/index.js'
import { jobsOfEmail, startApp } from './helpers.js'

const emailData = (subject: string) => ({
  html: '<p>Hello</p>',
  subject,
  to: ['person@example.com'],
})

/**
 * A host collection whose afterChange hook sends an email with the hook's
 * request, and then fails when the document asks for it: what a signup or an
 * order hook does when a later step of the same operation throws.
 */
const orders: CollectionConfig = {
  slug: 'orders',
  fields: [
    { name: 'subject', type: 'text', required: true },
    { name: 'failAfterSend', type: 'checkbox' },
    { name: 'immediately', type: 'checkbox' },
  ],
  hooks: {
    afterChange: [
      async ({ doc, req }) => {
        await sendEmail(req.payload, {
          data: emailData(doc.subject),
          processImmediately: doc.immediately === true,
          req,
        })
        if (doc.failAfterSend) {
          throw new Error('a later step of the operation failed')
        }
        return doc
      },
    ],
  },
}

/** A request in a transaction of its own, as an operation's hook receives it. */
const beginRequest = async (payload: Payload): Promise<PayloadRequest> => {
  const req = await createLocalReq({}, payload)
  // `null` on a database without transactions.
  const transactionID = await payload.db.beginTransaction()
  if (transactionID) {
    req.transactionID = transactionID
  }
  return req
}

const emailsWithSubject = async (payload: Payload, subject: string) => {
  const { docs } = await payload.find({ collection: 'emails', where: { subject: { equals: subject } } })
  return docs
}

/** Everything that could send an email that is waiting. */
const runEverything = async (payload: Payload) => {
  await payload.jobs.run({ limit: 50 })
  await processEmails(payload)
}

const withTransactions = testUsesTransactions()

describe.runIf(withTransactions)('sendEmail with req, on a database with transactions', () => {
  let app: TestApp
  let payload: Payload
  const deliveriesOf = (subject: string) => app.sent.filter((message) => message.subject === subject)

  beforeAll(async () => {
    app = await startApp({ name: 'transactions', collections: [orders] })
    payload = app.payload
  })

  afterAll(async () => {
    await payload.destroy()
  })

  test('the database has transactions', () => expectTransactions(payload))

  test('a rollback leaves no email and no job, and nothing is sent', async () => {
    const req = await beginRequest(payload)
    const email = await sendEmail(payload, { data: emailData('rolled-back'), req })
    expect(email.id).toBeDefined()

    await payload.db.rollbackTransaction(req.transactionID as string)

    expect(await emailsWithSubject(payload, 'rolled-back')).toHaveLength(0)
    expect(await jobsOfEmail(payload, email.id)).toHaveLength(0)
    await runEverything(payload)
    expect(deliveriesOf('rolled-back')).toHaveLength(0)
  })

  test('nothing is sent before the commit, and the email is sent once after it', async () => {
    const req = await beginRequest(payload)
    const email = await sendEmail(payload, { data: emailData('committed'), req })

    // Another connection sees neither the email nor its job yet. A job runner
    // that came by now must not use the job up.
    expect(await emailsWithSubject(payload, 'committed')).toHaveLength(0)
    expect(await jobsOfEmail(payload, email.id)).toHaveLength(0)
    await payload.jobs.run({ limit: 50 })
    expect(deliveriesOf('committed')).toHaveLength(0)

    await payload.db.commitTransaction(req.transactionID as string)

    expect(await jobsOfEmail(payload, email.id)).toHaveLength(1)
    await payload.jobs.run({ limit: 50 })
    await runEverything(payload)
    expect(deliveriesOf('committed')).toHaveLength(1)
    expect(await payload.findByID({ id: email.id, collection: 'emails' })).toMatchObject({ status: 'sent' })
  })

  test('an email created directly with a request is queued in that transaction too', async () => {
    const req = await beginRequest(payload)
    const email = await payload.create({ collection: 'emails', data: emailData('direct-create'), req })

    await payload.db.rollbackTransaction(req.transactionID as string)

    expect(await jobsOfEmail(payload, email.id)).toHaveLength(0)
    await runEverything(payload)
    expect(deliveriesOf('direct-create')).toHaveLength(0)
  })

  test('a hook that sends and then fails sends nothing', async () => {
    await expect(
      payload.create({ collection: 'orders', data: { failAfterSend: true, subject: 'hook-failed' } }),
    ).rejects.toThrow('a later step of the operation failed')

    expect(await emailsWithSubject(payload, 'hook-failed')).toHaveLength(0)
    await runEverything(payload)
    expect(deliveriesOf('hook-failed')).toHaveLength(0)
  })

  test('a hook that sends and succeeds sends once', async () => {
    await payload.create({ collection: 'orders', data: { subject: 'hook-succeeded' } })

    expect(await emailsWithSubject(payload, 'hook-succeeded')).toHaveLength(1)
    await runEverything(payload)
    expect(deliveriesOf('hook-succeeded')).toHaveLength(1)
  })

  test('processImmediately waits for the commit, then sends without a job runner', async () => {
    const req = await beginRequest(payload)
    const email = await sendEmail(payload, {
      data: emailData('immediate-committed'),
      processImmediately: true,
      req,
    })

    // Not sent yet: the email is returned as it was created.
    expect(email.status).toBe('pending')
    expect(deliveriesOf('immediate-committed')).toHaveLength(0)

    // The commit resolves once the deferred send has run.
    await payload.db.commitTransaction(req.transactionID as string)

    expect(deliveriesOf('immediate-committed')).toHaveLength(1)
    expect(await payload.findByID({ id: email.id, collection: 'emails' })).toMatchObject({ status: 'sent' })
    await runEverything(payload)
    expect(deliveriesOf('immediate-committed')).toHaveLength(1)
  })

  test('processImmediately in a hook sends by the time the operation returns', async () => {
    await payload.create({ collection: 'orders', data: { immediately: true, subject: 'immediate-hook' } })

    expect(deliveriesOf('immediate-hook')).toHaveLength(1)
    const [email] = await emailsWithSubject(payload, 'immediate-hook')
    expect(email.status).toBe('sent')
  })

  test('processImmediately sends nothing when the transaction rolls back', async () => {
    await expect(
      payload.create({
        collection: 'orders',
        data: { failAfterSend: true, immediately: true, subject: 'immediate-rolled-back' },
      }),
    ).rejects.toThrow()

    expect(await emailsWithSubject(payload, 'immediate-rolled-back')).toHaveLength(0)
    await runEverything(payload)
    expect(deliveriesOf('immediate-rolled-back')).toHaveLength(0)
  })

  test('a failed delivery after the commit does not fail the operation and is retried', async () => {
    app.setSendError(new Error('smtp down'))
    const order = await payload.create({
      collection: 'orders',
      data: { immediately: true, subject: 'immediate-failed-delivery' },
    })
    app.setSendError(undefined)

    expect(order.id).toBeDefined()
    const [email] = await emailsWithSubject(payload, 'immediate-failed-delivery')
    expect(email).toMatchObject({ attempts: 1, error: 'smtp down', status: 'pending' })
    const jobs = await jobsOfEmail(payload, email.id)
    expect(jobs.some((job) => (job.input as { attempts?: number }).attempts === 1)).toBe(true)
  })

  test('processImmediately with a request whose transaction has ended leaves the send to the job', async () => {
    const req = await beginRequest(payload)
    await payload.db.commitTransaction(req.transactionID as string)

    const email = await sendEmail(payload, {
      data: emailData('ended-transaction'),
      processImmediately: true,
      req,
    })

    expect(email.status).toBe('pending')
    expect(deliveriesOf('ended-transaction')).toHaveLength(0)

    await payload.jobs.run({ limit: 50 })
    expect(deliveriesOf('ended-transaction')).toHaveLength(1)
  })

  test("the send's context keys do not stay on the caller's request", async () => {
    const req = await beginRequest(payload)
    req.context = { emailQueueName: 'the-callers-own', keep: 'me' }

    await sendEmail(payload, { data: emailData('context'), queue: 'priority', req })

    expect(req.context).toEqual({ emailQueueName: 'the-callers-own', keep: 'me' })
    await payload.db.rollbackTransaction(req.transactionID as string)
  })

  test('without req the email and its job are stored when sendEmail returns', async () => {
    const email = await sendEmail(payload, { data: emailData('no-req') })

    expect(await jobsOfEmail(payload, email.id)).toHaveLength(1)
    const sent = await sendEmail(payload, { data: emailData('no-req-immediate'), processImmediately: true })
    expect(sent.status).toBe('sent')
    expect(deliveriesOf('no-req-immediate')).toHaveLength(1)
  })
})

// Runs on every adapter: on SQLite as it is, on Postgres and MongoDB with
// their transactions turned off.
describe('sendEmail with req, on a database without transactions', () => {
  let app: TestApp
  let payload: Payload
  const deliveriesOf = (subject: string) => app.sent.filter((message) => message.subject === subject)

  beforeAll(async () => {
    app = await startApp({ name: 'no-transactions', collections: [orders], database: { transactions: false } })
    payload = app.payload
  })

  afterAll(async () => {
    await payload.destroy()
  })

  test('the database has no transactions', () => expectTransactions(payload, { transactions: false }))

  test('req makes no difference: the email and its job are stored at once', async () => {
    const req = await beginRequest(payload)
    const email = await sendEmail(payload, { data: emailData('stored-at-once'), req })

    expect(await emailsWithSubject(payload, 'stored-at-once')).toHaveLength(1)
    expect(await jobsOfEmail(payload, email.id)).toHaveLength(1)
    await payload.jobs.run({ limit: 50 })
    expect(deliveriesOf('stored-at-once')).toHaveLength(1)
  })

  test('processImmediately with req sends before sendEmail returns', async () => {
    const req = await beginRequest(payload)
    const email = await sendEmail(payload, {
      data: emailData('immediate-at-once'),
      processImmediately: true,
      req,
    })

    expect(email.status).toBe('sent')
    expect(deliveriesOf('immediate-at-once')).toHaveLength(1)
  })

  test('an email sent from a hook stays when the operation fails afterwards', async () => {
    await expect(
      payload.create({ collection: 'orders', data: { failAfterSend: true, subject: 'kept' } }),
    ).rejects.toThrow()

    // Nothing undoes the write here, which is what the startup warning is about.
    expect(await emailsWithSubject(payload, 'kept')).toHaveLength(1)
  })
})
