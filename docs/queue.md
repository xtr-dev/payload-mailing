# Running the queue

An email is `pending` until it is sent, `processing` during a send, `sent`
once the email adapter accepted the message, and `failed` when every allowed
attempt failed. Its `error` field holds the last error.

Creating an email queues one `process-email` job on the queue named by the
plugin option `queue` (default `'default'`), delayed until `scheduledAt` when
that is set. When a send fails, the email goes back to `pending` and a new
job is queued for `retryDelay` later (default 5 minutes). After
`retryAttempts` attempts (default 3) the email is `failed` and is left alone.

A job runner covers sending and retries, but not a crash. If the process dies
in the middle of a send, the email stays `processing` and no job picks it up
again.

`retryFailedEmails`, a function the package exports, releases an
email that has been `processing` for longer than `processingTimeout`
(default 15 minutes). It counts the interrupted send as a failed attempt and
queues a retry job. `retryDelay`, `retryAttempts` and `processingTimeout`
are [plugin options](https://github.com/xtr-dev/payload-mailing/blob/main/docs/reference.md#plugin-options).

An email can also be `pending` without a job, for example when queueing the
job failed on a database without transactions. `retryFailedEmails` queues a
new job for a `pending` email that is due, has no job that can still run, and
was last written more than a minute ago. Overlapping calls queue one job.

## Recommended production setup

Run a job runner for the plugin's queue, and call `retryFailedEmails` from a
scheduled route. These are two separate tasks. The job runner sends the
emails. The route only recovers emails that a crash or a failed queue write
left behind, and sends nothing itself.

### Start the job runner when the server starts

`jobs.autoRun` alone is not enough in a Next.js app. Payload starts the
`autoRun` crons only when it is loaded with `cron: true`. The admin panel and
Payload's REST API load it that way. A plain `getPayload({ config })` in your
own routes and pages does not. After a restart, no email is sent until
someone opens `/admin` or calls the API.

Load Payload with `cron: true` when the server starts, from
`instrumentation.ts` in the project root (in `src/` if your app uses it):

```typescript
// instrumentation.ts
export async function register() {
  // Payload needs Node.js. Skip the Edge runtime, where register() also runs.
  if (process.env.NEXT_RUNTIME !== 'nodejs') return

  const { getPayload } = await import('payload')
  const { default: config } = await import('@payload-config')

  // Starts the autoRun crons once per server process. Later getPayload calls reuse the instance.
  await getPayload({ config, cron: true })
}
```

### Recover stuck emails from a scheduled route

On a server that stays running, the job runner is the `autoRun` entry of the
quick start. Its `limit` sets how many jobs, and so emails, one tick runs.
For example, `jobs: { autoRun: [{ cron: '* * * * *', queue: 'default', limit: 100 }] }`
raises the 10 per minute of the quick start to 100.

The route:

```typescript
// src/app/cron/mailing/route.ts
import config from '@payload-config'
import { retryFailedEmails } from '@xtr-dev/payload-mailing'
import { getPayload } from 'payload'

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return new Response('Unauthorized', { status: 401 })
  }
  const payload = await getPayload({ config })
  // Releases emails that a crash left in `processing`, and queues a job for
  // pending emails that have none. Keep the option: without it, every call
  // also resends emails that failed for good.
  await retryFailedEmails(payload, { onlyWithAttemptsLeft: true })
  return Response.json({ ok: true })
}
```

Set `CRON_SECRET` to a long random value and call the route on a schedule,
for example every 15 minutes with
`curl -H "Authorization: Bearer $CRON_SECRET" https://example.com/cron/mailing`.
The interval only decides how long a stuck email waits after
`processingTimeout`, or a `pending` email without a job waits for a new one,
and calls may overlap. The route calls the Local API,
which skips access control, so the check in the handler is its only protection.

**Serverless hosts** have no process that stays running, so leave `autoRun`
out and let the same route run the jobs. Add
`await payload.jobs.run({ queue: 'default', limit: 100 })` after the
`retryFailedEmails` call and schedule the route every minute.
[Vercel Cron](https://vercel.com/docs/cron-jobs/manage-cron-jobs#securing-cron-jobs)
sends the `Authorization: Bearer` header by itself when the project has a
`CRON_SECRET` environment variable.

## Which function to call

| Call | What it does | When |
| --- | --- | --- |
| `retryFailedEmails(payload, { onlyWithAttemptsLeft: true })` | Releases emails stuck in `processing`, and queues a job for due `pending` emails that have none. Also retries `failed` emails that have attempts left, which happens only after you raise `retryAttempts`. Sends no `pending` emails itself. | On a schedule, next to a job runner, as in [Recommended production setup](#recommended-production-setup). |
| `processAllEmails(payload)` | Does what the first row does, and sends up to 50 due `pending` emails itself. An email is due when its `scheduledAt` and its retry delay have passed. | On a schedule when you have no job runner at all. The queued jobs are then never run and stay in `payload-jobs`. |
| `retryFailedEmails(payload)` | Gives up to 20 `failed` emails one more attempt, including those that used all their attempts. | By hand, after you fixed the cause, such as an outage at the mail provider. Never on a schedule: it would resend a permanently failing email on every call. |

## Delivery guarantees

Before each send attempt, the job or function call claims the email by
changing `pending` to `processing` in one conditional database statement.
When several jobs and calls of `retryFailedEmails` or `processAllEmails`
reach the same email at the same moment, one of them sends it and the others
skip it.

An email is still sent twice when the message was delivered and the email was
not recorded as `sent`:

- **The process stops after the adapter accepted the message**, through a
  crash, a deploy or a serverless timeout. The email stays `processing`,
  `retryFailedEmails` releases it, and the retry sends it again. A send that
  takes longer than `processingTimeout` is released the same way, so keep
  that option above your slowest send.
- **The database refuses the write of `sent`**, also after two more tries.
  The email stays `processing` and is released and sent again, as in the
  first case. A hook that you added to the emails collection does not cause
  this when it throws: the plugin logs the error and records `sent` without
  running hooks. A failed write of `sent` never counts as a failed attempt.
- **Someone sets a `sent` email back to `pending`**, which needs
  `emails.update` access.
- **The database adapter is not Payload's Postgres, SQLite or MongoDB
  adapter.** The claim is then a read followed by a write, and two jobs or
  calls that start together can both send.

An email is not sent at all when every attempt failed. It is then `failed`
with the last error. With `retryAttempts: 1` nothing is retried: no email is
sent twice by a retry, and an email whose send was interrupted by a crash
ends as `failed`.

## Throughput and priority

One `autoRun` entry runs at most `limit` jobs per tick, 10 by default, and
one job sends one email. Raise `limit`, as the production example does, or
run the cron more often. The plugin has no rate limit of its own.

`data.priority` (default `5`, `1` is the most urgent) has no effect with a
job runner, which runs jobs in the order they were queued. Only
`processAllEmails` uses it: lowest number first, oldest first among equals.
