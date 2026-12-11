import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { collectionsOfUnsupportedAdapter } from '../../tests/unsupportedAdapter.js'
import Emails from '../collections/Emails.js'
import { SKIP_EMAIL_JOB_CONTEXT_KEY } from '../utils/jobContext.js'
import { MailingService } from './MailingService.js'

// A stub Payload with a jobs API, so the failure path's retry scheduling can be
// observed. `find` serves both the emails selection and the payload-jobs lookup
// that picks the retry job's queue.
const stubPayload = (jobsFound: any[] = []) =>
  ({
    // An adapter without an atomic claim: the service falls back to the
    // guarded `update` these tests observe (see collectionsOfUnsupportedAdapter).
    collections: collectionsOfUnsupportedAdapter,
    db: {},
    email: { sendEmail: vi.fn().mockRejectedValue(new Error('smtp down')) },
    find: vi.fn().mockImplementation(({ collection }: any) =>
      Promise.resolve(collection === 'payload-jobs' ? { docs: jobsFound } : { docs: [] }),
    ),
    findByID: vi.fn(),
    jobs: { queue: vi.fn().mockResolvedValue({ id: 'retry-job' }) },
    update: vi.fn().mockResolvedValue({ docs: [{ id: '1' }] }),
  }) as any

// retryFailedEmails first looks for stale `processing` claims
// (recoverStaleClaims) and for due `pending` emails without a job
// (queueMissingJobs); these helpers keep those two lookups out of the way of
// tests about the selection of `failed` emails.
const whereOf = (args: any) => JSON.stringify(args?.where ?? {})
const isStaleClaimLookup = (args: any) => whereOf(args).includes('"processing"')
const isMissingJobLookup = (args: any) => whereOf(args).includes('"pending"')
const isOtherLookup = (args: any) => isStaleClaimLookup(args) || isMissingJobLookup(args)
const emailSelection = (find: any) => find.mock.calls.map((call: any[]) => call[0]).find((args: any) => !isOtherLookup(args))
const selectionReturns = (docs: any[]) => (args: any) =>
  Promise.resolve({ docs: isOtherLookup(args) ? [] : docs })

const email = (attempts: number) => ({
  id: '1',
  attempts,
  from: 'sender@example.com',
  html: '<p>hi</p>',
  subject: 'Hello',
  to: 'user@example.com',
})

