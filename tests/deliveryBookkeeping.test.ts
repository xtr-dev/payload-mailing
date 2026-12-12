import type { CollectionAfterChangeHook, CollectionBeforeChangeHook, Payload } from 'payload'

import { claimUpdate } from '@xtr-dev/payload-tx'
import { expectTransactions } from '@xtr-dev/payload-tx/testing'
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest'

import type { TestApp } from './helpers.js'

import { Emails, processEmailById, processEmails, retryFailedEmails, sendEmail } from '../src/index.js'
import { jobsOfEmail, startApp } from './helpers.js'

/** One status change of an email as the host's own afterChange hook saw it. */
interface SeenChange {
  from: string | undefined
  subject: string
  to: string
}

/**
 * Host hooks on the emails collection that fail the way a hook with a bug (or
 * one that calls a service that is down) does. The `afterChange` hook records
 * every status it is shown and throws for the statuses in `throwOn`. The
 * switches in `faults` make a hook throw on updates only, so that creating an
 * email keeps working:
 *
 * - `attemptCountAfter`: `afterChange` throws when the update changed `attempts`.
 * - `attemptCountBefore`: `beforeChange` throws when the update changes `attempts`.
 * - `everyUpdate`: `afterChange` throws on every update.
 */
const hostHook = () => {
  const seen: SeenChange[] = []
  const throwOn = new Set<string>()
  const faults = { attemptCountAfter: false, attemptCountBefore: false, everyUpdate: false }
  const hook: CollectionAfterChangeHook = ({ doc, operation, previousDoc }) => {
    seen.push({ from: previousDoc?.status, subject: doc.subject, to: doc.status })
    if (throwOn.has(doc.status)) {
      throw new Error(`host hook failed on ${doc.status}`)
    }
    if (operation === 'update' && faults.everyUpdate) {
      throw new Error('host hook failed on an update')
    }
    if (operation === 'update' && faults.attemptCountAfter && doc.attempts !== previousDoc?.attempts) {
      throw new Error('host afterChange hook failed on the attempt count')
    }
    return doc
  }
  const beforeChange: CollectionBeforeChangeHook = ({ data, operation, originalDoc }) => {
    if (
      operation === 'update' &&
      faults.attemptCountBefore &&
      data.attempts !== undefined &&
      data.attempts !== originalDoc?.attempts
    ) {
      throw new Error('host beforeChange hook failed on the attempt count')
    }
    return data
  }
  return { beforeChange, faults, hook, seen, throwOn }
}

const emailsWithHostHooks = (host: ReturnType<typeof hostHook>) => ({
  hooks: {
    ...Emails.hooks,
    afterChange: [...(Emails.hooks?.afterChange ?? []), host.hook],
    beforeChange: [...(Emails.hooks?.beforeChange ?? []), host.beforeChange],
  },
})

/**
 * Makes an email look like it was last written `ageMs` ago. The sweep leaves
 * recently written emails alone, and the tests cannot wait that long.
 */
const backdate = (payload: Payload, emailId: number | string, ageMs = 600_000) =>
  claimUpdate(payload, { id: emailId, collection: 'emails', set: { updatedAt: new Date(Date.now() - ageMs) } })

/** What a process that died mid-send leaves behind. */
const abandonClaim = (payload: Payload, emailId: number | string, attempts: number) =>
  payload.update({
    id: emailId,
    collection: 'emails',
    context: { mailingSkipEmailJob: true },
    data: { attempts, lastAttemptAt: new Date(Date.now() - 3_600_000).toISOString(), status: 'processing' },
  })

const emailData = (subject: string) => ({ html: '<p>Hello</p>', subject, to: ['one@example.com'] })

