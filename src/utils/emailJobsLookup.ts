import type { Payload, Where } from 'payload'

type JobID = number | string

/**
 * Most jobs one lookup reads. A lookup covers every email of one page of
 * results, and an email has one job at a time unless the host keeps finished
 * jobs (`deleteJobOnComplete: false`), so only a page of emails with a long
 * job history each reaches this. The newest jobs are the ones kept.
 */
const MAX_JOBS_PER_LOOKUP = 500

/**
 * How many of the newest `process-email` jobs are compared in code when the
 * database could not be asked for the jobs of given emails (see `findJobs`).
 */
const MAX_JOBS_SCANNED = 100

const PROCESS_EMAIL_JOBS: Where = { taskSlug: { equals: 'process-email' } }

/**
 * Payload instances on which a filter on `input.emailId` has returned a job,
 * which proves that their database adapter can apply it.
 */
const canFilterOnInput = new WeakSet<Payload>()

/** The id of the email a `process-email` job belongs to, as queued by `ensureEmailJob`. */
const emailIdOf = (job: unknown): string | undefined => {
  const emailId = (job as { input?: { emailId?: unknown } } | null)?.input?.emailId
  return emailId === undefined || emailId === null ? undefined : String(emailId)
}

/**
 * Reads the `process-email` jobs of the given emails, newest first, in one
 * query, or in two on a database that cannot filter on the job's input.
 *
 * A job names its email in `input.emailId`. `input` is a JSON field, and not
 * every Payload version can filter on a path inside one on every adapter: the
 * filter has been seen to match nothing on SQLite. An empty answer is
 * therefore only trusted once the filter has found a job on this instance.
 * Until then, and when the filter throws, the newest `MAX_JOBS_SCANNED` jobs
 * are read without it and compared in code, which finds the jobs of recent
 * emails on any adapter.
 *
 * The queries run outside any transaction of the calling request. A failed
 * statement inside a Postgres transaction makes the transaction unusable, and
 * a field that only reports must not be able to undo the caller's writes. The
 * price is that a job queued in a transaction that is still open is not seen.
 */
const findJobs = async (payload: Payload, emailIds: string[]): Promise<Map<string, JobID[]>> => {
  const find = async (where: Where, limit: number): Promise<unknown[]> => {
    const { docs } = await payload.find({
      collection: 'payload-jobs',
      depth: 0,
      limit,
      pagination: false,
      select: { input: true },
      sort: '-createdAt',
      where,
    })
    return docs
  }

  let jobs: unknown[] = []
  let filtered = false
  try {
    jobs = await find({ and: [PROCESS_EMAIL_JOBS, { 'input.emailId': { in: emailIds } }] }, MAX_JOBS_PER_LOOKUP)
    filtered = true
  } catch {
    // This adapter refuses the filter; the scan below does without it.
  }

  if (jobs.length > 0) {
    canFilterOnInput.add(payload)
  } else if (!filtered || !canFilterOnInput.has(payload)) {
    jobs = await find(PROCESS_EMAIL_JOBS, MAX_JOBS_SCANNED)
  }

  const wanted = new Set(emailIds)
  const byEmail = new Map<string, JobID[]>()
  for (const job of jobs) {
    const emailId = emailIdOf(job)
    if (emailId !== undefined && wanted.has(emailId)) {
      byEmail.set(emailId, [...(byEmail.get(emailId) ?? []), (job as { id: JobID }).id])
    }
  }
  return byEmail
}

interface Batch {
  emailIds: Set<string>
  jobs: Promise<Map<string, JobID[]>>
}

/** The lookup that is still collecting email ids, per `batchKey`. */
const openBatches = new WeakMap<object, Batch>()

/**
 * Resolves with the ids of the `process-email` jobs of one email, newest
 * first, and with an empty list when it has none.
 *
 * Calls made with the same `batchKey` in the same turn of the event loop
 * share one lookup. Payload runs the field hooks of all documents of a `find`
 * result side by side, so with the request as key a page of emails costs one
 * query on `payload-jobs` instead of one per row. Rejects when the lookup
 * fails; the caller decides what a reader sees then.
 */
export const loadEmailJobIds = async (
  payload: Payload,
  batchKey: object,
  emailId: JobID,
): Promise<JobID[]> => {
  const key = String(emailId)
  let batch = openBatches.get(batchKey)
  if (!batch) {
    const emailIds = new Set<string>()
    batch = {
      emailIds,
      // The query starts once every hook that is already on its way has added
      // its email. `setImmediate` runs after all pending promise callbacks,
      // which is where those hooks are.
      jobs: new Promise((resolve, reject) => {
        setImmediate(() => {
          openBatches.delete(batchKey)
          findJobs(payload, [...emailIds]).then(resolve, reject)
        })
      }),
    }
    openBatches.set(batchKey, batch)
  }
  batch.emailIds.add(key)
  return (await batch.jobs).get(key) ?? []
}
