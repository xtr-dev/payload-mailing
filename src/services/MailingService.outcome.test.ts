import { afterEach, describe, expect, test, vi } from 'vitest'

import { collectionsOfUnsupportedAdapter } from '../../tests/unsupportedAdapter.js'
import { MailingService } from './MailingService.js'

// The database tests (tests/deliveryBookkeeping.test.ts) cover a host hook
// that throws on Payload's own adapters. These tests cover what cannot be
// arranged there: a database adapter without the atomic statement, and a
// database that refuses every write after the delivery.
const email = {
  id: '1',
  attempts: 0,
  from: 'sender@example.com',
  html: '<p>hi</p>',
  subject: 'Hello',
  to: 'user@example.com',
}

/**
 * A stub Payload on an adapter `claimUpdate` has no atomic statement for (see
 * collectionsOfUnsupportedAdapter). The first `update` is the claim and
 * succeeds; every later `update` fails like a write whose hook threw.
 */
const stubPayload = () => {
  const update = vi
    .fn()
    .mockResolvedValueOnce({ docs: [{ id: '1' }] })
    .mockRejectedValue(new Error('host hook failed'))
  return {
    collections: collectionsOfUnsupportedAdapter,
    db: { findOne: vi.fn(), updateOne: vi.fn().mockResolvedValue({ id: '1' }) },
    email: { sendEmail: vi.fn().mockResolvedValue(undefined) },
    find: vi.fn().mockResolvedValue({ docs: [] }),
    findByID: vi.fn().mockResolvedValue(email),
    jobs: { queue: vi.fn().mockResolvedValue({ id: 'job' }) },
    update,
  } as any
}

afterEach(() => {
  vi.useRealTimers()
})

describe('recording `sent` after the adapter accepted the message', () => {
  test('a failed update is not a failed send: `sent` is written without hooks and nothing is retried', async () => {
    const payload = stubPayload()
    const svc = new MailingService(payload, { retryAttempts: 3 } as any)

    await svc.processEmailItem('1', 'pending')

    expect(payload.email.sendEmail).toHaveBeenCalledTimes(1)
    // The claim and the one attempt to write `sent` with hooks. No write of an
    // attempt count, and none that puts the email back to `pending`.
    expect(payload.update).toHaveBeenCalledTimes(2)
    expect(payload.update.mock.calls[1][0].data).toMatchObject({ error: null, status: 'sent' })
    expect(payload.db.updateOne).toHaveBeenCalledTimes(1)
    expect(payload.db.updateOne.mock.calls[0][0]).toMatchObject({
      id: '1',
      collection: 'emails',
      data: { error: null, status: 'sent' },
    })
    expect(payload.db.updateOne.mock.calls[0][0].data.sentAt).toBeInstanceOf(Date)
    expect(payload.jobs.queue).not.toHaveBeenCalled()
  })

  test('when the database refuses the direct write too, it is tried again and then reported, still without a retry', async () => {
    vi.useFakeTimers()
    const payload = stubPayload()
    payload.db.updateOne.mockRejectedValue(new Error('connection lost'))
    const svc = new MailingService(payload, { retryAttempts: 3 } as any)

    const run = svc.processEmailItem('1', 'pending')
    const outcome = expect(run).rejects.toThrow("Email 1 could not be recorded as 'sent': connection lost")
    await vi.runAllTimersAsync()
    await outcome

    expect(payload.email.sendEmail).toHaveBeenCalledTimes(1)
    expect(payload.db.updateOne).toHaveBeenCalledTimes(3)
    expect(payload.update).toHaveBeenCalledTimes(2)
    expect(payload.jobs.queue).not.toHaveBeenCalled()
  })

  test('a direct write that succeeds on a later try is enough', async () => {
    vi.useFakeTimers()
    const payload = stubPayload()
    payload.db.updateOne.mockRejectedValueOnce(new Error('connection lost'))
    const svc = new MailingService(payload, {} as any)

    const run = svc.processEmailItem('1', 'pending')
    await vi.runAllTimersAsync()
    await run

    expect(payload.db.updateOne).toHaveBeenCalledTimes(2)
  })
})

describe('recording a failed attempt', () => {
  test('a hook that throws on the write does not lose the outcome or the attempt count', async () => {
    const payload = stubPayload()
    payload.email.sendEmail.mockRejectedValue(new Error('smtp down'))
    const svc = new MailingService(payload, { retryAttempts: 1 } as any)

    await svc.processEmailItem('1', 'pending')

    // The claim, then one write with hooks that holds the count and the status.
    expect(payload.update).toHaveBeenCalledTimes(2)
    expect(payload.update.mock.calls[1][0].data).toMatchObject({ attempts: 1, error: 'smtp down', status: 'failed' })
    expect(payload.db.updateOne.mock.calls[0][0].data).toMatchObject({
      attempts: 1,
      error: 'smtp down',
      status: 'failed',
    })
  })

  test('when the email cannot be read through the Local API, the count comes from the database adapter', async () => {
    const payload = stubPayload()
    payload.update.mockReset().mockResolvedValue({ docs: [{ id: '1' }] })
    payload.findByID.mockRejectedValue(new Error('host afterRead hook failed'))
    payload.db.findOne.mockResolvedValue({ id: '1', attempts: 1 })
    const svc = new MailingService(payload, { retryAttempts: 3 } as any)

    await svc.processEmailItem('1', 'pending')

    expect(payload.update.mock.calls[1][0].data).toMatchObject({
      attempts: 2,
      error: 'host afterRead hook failed',
      status: 'pending',
    })
  })

  test('an email that was deleted after the claim rejects with the read error and records nothing', async () => {
    const payload = stubPayload()
    payload.findByID.mockRejectedValue(new Error('Not Found'))
    payload.db.findOne.mockResolvedValue(null)
    const svc = new MailingService(payload, { retryAttempts: 3 } as any)

    await expect(svc.processEmailItem('1', 'pending')).rejects.toThrow('Not Found')

    expect(payload.update).toHaveBeenCalledTimes(1)
    expect(payload.db.updateOne).not.toHaveBeenCalled()
    expect(payload.jobs.queue).not.toHaveBeenCalled()
  })
})