describe.each([
  { name: 'with the transactions of the database', transactions: undefined },
  { name: 'with transactions turned off', transactions: false as const },
])('bookkeeping around a delivery, $name', ({ transactions }) => {
  let app: TestApp
  let payload: Payload
  const host = hostHook()
  const deliveriesOf = (subject: string) => app.sent.filter((message) => message.subject === subject)
  const seenOf = (subject: string) => host.seen.filter((change) => change.subject === subject)

  beforeAll(async () => {
    app = await startApp({
      name: transactions === false ? 'bookkeeping-no-tx' : 'bookkeeping',
      database: transactions === false ? { transactions: false } : undefined,
      plugin: {
        collections: { emails: emailsWithHostHooks(host) },
        processingTimeout: 60_000,
        retryAttempts: 3,
        retryDelay: 0,
      },
    })
    payload = app.payload
  })

  afterEach(() => {
    host.throwOn.clear()
    Object.assign(host.faults, { attemptCountAfter: false, attemptCountBefore: false, everyUpdate: false })
    app.setSendError(undefined)
    vi.restoreAllMocks()
  })

  afterAll(async () => {
    await payload.destroy()
  })

  test('the database has transactions exactly when this run expects them', () =>
    expectTransactions(payload, transactions === false ? { transactions: false } : undefined))

  test('the host hook sees a delivered email become `sent`, and not the claim before it', async () => {
    await sendEmail(payload, { data: emailData('seen-sent') })

    await processEmails(payload)

    expect(seenOf('seen-sent')).toEqual([
      { from: undefined, subject: 'seen-sent', to: 'pending' },
      { from: 'processing', subject: 'seen-sent', to: 'sent' },
    ])
  })

  test('the host hook runs once for a failed attempt with attempts left, and sees the new attempt count with `pending`', async () => {
    const email = await sendEmail(payload, { data: emailData('seen-retry') })
    host.seen.length = 0
    app.setSendError(new Error('smtp down'))

    await processEmailById(payload, String(email.id))

    // The attempt is counted in the write that sets `pending`, so there is no
    // run in which the status stays `processing`.
    expect(seenOf('seen-retry')).toEqual([{ from: 'processing', subject: 'seen-retry', to: 'pending' }])
    expect(await payload.findByID({ id: email.id, collection: 'emails' })).toMatchObject({
      attempts: 1,
      error: 'smtp down',
      status: 'pending',
    })
  })

  test('the host hook runs once for a failed last attempt, and sees the new attempt count with `failed`', async () => {
    const email = await sendEmail(payload, { data: emailData('seen-failed') })
    await payload.update({
      id: email.id,
      collection: 'emails',
      context: { mailingSkipEmailJob: true },
      data: { attempts: 2 },
    })
    host.seen.length = 0
    app.setSendError(new Error('smtp down'))

    await processEmailById(payload, String(email.id))

    expect(seenOf('seen-failed')).toEqual([{ from: 'processing', subject: 'seen-failed', to: 'failed' }])
    expect(await payload.findByID({ id: email.id, collection: 'emails' })).toMatchObject({
      attempts: 3,
      error: 'smtp down',
      status: 'failed',
    })
  })

  describe.each([
    { name: 'afterChange', fault: 'attemptCountAfter' as const },
    { name: 'beforeChange', fault: 'attemptCountBefore' as const },
  ])('a host $name hook that throws in the write that counts a failed attempt', ({ name, fault }) => {
    test('leaves the email pending with the attempt counted and the send error kept, and the retry sends it', async () => {
      const subject = `count-throws-${name}`
      const email = await sendEmail(payload, { data: emailData(subject) })
      host.faults[fault] = true
      app.setSendError(new Error('smtp down'))

      await processEmailById(payload, String(email.id))

      expect(await payload.findByID({ id: email.id, collection: 'emails' })).toMatchObject({
        attempts: 1,
        error: 'smtp down',
        status: 'pending',
      })
      // The retry job is queued for the counted attempt, and no other job is
      // left that could run.
      const liveJobs = (await jobsOfEmail(payload, email.id)).filter((job) => !job.completedAt && !job.hasError)
      expect(liveJobs.map((job) => (job.input as { attempts?: number }).attempts)).toContain(1)

      // Nothing treats the email as stuck: a sweep neither counts another
      // attempt nor changes the error.
      await retryFailedEmails(payload, { onlyWithAttemptsLeft: true })
      expect(await payload.findByID({ id: email.id, collection: 'emails' })).toMatchObject({
        attempts: 1,
        error: 'smtp down',
        status: 'pending',
      })

      app.setSendError(undefined)
      await payload.jobs.run({ limit: 50 })

      expect(deliveriesOf(subject)).toHaveLength(1)
      expect(await payload.findByID({ id: email.id, collection: 'emails' })).toMatchObject({
        attempts: 1,
        status: 'sent',
      })
    })

    test('leaves the email failed after its last attempt, with the send error kept', async () => {
      const email = await sendEmail(payload, { data: emailData(`count-throws-last-${name}`) })
      await payload.update({
        id: email.id,
        collection: 'emails',
        context: { mailingSkipEmailJob: true },
        data: { attempts: 2 },
      })
      host.faults[fault] = true
      app.setSendError(new Error('smtp down'))

      await processEmailById(payload, String(email.id))

      expect(await payload.findByID({ id: email.id, collection: 'emails' })).toMatchObject({
        attempts: 3,
        error: 'smtp down',
        status: 'failed',
      })
    })
  })

  test('a host hook that throws on every update still lets a failing email use its attempts and end up failed', async () => {
    const email = await sendEmail(payload, { data: emailData('every-update-throws') })
    host.faults.everyUpdate = true
    app.setSendError(new Error('smtp down'))

    for (const attempts of [1, 2]) {
      await processEmails(payload)
      expect(await payload.findByID({ id: email.id, collection: 'emails' })).toMatchObject({
        attempts,
        error: 'smtp down',
        status: 'pending',
      })
    }
    await processEmails(payload)
    await retryFailedEmails(payload, { onlyWithAttemptsLeft: true })

    const stored = await payload.findByID({ id: email.id, collection: 'emails' })
    expect(stored).toMatchObject({ attempts: 3, error: 'smtp down', status: 'failed' })
    expect(stored.to).toEqual(['one@example.com'])
    expect(deliveriesOf('every-update-throws')).toHaveLength(0)
  })

  test('a host hook that throws on every update does not keep a failed attempt from being retried and delivered once', async () => {
    const email = await sendEmail(payload, { data: emailData('every-update-throws-then-sent') })
    host.faults.everyUpdate = true
    app.setSendError(new Error('smtp down'))
    await processEmailById(payload, String(email.id))
    app.setSendError(undefined)

    await payload.jobs.run({ limit: 50 })
    await payload.jobs.run({ limit: 50 })
    await retryFailedEmails(payload, { onlyWithAttemptsLeft: true })

    expect(deliveriesOf('every-update-throws-then-sent')).toHaveLength(1)
    const stored = await payload.findByID({ id: email.id, collection: 'emails' })
    expect(stored).toMatchObject({ attempts: 1, status: 'sent' })
    expect(stored.error ?? null).toBeNull()
  })

  test('a host hook that throws on `sent` does not make processEmails() send the email again', async () => {
    const email = await sendEmail(payload, { data: emailData('hook-throws-on-sent') })
    host.throwOn.add('sent')

    await processEmails(payload)
    await processEmails(payload)
    await retryFailedEmails(payload, { onlyWithAttemptsLeft: true })

    expect(deliveriesOf('hook-throws-on-sent')).toHaveLength(1)
    const stored = await payload.findByID({ id: email.id, collection: 'emails' })
    expect(stored).toMatchObject({ attempts: 0, status: 'sent' })
    expect(stored.error ?? null).toBeNull()
    expect(stored.sentAt).toBeTruthy()
    expect(stored.to).toEqual(['one@example.com'])
  })

  test('a host hook that throws on `sent` does not make the job runner send the email again', async () => {
    const email = await sendEmail(payload, { data: emailData('hook-throws-in-job') })
    host.throwOn.add('sent')

    await payload.jobs.run({ limit: 10 })
    await payload.jobs.run({ limit: 10 })

    expect(deliveriesOf('hook-throws-in-job')).toHaveLength(1)
    expect(await payload.findByID({ id: email.id, collection: 'emails' })).toMatchObject({
      attempts: 0,
      status: 'sent',
    })
    // Nothing is left to run for it: no retry job was queued for a "failure".
    expect((await jobsOfEmail(payload, email.id)).filter((job) => !job.completedAt)).toHaveLength(0)
  })

  test('a host hook that throws on `failed` leaves the email failed after its last attempt', async () => {
    const email = await sendEmail(payload, { data: emailData('hook-throws-on-failed') })
    await payload.update({
      id: email.id,
      collection: 'emails',
      context: { mailingSkipEmailJob: true },
      data: { attempts: 2 },
    })
    host.throwOn.add('failed')
    app.setSendError(new Error('smtp down'))

    await processEmails(payload)

    expect(await payload.findByID({ id: email.id, collection: 'emails' })).toMatchObject({
      attempts: 3,
      error: 'smtp down',
      status: 'failed',
    })
  })

  test('the host hook sees a stuck email with no attempts left become `failed`, once', async () => {
    const email = await sendEmail(payload, { data: emailData('stuck-last-attempt') })
    await abandonClaim(payload, email.id, 2)
    host.seen.length = 0

    await Promise.all([
      retryFailedEmails(payload, { onlyWithAttemptsLeft: true }),
      retryFailedEmails(payload, { onlyWithAttemptsLeft: true }),
      retryFailedEmails(payload, { onlyWithAttemptsLeft: true }),
    ])

    expect(seenOf('stuck-last-attempt')).toEqual([
      { from: 'processing', subject: 'stuck-last-attempt', to: 'failed' },
    ])
    const stored = await payload.findByID({ id: email.id, collection: 'emails' })
    expect(stored).toMatchObject({ attempts: 3, status: 'failed' })
    expect(stored.error).toMatch(/interrupted/)
    expect(stored.to).toEqual(['one@example.com'])
    expect(deliveriesOf('stuck-last-attempt')).toHaveLength(0)
  })

  test('a stuck email with no attempts left becomes `failed` although the host hook throws', async () => {
    const email = await sendEmail(payload, { data: emailData('stuck-hook-throws') })
    await abandonClaim(payload, email.id, 2)
    host.throwOn.add('failed')

    await retryFailedEmails(payload, { onlyWithAttemptsLeft: true })
    await retryFailedEmails(payload, { onlyWithAttemptsLeft: true })

    const stored = await payload.findByID({ id: email.id, collection: 'emails' })
    expect(stored).toMatchObject({ attempts: 3, status: 'failed' })
    expect(stored.error).toMatch(/interrupted/)
  })

  test('the host hook sees a stuck email with attempts left go back to `pending`, once', async () => {
    const email = await sendEmail(payload, { data: emailData('stuck-with-attempts') })
    const claimedAt = new Date(Date.now() - 3_600_000).toISOString()
    await payload.update({
      id: email.id,
      collection: 'emails',
      context: { mailingSkipEmailJob: true },
      data: { lastAttemptAt: claimedAt, status: 'processing' },
    })
    const jobsBefore = (await jobsOfEmail(payload, email.id)).length
    host.seen.length = 0

    await Promise.all([
      retryFailedEmails(payload, { onlyWithAttemptsLeft: true }),
      retryFailedEmails(payload, { onlyWithAttemptsLeft: true }),
    ])

    expect(seenOf('stuck-with-attempts')).toEqual([
      { from: 'processing', subject: 'stuck-with-attempts', to: 'pending' },
    ])
    const stored = await payload.findByID({ id: email.id, collection: 'emails' })
    expect(stored).toMatchObject({ attempts: 1, status: 'pending' })
    // The retry delay is still measured from the interrupted attempt.
    expect(new Date(stored.lastAttemptAt).toISOString()).toBe(claimedAt)
    // One retry job, and none from the collection's own job-queueing hook.
    expect(await jobsOfEmail(payload, email.id)).toHaveLength(jobsBefore + 1)
  })

  describe('a pending email that has no job', () => {
    const sweep = () => retryFailedEmails(payload, { onlyWithAttemptsLeft: true })
    const liveJobsOf = async (emailId: number | string) =>
      (await jobsOfEmail(payload, emailId)).filter((job) => !job.completedAt && !job.hasError)

    /** A pending email whose job is gone, last written ten minutes ago. */
    const emailWithoutJob = async (subject: string, data: Record<string, unknown> = {}) => {
      const email = await sendEmail(payload, { data: { ...emailData(subject), ...data } })
      for (const job of await jobsOfEmail(payload, email.id)) {
        await payload.delete({ id: job.id, collection: 'payload-jobs' })
      }
      await backdate(payload, email.id)
      return email
    }

    test('gets one job from overlapping sweeps, and the job runner then sends it', async () => {
      const email = await emailWithoutJob('no-job')

      await Promise.all([sweep(), sweep(), sweep()])

      const jobs = await liveJobsOf(email.id)
      expect(jobs).toHaveLength(1)
      expect(jobs[0].input).toMatchObject({ attempts: 0, emailId: String(email.id) })
      expect(deliveriesOf('no-job')).toHaveLength(0)

      // A later sweep finds the job and adds none.
      await backdate(payload, email.id)
      await sweep()
      expect(await liveJobsOf(email.id)).toHaveLength(1)

      await payload.jobs.run({ limit: 50 })
      expect(deliveriesOf('no-job')).toHaveLength(1)
      expect(await payload.findByID({ id: email.id, collection: 'emails' })).toMatchObject({ status: 'sent' })
    })

    test('keeps its recipients through the sweep', async () => {
      const email = await emailWithoutJob('no-job-recipients', { cc: ['cc@example.com'] })

      await Promise.all([sweep(), sweep()])

      const stored = await payload.findByID({ id: email.id, collection: 'emails' })
      expect(stored.to).toEqual(['one@example.com'])
      expect(stored.cc).toEqual(['cc@example.com'])
    })

    test('is left alone while it has a job that can still run', async () => {
      const email = await sendEmail(payload, { data: emailData('has-job') })
      await backdate(payload, email.id)

      await sweep()

      expect(await liveJobsOf(email.id)).toHaveLength(1)
    })

    test('gets a job when the only job it has was queued for an earlier attempt', async () => {
      // The first attempt failed and its retry job could not be queued: the job
      // from creation is still there, but it does not send an email that has
      // been attempted since.
      const email = await sendEmail(payload, { data: emailData('outdated-job') })
      await payload.update({
        id: email.id,
        collection: 'emails',
        context: { mailingSkipEmailJob: true },
        data: { attempts: 1, lastAttemptAt: new Date(Date.now() - 3_600_000).toISOString() },
      })
      await backdate(payload, email.id)

      await sweep()

      const attempts = (await liveJobsOf(email.id)).map((job) => (job.input as { attempts?: number }).attempts)
      expect(attempts.sort()).toEqual([0, 1])
      await payload.jobs.run({ limit: 50 })
      expect(deliveriesOf('outdated-job')).toHaveLength(1)
    })

    test('is left alone when it was written a moment ago', async () => {
      const email = await sendEmail(payload, { data: emailData('just-written') })
      for (const job of await jobsOfEmail(payload, email.id)) {
        await payload.delete({ id: job.id, collection: 'payload-jobs' })
      }

      await sweep()

      expect(await liveJobsOf(email.id)).toHaveLength(0)
    })

    test('is left alone until its scheduledAt has passed', async () => {
      const email = await emailWithoutJob('not-due', {
        scheduledAt: new Date(Date.now() + 3_600_000).toISOString(),
      })

      await sweep()

      expect(await liveJobsOf(email.id)).toHaveLength(0)
    })

    test.runIf(transactions === false)(
      'is what a failed job queueing leaves behind, and the sweep repairs it',
      async () => {
        vi.spyOn(payload.jobs, 'queue').mockRejectedValueOnce(new Error('jobs table locked'))
        const email = await sendEmail(payload, { data: emailData('queueing-failed') })
        expect(email.status).toBe('pending')
        expect(await liveJobsOf(email.id)).toHaveLength(0)
        await backdate(payload, email.id)

        await sweep()
        await payload.jobs.run({ limit: 50 })

        expect(deliveriesOf('queueing-failed')).toHaveLength(1)
      },
    )
  })
})