const NOW = new Date('2026-01-01T00:00:00.000Z')

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('a failed send with attempts left is retried automatically', () => {
  test('queues a process-email job delayed by retryDelay', async () => {
    const payload = stubPayload()
    payload.findByID.mockResolvedValue(email(0))
    const svc = new MailingService(payload, { queue: 'mail', retryAttempts: 3, retryDelay: 60000 } as any)

    await svc.processEmailItem('1', 'pending')

    expect(payload.jobs.queue).toHaveBeenCalledTimes(1)
    expect(payload.jobs.queue).toHaveBeenCalledWith({
      // The count after the failed try: the retry job only sends the email
      // while it still has this count.
      input: { attempts: 1, emailId: '1' },
      queue: 'mail',
      task: 'process-email',
      waitUntil: new Date(NOW.getTime() + 60000),
    })
  })

  test('uses the default five-minute delay and the default queue when unset', async () => {
    const payload = stubPayload()
    payload.findByID.mockResolvedValue(email(0))
    const svc = new MailingService(payload, {} as any)

    await svc.processEmailItem('1', 'pending')

    expect(payload.jobs.queue).toHaveBeenCalledWith(
      expect.objectContaining({ queue: 'default', waitUntil: new Date(NOW.getTime() + 300000) }),
    )
  })

  test('keeps the queue of the email\'s previous job (a per-send queue override)', async () => {
    const payload = stubPayload([{ id: 'job-1', input: { emailId: '1' }, queue: 'high' }])
    payload.findByID.mockResolvedValue(email(0))
    const svc = new MailingService(payload, { queue: 'mail' } as any)

    await svc.processEmailItem('1', 'pending')

    expect(payload.jobs.queue).toHaveBeenCalledWith(expect.objectContaining({ queue: 'high' }))
  })

  test('the pending write tells the afterChange hook not to queue its own undelayed job', async () => {
    const payload = stubPayload()
    payload.findByID.mockResolvedValue(email(0))
    const svc = new MailingService(payload, {} as any)

    await svc.processEmailItem('1', 'pending')

    const pendingWrite = payload.update.mock.calls.find((call: any[]) => call[0].data.status === 'pending')
    expect(pendingWrite[0].context).toEqual({ [SKIP_EMAIL_JOB_CONTEXT_KEY]: true })

    // Feed that write through the real hook: it must not queue anything.
    const hookPayload = { find: vi.fn(), jobs: { queue: vi.fn() } }
    const afterChange = (Emails.hooks as any).afterChange[0]
    await afterChange({
      doc: { id: '1', jobs: [], status: 'pending' },
      operation: 'update',
      previousDoc: { id: '1', status: 'processing' },
      req: { context: pendingWrite[0].context, payload: hookPayload },
    })
    expect(hookPayload.jobs.queue).not.toHaveBeenCalled()
    expect(hookPayload.find).not.toHaveBeenCalled()
  })

  test('the last allowed attempt marks the email failed and queues no retry', async () => {
    const payload = stubPayload()
    payload.findByID.mockResolvedValue(email(2))
    const svc = new MailingService(payload, { retryAttempts: 3 } as any)

    await svc.processEmailItem('1', 'pending')

    const finalCall = payload.update.mock.calls[payload.update.mock.calls.length - 1][0]
    expect(finalCall.data.status).toBe('failed')
    expect(payload.jobs.queue).not.toHaveBeenCalled()
  })

  test('a successful send queues no retry', async () => {
    const payload = stubPayload()
    payload.email.sendEmail.mockResolvedValue(undefined)
    payload.findByID.mockResolvedValue(email(0))
    const svc = new MailingService(payload, {} as any)

    await svc.processEmailItem('1', 'pending')

    expect(payload.jobs.queue).not.toHaveBeenCalled()
  })

  test('a lost claim queues no retry (the winning run owns the email)', async () => {
    const payload = stubPayload()
    payload.update.mockResolvedValue({ docs: [] })
    const svc = new MailingService(payload, {} as any)

    await svc.processEmailItem('1', 'pending')

    expect(payload.jobs.queue).not.toHaveBeenCalled()
  })

  test('a failure to queue the retry is logged, not thrown', async () => {
    const payload = stubPayload()
    payload.findByID.mockResolvedValue(email(0))
    payload.jobs.queue.mockRejectedValue(new Error('queue down'))
    const svc = new MailingService(payload, {} as any)

    await expect(svc.processEmailItem('1', 'pending')).resolves.toBeUndefined()
  })

  test('without a jobs API the email is left pending for processEmails()', async () => {
    const payload = stubPayload()
    delete payload.jobs
    payload.findByID.mockResolvedValue(email(0))
    const svc = new MailingService(payload, {} as any)

    await expect(svc.processEmailItem('1', 'pending')).resolves.toBeUndefined()
    const finalCall = payload.update.mock.calls[payload.update.mock.calls.length - 1][0]
    expect(finalCall.data.status).toBe('pending')
  })
})

describe('processEmails honours retryDelay for emails that already failed', () => {
  test('only selects fresh emails or ones whose last attempt is at least retryDelay old', async () => {
    const payload = stubPayload()
    const svc = new MailingService(payload, { retryDelay: 60000 } as any)

    await svc.processEmails()

    // processEmails only looks for stale claims before its own selection.
    const findCall = payload.find.mock.calls.map((call: any[]) => call[0]).find((args: any) => !isStaleClaimLookup(args))
    expect(findCall.where.and[2]).toEqual({
      or: [
        { attempts: { exists: false } },
        { attempts: { equals: 0 } },
        { lastAttemptAt: { exists: false } },
        { lastAttemptAt: { less_than_equal: new Date(NOW.getTime() - 60000).toISOString() } },
      ],
    })
  })
})

