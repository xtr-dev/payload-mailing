import type { Payload } from 'payload'

import { expectTransactions, testAdapterName } from '@xtr-dev/payload-tx/testing'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

import type { TestApp } from './helpers.js'

import { processEmails, retryFailedEmails, sendEmail } from '../src/index.js'
import { jobsOfEmail, startApp } from './helpers.js'

let app: TestApp
let payload: Payload

beforeAll(async () => {
  // The delay keeps a delivery in flight long enough for a second run to reach
  // its own claim while the first has not finished.
  app = await startApp({
    name: 'send-once',
    plugin: { processingTimeout: 60_000, retryAttempts: 3, retryDelay: 0 },
    sendDelayMs: 50,
  })
  payload = app.payload
})

afterAll(async () => {
  await payload.destroy()
})

const queueEmail = (subject: string) =>
  sendEmail(payload, {
    data: {
      bcc: ['bcc@example.com'],
      cc: ['cc@example.com'],
      html: '<p>Hello</p>',
      subject,
      to: ['one@example.com', 'two@example.com'],
    },
  })

const deliveriesOf = (subject: string) => app.sent.filter((message) => message.subject === subject)

describe('an email is sent at most once', () => {
  test('the database has transactions exactly when this run expects them', () => expectTransactions(payload))

  test('overlapping processEmails() calls send a pending email once', async () => {
    const email = await queueEmail('overlap')

    await Promise.all([processEmails(payload), processEmails(payload), processEmails(payload)])

    expect(deliveriesOf('overlap')).toHaveLength(1)
    const stored = await payload.findByID({ id: email.id, collection: 'emails' })
    expect(stored.status).toBe('sent')
  })

  test('overlapping processing leaves each recipient stored once', async () => {
    const email = await queueEmail('recipients')

    await Promise.all([processEmails(payload), processEmails(payload), processEmails(payload)])

    const stored = await payload.findByID({ id: email.id, collection: 'emails' })
    expect(stored.to).toEqual(['one@example.com', 'two@example.com'])
    expect(stored.cc).toEqual(['cc@example.com'])
    expect(stored.bcc).toEqual(['bcc@example.com'])
  })

  test('one jobs.run() with two jobs for the same email sends it once', async () => {
    const email = await queueEmail('two-jobs')
    await payload.jobs.queue({ input: { emailId: String(email.id) }, task: 'process-email' })
    expect(await jobsOfEmail(payload, email.id)).toHaveLength(2)

    await payload.jobs.run({ limit: 10 })

    expect(deliveriesOf('two-jobs')).toHaveLength(1)
    const stored = await payload.findByID({ id: email.id, collection: 'emails' })
    expect(stored.status).toBe('sent')
    expect(stored.to).toEqual(['one@example.com', 'two@example.com'])
  })

  test('a job queued for an attempt that another run already made does not send', async () => {
    const email = await queueEmail('overtaken-job')

    // processEmails() makes the first attempt while the job queued at creation
    // is still waiting, and the attempt fails.
    app.setSendError(new Error('smtp down'))
    await processEmails(payload)
    app.setSendError(undefined)

    const failedOnce = await payload.findByID({ id: email.id, collection: 'emails' })
    expect(failedOnce).toMatchObject({ attempts: 1, status: 'pending' })

    // Leave only the job from creation, to see what that job does by itself.
    const jobs = await jobsOfEmail(payload, email.id)
    expect(jobs.map((job) => (job.input as { attempts?: number }).attempts).sort()).toEqual([0, 1])
    const retryJob = jobs.find((job) => (job.input as { attempts?: number }).attempts === 1)!
    await payload.delete({ id: retryJob.id, collection: 'payload-jobs' })

    await payload.jobs.run({ limit: 10 })

    expect(deliveriesOf('overtaken-job')).toHaveLength(0)
    const untouched = await payload.findByID({ id: email.id, collection: 'emails' })
    expect(untouched).toMatchObject({ attempts: 1, status: 'pending' })

    // The retry itself still goes out, once.
    await Promise.all([processEmails(payload), processEmails(payload)])
    expect(deliveriesOf('overtaken-job')).toHaveLength(1)
  })

  test('a failed send is retried by its own job', async () => {
    const email = await queueEmail('retried-by-job')

    app.setSendError(new Error('smtp down'))
    await payload.jobs.run({ limit: 10 })
    app.setSendError(undefined)
    expect(await payload.findByID({ id: email.id, collection: 'emails' })).toMatchObject({
      attempts: 1,
      status: 'pending',
    })

    await payload.jobs.run({ limit: 10 })

    expect(deliveriesOf('retried-by-job')).toHaveLength(1)
    expect(await payload.findByID({ id: email.id, collection: 'emails' })).toMatchObject({
      attempts: 1,
      status: 'sent',
    })
  })

  test('concurrent recoveries release an abandoned claim once', async () => {
    const email = await queueEmail('abandoned')
    // What a process that died mid-send leaves behind: `processing`, claimed
    // longer ago than `processingTimeout`.
    await payload.update({
      id: email.id,
      collection: 'emails',
      data: { lastAttemptAt: new Date(Date.now() - 3_600_000).toISOString(), status: 'processing' },
    })

    await Promise.all([processEmails(payload), processEmails(payload), processEmails(payload)])

    // One release means one counted attempt and one retry job for it.
    const jobs = await jobsOfEmail(payload, email.id)
    expect(jobs.filter((job) => (job.input as { attempts?: number }).attempts === 1)).toHaveLength(1)
    // retryDelay is 0 here, so the released email is due at once and the same
    // calls go on to send it: once.
    expect(deliveriesOf('abandoned')).toHaveLength(1)
    const stored = await payload.findByID({ id: email.id, collection: 'emails' })
    expect(stored).toMatchObject({ attempts: 1, status: 'sent' })
    expect(stored.to).toEqual(['one@example.com', 'two@example.com'])
  })

  test('overlapping sweeps queue one retry job for an abandoned claim, and it is sent once', async () => {
    const email = await queueEmail('swept')
    await payload.update({
      id: email.id,
      collection: 'emails',
      data: { lastAttemptAt: new Date(Date.now() - 3_600_000).toISOString(), status: 'processing' },
    })

    // The sweep releases stuck emails but does not send pending ones itself.
    const sweep = () => retryFailedEmails(payload, { onlyWithAttemptsLeft: true })
    await Promise.all([sweep(), sweep(), sweep()])

    expect(await payload.findByID({ id: email.id, collection: 'emails' })).toMatchObject({
      attempts: 1,
      status: 'pending',
    })
    const jobs = await jobsOfEmail(payload, email.id)
    expect(jobs.filter((job) => (job.input as { attempts?: number }).attempts === 1)).toHaveLength(1)
    expect(deliveriesOf('swept')).toHaveLength(0)

    await payload.jobs.run({ limit: 20 })

    expect(deliveriesOf('swept')).toHaveLength(1)
    expect(await payload.findByID({ id: email.id, collection: 'emails' })).toMatchObject({
      attempts: 1,
      status: 'sent',
    })
  })

  test('a claim younger than processingTimeout is left alone', async () => {
    const email = await queueEmail('in-flight')
    await payload.update({
      id: email.id,
      collection: 'emails',
      data: { lastAttemptAt: new Date(Date.now() - 1_000).toISOString(), status: 'processing' },
    })

    await processEmails(payload)

    expect(deliveriesOf('in-flight')).toHaveLength(0)
    expect(await payload.findByID({ id: email.id, collection: 'emails' })).toMatchObject({
      attempts: 0,
      status: 'processing',
    })
  })
})

// Named so a run's output shows which database it covered.
test(`ran on ${testAdapterName()}`, () => {
  expect(['mongodb', 'postgres', 'sqlite']).toContain(testAdapterName())
})
