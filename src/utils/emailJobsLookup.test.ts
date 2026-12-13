import type { Payload, Where } from 'payload'

import { describe, expect, it, vi } from 'vitest'

import { loadEmailJobIds } from './emailJobsLookup.js'

interface Job {
  id: number
  input: { emailId: string }
}

/** Whether a `where` asks for the jobs of given emails, and for which ones. */
const filteredEmailIds = (where: Where): string[] | undefined => {
  const clause = (where.and ?? []).find((part) => 'input.emailId' in part)
  return clause ? ((clause['input.emailId'] as { in: string[] }).in) : undefined
}

/**
 * A Payload whose `payload-jobs` holds `jobs`, newest first. `filter` says
 * what the database does with a filter on `input.emailId`: apply it, match
 * nothing (as an adapter that cannot look inside a JSON field does), or throw.
 */
const payloadWithJobs = (jobs: Job[], filter: 'applies' | 'matches-nothing' | 'throws' = 'applies') => {
  const find = vi.fn(({ limit, where }: { limit: number; where: Where }) => {
    const emailIds = filteredEmailIds(where)
    let docs = jobs
    if (emailIds) {
      if (filter === 'throws') {
        return Promise.reject(new Error('The following path cannot be queried: input.emailId'))
      }
      docs = filter === 'applies' ? jobs.filter((job) => emailIds.includes(job.input.emailId)) : []
    }
    return Promise.resolve({ docs: docs.slice(0, limit) })
  })
  return { find, payload: { find } as unknown as Payload }
}

const job = (id: number, emailId: string): Job => ({ id, input: { emailId } })

describe('loadEmailJobIds', () => {
  it('gives each email its own jobs, newest first, and none to an email without jobs', async () => {
    const { payload } = payloadWithJobs([job(4, '2'), job(3, '1'), job(2, '1')])
    const request = {}

    const [first, second, third] = await Promise.all([
      loadEmailJobIds(payload, request, 1),
      loadEmailJobIds(payload, request, '2'),
      loadEmailJobIds(payload, request, 3),
    ])

    expect(first).toEqual([3, 2])
    expect(second).toEqual([4])
    expect(third).toEqual([])
  })

  it('asks once for all emails that are looked up with the same key at the same time', async () => {
    const { find, payload } = payloadWithJobs([job(2, '2'), job(1, '1')])
    const request = {}

    await Promise.all(['1', '2', '3', '4'].map((emailId) => loadEmailJobIds(payload, request, emailId)))

    expect(find).toHaveBeenCalledTimes(1)
    expect(filteredEmailIds(find.mock.calls[0][0].where)).toEqual(['1', '2', '3', '4'])
    expect(find.mock.calls[0][0]).toMatchObject({ collection: 'payload-jobs', depth: 0, pagination: false })
  })

  it('starts a new lookup for a later read, so it sees jobs queued in between', async () => {
    const jobs = [job(1, '1')]
    const { find, payload } = payloadWithJobs(jobs)
    const request = {}

    expect(await loadEmailJobIds(payload, request, '1')).toEqual([1])
    jobs.unshift(job(2, '1'))
    expect(await loadEmailJobIds(payload, request, '1')).toEqual([2, 1])
    expect(find).toHaveBeenCalledTimes(2)
  })

  it('keeps lookups with different keys apart', async () => {
    const { find, payload } = payloadWithJobs([job(1, '1')])

    await Promise.all([loadEmailJobIds(payload, {}, '1'), loadEmailJobIds(payload, {}, '1')])

    expect(find).toHaveBeenCalledTimes(2)
  })

  it('compares the newest jobs in code on a database whose filter on the job input matches nothing', async () => {
    const { find, payload } = payloadWithJobs([job(2, '2'), job(1, '1')], 'matches-nothing')

    expect(await loadEmailJobIds(payload, {}, '1')).toEqual([1])

    expect(find).toHaveBeenCalledTimes(2)
    expect(filteredEmailIds(find.mock.calls[1][0].where)).toBeUndefined()
    expect(find.mock.calls[1][0].where).toEqual({ taskSlug: { equals: 'process-email' } })
  })

  it('compares the newest jobs in code on a database that refuses the filter', async () => {
    const { payload } = payloadWithJobs([job(2, '2'), job(1, '1')], 'throws')

    expect(await loadEmailJobIds(payload, {}, '2')).toEqual([2])
  })

  it('trusts an empty answer once the filter has found a job on that Payload instance', async () => {
    const { find, payload } = payloadWithJobs([job(1, '1')])

    await loadEmailJobIds(payload, {}, '1')
    find.mockClear()
    expect(await loadEmailJobIds(payload, {}, '9')).toEqual([])

    expect(find).toHaveBeenCalledTimes(1)
  })

  it('rejects for every waiting email when the jobs cannot be read at all', async () => {
    const payload = { find: vi.fn().mockRejectedValue(new Error('connection lost')) } as unknown as Payload
    const request = {}

    const results = await Promise.allSettled([
      loadEmailJobIds(payload, request, '1'),
      loadEmailJobIds(payload, request, '2'),
    ])

    expect(results.map((result) => result.status)).toEqual(['rejected', 'rejected'])
  })
})
