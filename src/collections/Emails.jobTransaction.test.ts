import { describe, expect, test, vi } from 'vitest'

import Emails from './Emails.js'

const afterChange = Emails.hooks!.afterChange![0] as (args: any) => Promise<unknown>

const silentLogger = { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }

/**
 * A request as the hook receives it. `db.sessions` is the adapter's registry of
 * open transactions: with `openTransaction`, the request's id is in it.
 */
const makeReq = (options: { openTransaction: boolean; queue: ReturnType<typeof vi.fn> }) => {
  const payload = {
    db: { sessions: options.openTransaction ? { 'tx-1': {} } : {} },
    find: vi.fn().mockResolvedValue({ docs: [] }),
    jobs: { queue: options.queue },
    logger: { child: () => silentLogger },
  }
  return { context: {}, payload, transactionID: options.openTransaction ? 'tx-1' : undefined }
}

const pendingEmail = { id: 7, attempts: 0, status: 'pending' }

describe('the job the emails hook queues', () => {
  test('is looked up and queued with the request, so it joins the request transaction', async () => {
    const queue = vi.fn().mockResolvedValue({ id: 'job-1' })
    const req = makeReq({ openTransaction: true, queue })

    await afterChange({ doc: pendingEmail, operation: 'create', req })

    expect(req.payload.find).toHaveBeenCalledWith(expect.objectContaining({ collection: 'payload-jobs', req }))
    expect(queue).toHaveBeenCalledWith(expect.objectContaining({ input: { attempts: 0, emailId: '7' }, req }))
    expect(req.context).toMatchObject({ emailJobIds: ['job-1'] })
  })

  test('a queueing failure outside a transaction is logged and the email write goes on', async () => {
    const queue = vi.fn().mockRejectedValue(new Error('jobs table missing'))
    const req = makeReq({ openTransaction: false, queue })

    await expect(afterChange({ doc: pendingEmail, operation: 'create', req })).resolves.toBeUndefined()
    expect(silentLogger.error).toHaveBeenCalled()
  })

  test('a queueing failure inside a transaction fails the email write, which is lost with the transaction anyway', async () => {
    const queue = vi.fn().mockRejectedValue(new Error('jobs table missing'))
    const req = makeReq({ openTransaction: true, queue })

    await expect(afterChange({ doc: pendingEmail, operation: 'create', req })).rejects.toThrow('jobs table missing')
  })
})