describe('retryFailedEmails gives failed emails one more attempt', () => {
  test('selects failed emails whatever their attempt count, once retryDelay has passed, oldest first', async () => {
    const payload = stubPayload()
    const svc = new MailingService(payload, { retryAttempts: 3, retryDelay: 60000 } as any)

    await svc.retryFailedEmails()

    const findCall = emailSelection(payload.find)
    expect(findCall.limit).toBe(20)
    expect(findCall.sort).toBe('lastAttemptAt')
    // No `attempts < retryAttempts` clause: an email only becomes `failed`
    // once its attempts are used up, so such a clause matched nothing.
    expect(findCall.where).toEqual({
      and: [
        { status: { equals: 'failed' } },
        {
          or: [
            { lastAttemptAt: { exists: false } },
            { lastAttemptAt: { less_than_equal: new Date(NOW.getTime() - 60000).toISOString() } },
          ],
        },
      ],
    })
  })

  test('an exhausted email is claimed from failed and sent', async () => {
    const payload = stubPayload()
    payload.find.mockImplementation(selectionReturns([{ id: '1' }]))
    payload.email.sendEmail.mockResolvedValue(undefined)
    payload.findByID.mockResolvedValue(email(3))
    const svc = new MailingService(payload, { retryAttempts: 3 } as any)

    await svc.retryFailedEmails()

    expect(payload.update.mock.calls[0][0].where.and[1]).toEqual({ status: { equals: 'failed' } })
    expect(payload.email.sendEmail).toHaveBeenCalledTimes(1)
    const finalCall = payload.update.mock.calls[payload.update.mock.calls.length - 1][0]
    expect(finalCall.data.status).toBe('sent')
  })

  test('if the extra attempt fails the email stays failed and no retry job is queued', async () => {
    const payload = stubPayload()
    payload.find.mockImplementation(selectionReturns([{ id: '1' }]))
    payload.findByID.mockResolvedValue(email(3))
    const svc = new MailingService(payload, { retryAttempts: 3 } as any)

    await svc.retryFailedEmails()

    const finalCall = payload.update.mock.calls[payload.update.mock.calls.length - 1][0]
    expect(finalCall.data.status).toBe('failed')
    const attemptsUpdate = payload.update.mock.calls.find((call: any[]) => call[0].data.attempts !== undefined)
    expect(attemptsUpdate[0].data.attempts).toBe(4)
    expect(payload.jobs.queue).not.toHaveBeenCalled()
  })
})

describe('retryFailedEmails with onlyWithAttemptsLeft leaves exhausted emails failed', () => {
  test('only selects failed emails whose attempts are below retryAttempts', async () => {
    const payload = stubPayload()
    const svc = new MailingService(payload, { retryAttempts: 4, retryDelay: 60000 } as any)

    await svc.retryFailedEmails({ onlyWithAttemptsLeft: true })

    const findCall = emailSelection(payload.find)
    expect(findCall.where).toEqual({
      and: [
        { status: { equals: 'failed' } },
        {
          or: [
            { lastAttemptAt: { exists: false } },
            { lastAttemptAt: { less_than_equal: new Date(NOW.getTime() - 60000).toISOString() } },
          ],
        },
        {
          or: [
            { attempts: { exists: false } },
            { attempts: { less_than: 4 } },
          ],
        },
      ],
    })
  })

  test('uses the default limit of three attempts when retryAttempts is unset', async () => {
    const payload = stubPayload()
    const svc = new MailingService(payload, {} as any)

    await svc.retryFailedEmails({ onlyWithAttemptsLeft: true })

    expect(emailSelection(payload.find).where.and[2]).toEqual({
      or: [
        { attempts: { exists: false } },
        { attempts: { less_than: 3 } },
      ],
    })
  })

  test('a failed email below the limit that fails again goes back to pending with a retry job', async () => {
    const payload = stubPayload()
    payload.find.mockImplementation((args: any) =>
      Promise.resolve({ docs: args.collection === 'payload-jobs' || isOtherLookup(args) ? [] : [{ id: '1' }] }),
    )
    // Failed after 3 attempts under an older limit; the limit is now 5.
    payload.findByID.mockResolvedValue(email(3))
    const svc = new MailingService(payload, { retryAttempts: 5 } as any)

    await svc.retryFailedEmails({ onlyWithAttemptsLeft: true })

    const finalCall = payload.update.mock.calls[payload.update.mock.calls.length - 1][0]
    expect(finalCall.data.status).toBe('pending')
    expect(payload.jobs.queue).toHaveBeenCalledTimes(1)
  })

  test('the attempt that reaches the limit marks the email failed without a retry job', async () => {
    const payload = stubPayload()
    payload.find.mockImplementation(selectionReturns([{ id: '1' }]))
    payload.findByID.mockResolvedValue(email(4))
    const svc = new MailingService(payload, { retryAttempts: 5 } as any)

    await svc.retryFailedEmails({ onlyWithAttemptsLeft: true })

    const finalCall = payload.update.mock.calls[payload.update.mock.calls.length - 1][0]
    expect(finalCall.data.status).toBe('failed')
    expect(payload.jobs.queue).not.toHaveBeenCalled()
  })
})
