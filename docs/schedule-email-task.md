# `ScheduleEmailTask`

`ScheduleEmailTask` is a Payload task with the slug `schedule-email`. Its
handler calls `sendEmail` with the task input. Use it when sending an email
has to be a step in a Payload workflow or in an
[`@xtr-dev/payload-automation`](https://github.com/xtr-dev/payload-automation)
workflow, a plugin that runs workflows on collection events. Everywhere else,
call `sendEmail` directly.

The plugin does not register the task. Add it to your config, or to the
`steps` of payload-automation as in
[In a payload-automation workflow](#in-a-payload-automation-workflow):

```typescript
// payload.config.ts
import { ScheduleEmailTask } from '@xtr-dev/payload-mailing/tasks'

export default buildConfig({
  jobs: { tasks: [ScheduleEmailTask] },
  // ...
})
```

```typescript
// elsewhere, at runtime
await payload.jobs.queue({
  task: 'schedule-email',
  input: { to: 'ada@example.com', templateSlug: 'welcome', templateVariables: { firstName: 'Ada' } },
})
```

## In a payload-automation workflow

With [`@xtr-dev/payload-automation`](https://github.com/xtr-dev/payload-automation),
pass the task in the `steps` option of `workflowsPlugin` instead of
`jobs.tasks`. That option is the list of step types a workflow may use, and
the automation plugin registers each of them in `jobs.tasks` itself. See
[Custom step types](https://github.com/xtr-dev/payload-automation/blob/main/docs/steps.md#custom-step-types).

```typescript
// payload.config.ts
import { workflowsPlugin } from '@xtr-dev/payload-automation/server'
import { ScheduleEmailTask } from '@xtr-dev/payload-mailing/tasks'

export default buildConfig({
  plugins: [
    // ...mailingPlugin({ ... })
    workflowsPlugin({ steps: [ScheduleEmailTask] }),
  ],
  // ...
})
```

The step succeeds even when no email was created, because the task reports
an error in its output and does not fail (see
[Output and errors](#output-and-errors)). A step that should run only after
an email was queued needs two things:

- `dependencies` with the slug of the email step. Without it, the two steps
  start together, and the email step has no output yet when the condition
  is evaluated.
- A `condition` that the output has an `emailId`. Only an email that was
  created has one.

In this workflow, `log-welcome` runs only when `welcome-email` created an
email. It needs `CreateDocumentStepTask` in the `steps` option and an example
`email-log` collection with a text field `emailId`:

```typescript
steps: [
  {
    name: 'Welcome email',
    slug: 'welcome-email',
    type: 'schedule-email',
    input: { to: '{{trigger.doc.email}}', templateSlug: 'welcome' },
  },
  {
    name: 'Log the welcome email',
    slug: 'log-welcome',
    type: 'create-document',
    dependencies: ['welcome-email'], // wait for the email step's output
    condition: '$exists(steps.`welcome-email`.output.emailId)',
    input: {
      collectionSlug: 'email-log',
      data: { emailId: '{{steps.`welcome-email`.output.emailId}}' },
    },
  },
],
```

The condition is false, and `log-welcome` is recorded as `skipped`, in each of
these cases:

| Email step | Its output | `log-welcome` |
| --- | --- | --- |
| Queued an email | `emailId`, `status` | Runs |
| The template does not exist, or `sendEmail` rejected the input otherwise | `errorMessage`, no `emailId` | Skipped |
| Skipped by its own condition | `reason`, `skipped` | Skipped |
| Failed, under `errorHandling: 'continue'` | none | Skipped |

A condition that only tests for the absence of `errorMessage` is true in the
last two rows. Without `dependencies`, it is also true before the email step
has run. A step that depends on `log-welcome` and has no condition of its own
runs after `log-welcome` was skipped by its condition, so give it the same
condition. See
[Order and failure](https://github.com/xtr-dev/payload-automation/blob/main/docs/steps.md#order-and-failure).

With `processImmediately`, a delivery that failed still has an `emailId` and
an `errorMessage`, and the condition above is true, because the email exists.
Its `status` is `pending` while a retry is queued and `failed` when none is
left. To run a step only after a delivery that succeeded, add
`` and steps.`welcome-email`.output.status = 'sent' `` to the condition.

## Input

| Field | Description |
| --- | --- |
| `to` | Required. One address or an array. |
| `templateSlug`, `templateVariables` | Send from a stored template. |
| `subject`, `html`, `text` | Send your own content. Used when `templateSlug` is empty. |
| `cc`, `bcc`, `from`, `fromName`, `replyTo` | As in `sendEmail`'s `data`. |
| `scheduledAt` | ISO date string. Earliest send time. |
| `priority` | `'critical'` (stored as `1`), `'high'` (`3`), `'normal'` (`5`, the default) or `'low'` (`7`). See [priority](https://github.com/xtr-dev/payload-mailing/blob/main/docs/queue.md#throughput-and-priority) for what the number does. |
| `processImmediately` | Send within the task instead of queueing a `process-email` job. |

## Output and errors

On success the output has `emailId` and `status`.

The task never fails. When `sendEmail` rejects the input, for example because
the template slug does not exist, the job still completes and shows as
succeeded in the jobs list. Its output then has `errorMessage` and no
`emailId`. A following step has to check for the `emailId`, or the failure
goes unnoticed: see [In a payload-automation workflow](#in-a-payload-automation-workflow).

When `processImmediately` is set and the delivery fails, the output has
`emailId`, `status` (`pending` while a retry is queued) and `errorMessage`.
