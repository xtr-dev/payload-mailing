# @xtr-dev/payload-mailing

[![npm version](https://img.shields.io/npm/v/@xtr-dev/payload-mailing.svg)](https://www.npmjs.com/package/@xtr-dev/payload-mailing)

A Payload CMS 3 plugin for transactional email. Editors write email templates
in the admin panel, your code sends them with one function call, and every
email is stored in a collection with its status, so you can see what was sent,
what failed and why.

It sits on top of the [email adapter](https://payloadcms.com/docs/email/overview)
you already configured for Payload and adds:

- an `email-templates` collection with a rich-text editor, variables and a live preview;
- an `emails` collection that records every email with its status and last error;
- background sending through Payload's job queue, with retries after a failed send;
- scheduled sends (`scheduledAt`) and optional shared layouts around the template body.

It is meant for mail your application sends to one recipient at a time, such
as welcome mails, password resets and order confirmations. It is not a
newsletter tool: it has no subscriber lists, unsubscribe handling, rate
limiting, or bounce and open tracking.

```typescript
import { sendEmail } from '@xtr-dev/payload-mailing'

await sendEmail(payload, {
  template: { slug: 'welcome', variables: { firstName: 'Ada' } },
  data: { to: 'ada@example.com' }, // fields of the stored email: to, cc, scheduledAt, ...
})
```

> **v0.x** — minor versions may contain breaking changes until 1.0.

## Contents

[Requirements](#requirements) · [Quick start](#quick-start) ·
[Sending email](#sending-email) · [Templates](#templates) ·
[Running the queue](#running-the-queue) ·
[Access and security](#access-and-security) · [Recipes](#recipes) ·
[Limits](#limits) · [Reference](#reference) ·
[Troubleshooting](#troubleshooting) · [Upgrade notes](#upgrade-notes)

More detail, in the repository:
[templates](https://github.com/xtr-dev/payload-mailing/blob/main/docs/templates.md),
[recipes](https://github.com/xtr-dev/payload-mailing/blob/main/docs/recipes.md),
[options and exports](https://github.com/xtr-dev/payload-mailing/blob/main/docs/reference.md),
[collection fields](https://github.com/xtr-dev/payload-mailing/blob/main/docs/collections.md),
[`ScheduleEmailTask`](https://github.com/xtr-dev/payload-mailing/blob/main/docs/schedule-email-task.md).

## Requirements

PayloadCMS ^3.37.0 · Node.js ^18.20.2 || >=20.9.0

- **Peer dependencies:** `payload` and `@payloadcms/richtext-lexical`, both
  `^3.37.0`. The template content field always uses the Lexical editor, also
  in an app whose own editor is a different one. `@payloadcms/ui` and `react`
  are optional peers that only the admin preview needs.
- **Email adapter:** any Payload email adapter, for example
  `@payloadcms/email-nodemailer`.
- **Database:** any Payload database adapter. The plugin uses Payload's Local
  API, except for the claim that keeps two runs from sending the same email,
  which is a single statement on Payload's Postgres, SQLite and MongoDB
  adapters (see [An email can be sent twice](#an-email-can-be-sent-twice) for
  other adapters). The tests of that claim run on SQLite, Postgres 16 and a
  MongoDB 7 replica set, the rest of the suite on SQLite. Postgres and SQLite
  need a migration (quick start step 4).
- `liquidjs` and `mustache`, the template engines, are optional dependencies
  of the plugin and are installed with it by default.

## Quick start

These steps end with a sent email that you can see in the admin panel. The
commands use pnpm. With npm, use `npm install` and `npx payload`.

**1. Install** the plugin and an email adapter:

```bash
pnpm add @xtr-dev/payload-mailing @payloadcms/email-nodemailer
```

**2. Configure** the email adapter, a job runner and the plugin in your
Payload config. A job runner is whatever executes Payload's queued jobs. Here
it is `autoRun`, a cron inside the server process. For a first trial without
an SMTP server, leave `email` out: Payload then logs one line per email and
delivers nothing, and the plugin still records the email as `sent`.

```typescript
import { nodemailerAdapter } from '@payloadcms/email-nodemailer'
import { mailingPlugin } from '@xtr-dev/payload-mailing'
import { buildConfig, type Access } from 'payload'

// Replace this with your own staff check. Boolean(user) lets every logged-in
// user in, which is only right when all your accounts are staff.
const isStaff: Access = ({ req: { user } }) => Boolean(user)

export default buildConfig({
  // ...your db, editor, secret and collections
  email: nodemailerAdapter({
    defaultFromAddress: 'noreply@example.com',
    defaultFromName: 'Example',
    transportOptions: {
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 587,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    },
  }),
  jobs: {
    // Sends queued emails once a minute. Needs a server that stays running.
    autoRun: [{ cron: '* * * * *', queue: 'default' }],
  },
  plugins: [
    mailingPlugin({
      defaultFrom: 'noreply@example.com',
      strictTemplates: true,
      collections: {
        emails: { access: { read: isStaff } },
        templates: { access: { read: isStaff, create: isStaff, update: isStaff, delete: isStaff } },
      },
    }),
  ],
})
```

Four things in this config are easy to get wrong:

- Both collections deny every operation until you grant it. Without the
  `access` entries nobody sees them in the admin panel. Sent emails contain
  sign-in links and other secrets, so grant access to staff only. See
  [Access and security](#access-and-security).
- `defaultFrom` is the sender of every email that does not set its own `from`.
  The plugin does not fall back to the adapter's `defaultFromAddress`. An
  email without a sender fails with `Email from field is required`.
- Without `autoRun` or another job runner an email stays `pending`. A
  serverless host needs the [serverless setup](#recommended-production-setup).
- `strictTemplates: true` rejects a send whose template has a syntax error.
  The default, `false`, sends such an email with the broken tags visible.

**3. Regenerate the import map and types.** The template preview is an admin
component and needs an import map entry. The types command adds the two
collections to your `payload-types.ts`. Payload's dev server regenerates the
import map when it starts, so this matters before a production build.

```bash
pnpm payload generate:importmap
pnpm payload generate:types
```

**4. Migrate**, if you use Postgres or SQLite with migrations. The plugin adds
the `emails` and `email-templates` collections, and enables Payload's
`payload-jobs` collection if your app did not use jobs yet. In development
with schema push, and on MongoDB, skip this step.

```bash
pnpm payload migrate:create mailing && pnpm payload migrate
```

**5. Create a template.** Start the app, log in to the admin panel and open
**Mailing → Email Templates → Create New**:

- **Name:** `Welcome`
- **Slug:** `welcome`
- **Subject:** `Welcome, {{ firstName }}`
- **Content:** `Hello {{ firstName }}, your account is ready.`

Put `{"firstName": "Ada"}` in **Sample Variables** to see the rendered email
in the preview below it, then save.

**6. Send it.** `sendEmail` works in any server-side code that has the
`payload` instance, such as a collection hook. For this trial, add a route
handler at `src/app/send-test/route.ts` and call it with
`curl -X POST http://localhost:3000/send-test`:

```typescript
import config from '@payload-config'
import { sendEmail } from '@xtr-dev/payload-mailing'
import { getPayload } from 'payload'

// Demo only: anyone who can reach this URL triggers an email. Delete the file afterwards.
export async function POST() {
  const payload = await getPayload({ config })
  const email = await sendEmail(payload, {
    template: { slug: 'welcome', variables: { firstName: 'Ada' } },
    data: { to: 'ada@example.com' },
  })
  return Response.json({ id: email.id, status: email.status }) // status: 'pending'
}
```

**7. Check the result.** Open **Mailing → Emails**. The email is listed as
`Pending` and changes to `Sent` within a minute. Payload starts the `autoRun`
cron when the admin panel or the REST or GraphQL API handles its first
request after the server started, so opening the admin panel starts it here.
The recipient gets the subject `Welcome, Ada`, the HTML body
`<p>Hello Ada, your account is ready.</p>` and the same sentence as plain
text. Before you deploy, read
[Recommended production setup](#recommended-production-setup).

## Sending email

`sendEmail(payload, options)` creates a document in the `emails` collection
and queues a job that sends it. It returns as soon as the email is stored.

```typescript
await sendEmail(payload, {
  template: { slug: 'order-shipped', variables: { order } },
  data: {
    to: ['ada@example.com', 'bob@example.com'],
    cc: 'sales@example.com',
    scheduledAt: new Date(Date.now() + 3600_000), // send in an hour
  },
})

// With your own content, no template
await sendEmail(payload, { data: { to: 'ada@example.com', subject: 'Hi', html: '<h1>Hi</h1>', text: 'Hi' } })
```

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `template` | `{ slug: string; variables?: Record<string, any> }` | none | Renders the stored template with this slug. Its subject, HTML and text replace any `subject`, `html` and `text` in `data`. |
| `data` | object | none | Fields of the `emails` document to create. See the next table. |
| `processImmediately` | `boolean` | `false` | Send before returning instead of waiting for the job runner. If the delivery fails, `sendEmail` throws an `ImmediateProcessingError` and the email stays queued for a retry. See [synchronous sends](https://github.com/xtr-dev/payload-mailing/blob/main/docs/reference.md#synchronous-sends). |
| `queue` | `string` | the plugin's `queue` | Job queue for this one email and its retries. Your job runner has to run that queue too. |
| `req` | `PayloadRequest` | none | The request of the operation this send belongs to, such as the `req` a hook received. The email is then part of that request's database transaction. See [Sending from a hook](#sending-from-a-hook). |
| `collectionSlug` | `string` | the configured emails collection | Collection to create the email in. Leave it out unless you keep a second collection with the same fields and hooks. |

Fields in `data`:

| Field | Type | Description |
| --- | --- | --- |
| `to` | `string \| string[]` | Required. One address, a comma-separated string, or an array. |
| `cc`, `bcc` | `string \| string[]` | Same forms as `to`. |
| `from` | `string` | Sender address. Defaults to the plugin's `defaultFrom`. |
| `fromName` | `string` | Sender display name. Only used together with `from`. An email without `from` gets `defaultFrom` and `defaultFromName`. Line breaks become spaces and control characters are removed. |
| `replyTo` | `string` | One reply-to address. |
| `subject`, `html` | `string` | Both required when you send without a template. |
| `text` | `string` | Plain-text body. Without a template it is not derived from `html`: an email sent without `text` has no text part. |
| `scheduledAt` | `Date \| string` | Earliest send time. |
| `priority` | `number` | Default `5`, `1` is the most urgent. Has no effect with a job runner. See [Throughput and priority](#throughput-and-priority). |

Addresses must be plain, such as `ada@example.com`. The `Name <address>` form
and addresses without a dot in the domain are rejected. Custom fields you
added to the collection can be passed in `data` too, and
`sendEmail<Email>(...)` with your generated `Email` type checks them.

### Return value and errors

`sendEmail` resolves with the created email document. Its `status` is
`pending`, or `sent` after a `processImmediately` send that was not held back
for a transaction (see [Sending from a hook](#sending-from-a-hook)).

It throws a plain `Error`, and creates no email, when `to` is missing, empty
or holds an invalid address (`Invalid email addresses: ...`), when the
template slug does not exist (`Template not found: <slug>`), when a variable
the template marks as required is missing, `null` or `''`, when `subject` or
`html` is missing in a send without a template, and when the plugin is not in
the Payload config. With `strictTemplates: true` it throws a
`TemplateRenderError` when the template does not render.

A failed delivery does not make `sendEmail` throw, because the delivery
happens later in a job. The email is retried, and the outcome is on the email
document (`status`, `error`).

### Sending from a hook

A hook runs inside the database transaction of the operation that fired it.
Pass the hook's `req` to make the email part of that transaction:

```typescript
const sendReceipt: CollectionAfterChangeHook = async ({ doc, req }) => {
  await sendEmail(req.payload, {
    template: { slug: 'receipt', variables: { order: doc } },
    data: { to: doc.email },
    req,
  })
  return doc
}
```

The email and its job are stored when the operation commits and are gone when
it rolls back, so nothing is sent for an order that was never stored, and no
job runner sees the email before the commit.

Without `req`, the email is stored and queued on its own, whatever happens to
the operation around it. That is also what you get on a database without
transactions (SQLite by default, MongoDB without a replica set), where `req`
makes no difference. The plugin logs a warning once at startup on such a
database. Set `PAYLOAD_TX_SILENCE_NO_TRANSACTIONS_WARNING=true` to silence it.

With `req` and `processImmediately` inside an open transaction, the email
cannot be sent before `sendEmail` returns, because it is not stored yet.
`sendEmail` resolves with the `pending` email, and the send runs right after
the commit, before the operation returns to its caller. A failed delivery is
then logged and retried like any other. It is not thrown as an
`ImmediateProcessingError`, and it does not fail the operation.

If the job cannot be queued while the email is written in a transaction, the
write fails, because the database has given up the transaction by then.
Without a transaction, that failure is only logged and the email is stored
without a job.

## Templates

A template has a **Name**, a unique **Slug** that your code refers to, a
**Subject**, rich-text **Content**, and an optional list of declared
**Variables**. The content is converted to an HTML body and a plain-text body.

Write variables as `{{ name }}` in the subject, the content and link URLs.
The default engine is [LiquidJS](https://liquidjs.com/), so nested values
(`{{ user.name }}`), `{% if %}`, `{% for %}` and filters work too. A variable
that was not passed renders as an empty string, unless the template lists it
under **Variables** as **Required**. Then the send is rejected.

What happens to a variable's value depends on where it lands:

| Where | What happens |
| --- | --- |
| HTML body | HTML-escaped. `{{ value \| raw }}` inserts it as markup, so use that only for values your own code produced. |
| Plain-text body | Inserted as is. |
| Subject | Inserted as is, line breaks included. `@payloadcms/email-nodemailer` turns them into spaces. With another adapter, remove line breaks from user input yourself. |
| Link URL, such as `{{resetUrl}}` | HTML-escaped, but the scheme is not checked. Pass only URLs you built, or check the scheme first. Do not pass the result of `safeUrl`, which would be escaped twice. |

[docs/templates.md](https://github.com/xtr-dev/payload-mailing/blob/main/docs/templates.md)
has the rest: escaping and links in full, `perPart` values, the `formatDate`
and `formatCurrency` filters, the Mustache and custom engines, layouts, and
the preview. For images, see [Recipes](#recipes).

## Running the queue

An email is `pending` until it is sent, `processing` during a send, `sent`
once the email adapter accepted the message, and `failed` when every allowed
attempt failed. Its `error` field holds the last error.

Creating an email queues one `process-email` job on the plugin's `queue`
(default `'default'`), delayed until `scheduledAt` when that is set. The
plugin registers that task itself. When a send fails, the email goes back to
`pending` and a new job is queued for `retryDelay` later (default 5 minutes).
After `retryAttempts` attempts (default 3) the email is `failed` and is left
alone. The `attempts` field counts failed attempts.

A job runner covers sending and retries. It does not cover a crash. If the
process dies in the middle of a send, the email stays `processing` and no job
picks it up again. Only the plugin's own functions release it, once it has
been `processing` for longer than `processingTimeout` (default 15 minutes).
They count the interrupted send as a failed attempt and queue a retry.

### Recommended production setup

Run a job runner for the plugin's queue, and call the crash-recovery sweep
from a scheduled route.

```typescript
// payload.config.ts: the job runner, on a server that stays running
//   jobs: { autoRun: [{ cron: '* * * * *', queue: 'default', limit: 100 }] },

// src/app/cron/mailing/route.ts: the sweep
import config from '@payload-config'
import { retryFailedEmails } from '@xtr-dev/payload-mailing'
import { getPayload } from 'payload'

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return new Response('Unauthorized', { status: 401 })
  }
  const payload = await getPayload({ config })
  // Releases emails that a crash left in `processing`. It sends no pending emails.
  await retryFailedEmails(payload, { onlyWithAttemptsLeft: true })
  return Response.json({ ok: true })
}
```

Set `CRON_SECRET` to a long random value and call the route once an hour from
one scheduler, for example with
`curl -H "Authorization: Bearer $CRON_SECRET" https://example.com/cron/mailing`.
The route calls the Local API, which skips access control, so the check in
the handler is the only protection it has.

**Serverless hosts** have no process that stays running, so leave `autoRun`
out and let the same route run the queue. Add
`await payload.jobs.run({ queue: 'default', limit: 100 })` after the sweep
and schedule the route every minute.
[Vercel Cron](https://vercel.com/docs/cron-jobs/manage-cron-jobs#securing-cron-jobs)
sends the `Authorization: Bearer` header by itself when the project has a
`CRON_SECRET` environment variable.

Payload's own endpoint, `GET /api/payload-jobs/run?queue=default`, runs the
jobs but not the sweep. It only accepts a logged-in user, unless
`jobs.access.run` in your Payload config returns `true` for the request, for
example after the same header check as above.

### An email can be sent twice

Delivery is at least once, not exactly once. With the setup above, the same
email can still go out twice in these cases:

- **A crash or timeout after the adapter accepted the message.** The email is
  still `processing`, the sweep releases it and the retry sends it again. A
  send that takes longer than `processingTimeout` is treated the same way, so
  keep that option above your slowest send.
- **Two runs handle one email at the same moment, on a database adapter
  other than Payload's Postgres, SQLite and MongoDB adapters.** On those three
  a run claims an email by changing `pending` to `processing` in a single
  conditional statement, so of any number of jobs and `processEmails`,
  `processAllEmails` or `retryFailedEmails` calls that reach an email
  together, one sends it and the others skip it. Overlapping calls of the
  sweep release a stuck email once and queue one retry job. On another
  adapter the claim is a read followed by a write, and two runs that start
  together can both send.

A job sends only the attempt it was queued for. Its input holds the
`attempts` count the email had at that moment, and the job does nothing when
the count has changed since. So when `processEmails` makes an attempt while a
job for the same email is still waiting, that job does not retry the email
before `retryDelay` has passed. A `process-email` job that you queue yourself
with only `emailId` in its input sends the email whenever it is `pending`.

The claim, and the release of a stuck email by the sweep, are written straight
to the database. Hooks you added to the emails collection do not run for
those two changes. They still run when the email becomes `sent`, goes back to
`pending` after a failed send, or becomes `failed`.

### Throughput and priority

One `autoRun` entry runs at most `limit` jobs per tick, and `limit` defaults
to 10. One job sends one email, so the quick start config sends at most 10
emails per minute. Raise `limit` in the `autoRun` entry, as the production
example does, or run the cron more often. The plugin itself has no rate limit.

`priority` has no effect with a job runner: jobs run in the order they were
queued. Only `processEmails` and `processAllEmails` look at it. They send the
lowest number first, and the oldest first among equals.

### Which function to call

| Function | What it does | When to call it |
| --- | --- | --- |
| `retryFailedEmails(payload, { onlyWithAttemptsLeft: true })` | Releases emails stuck in `processing`. Retries `failed` emails that are below `retryAttempts`, which only exist after you raised that option. | On a schedule, next to a job runner. This is the sweep above. |
| `processAllEmails(payload)` | The same, and it also sends up to 50 due `pending` emails itself. An email is due when its `scheduledAt` and its retry delay have passed. | On a schedule when you have no job runner at all. The queued jobs are then never run and stay in `payload-jobs`. |
| `processEmails(payload)` | Releases stuck emails and sends up to 50 due `pending` emails. Leaves `failed` emails alone. | Rarely. It is the first half of `processAllEmails`. |
| `retryFailedEmails(payload)` | Gives up to 20 `failed` emails one more attempt, including those that used all their attempts. | By hand, after you fixed the cause, such as an outage at the mail provider. Never on a schedule: it would retry a permanently failing email forever. |

## Access and security

Both collections deny `read`, `create`, `update` and `delete` to everyone by
default, where Payload's own default would allow any logged-in user. Your
`access` functions are merged over that default per operation, so an
operation you do not mention stays denied. This only concerns the admin
panel and the REST and GraphQL APIs. `sendEmail` and the plugin's own code
use the Local API, which skips access control, so sending works with no
access granted.

| Grant | Consequence |
| --- | --- |
| `emails.read` | Shows every email with its recipients, variables and rendered body. These often hold sign-in links, reset links and one-time codes, so a user who can read them can take over other accounts. |
| `emails.create`, `emails.update` | Creating an `emails` document through the API queues it for sending, and so does setting one back to `pending`. Whoever has these can send mail from your domain. The quick start leaves both denied. |
| `templates.create`, `templates.update` | Controls the wording and links of the mail you send, and allows `\| raw` on a variable. Also needed for the preview. |

Emails are kept forever, including `variables`, `html` and `text`. Nothing
redacts or deletes them, and there is no option to skip storing. Delete old
ones yourself, for example from a scheduled task. Leave out the `status`
condition to delete old `failed` emails as well.

```typescript
await payload.delete({
  collection: 'emails',
  where: {
    status: { equals: 'sent' },
    updatedAt: { less_than: new Date(Date.now() - 30 * 24 * 3600_000).toISOString() },
  },
})
```

Before passing user input as a template variable, read the table under
[Templates](#templates): a value is not made safe for you in the subject and
in link URLs.

### Overriding the collections

`collections.emails` and `collections.templates` take a string to rename the
collection, or an object to override its config. In the object form, `access`
and `admin` are merged with the plugin's values. Every other key replaces the
plugin's value, and two of them break the plugin unless you spread the
exported defaults:

```typescript
import { Emails, mailingPlugin } from '@xtr-dev/payload-mailing'

mailingPlugin({
  collections: {
    emails: {
      access: { read: isStaff },
      // Without the spread, the plugin's own fields are gone.
      fields: [...Emails.fields, { name: 'orderId', type: 'text' }],
      // Without the spread, the hook that queues the send job is gone:
      // emails are created and stay `pending`, with no error anywhere.
      hooks: { ...Emails.hooks, afterChange: [...(Emails.hooks?.afterChange ?? []), myHook] },
    },
  },
})
```

A renamed collection cannot get access rules through this option. The string
form takes no `access`, and a `slug` key in the object form breaks sending.
To do both, rename with the string form and grant access from a small plugin
of your own, as shown under
[the `collections` option](https://github.com/xtr-dev/payload-mailing/blob/main/docs/reference.md#the-collections-option).

## Recipes

[docs/recipes.md](https://github.com/xtr-dev/payload-mailing/blob/main/docs/recipes.md)
has tested code for each of these.

- **Payload's own auth emails** (forgot password, verification) do not go
  through the plugin. Payload hands them straight to the email adapter, so
  they use no template and do not appear in `emails`. To send them from a
  template, call `payload.forgotPassword({ ..., disableEmail: true })`, which
  returns the token without sending, and pass the link to `sendEmail`.
- **Images and logos** cannot go in the rich-text content: an image uploaded
  in the editor is left out of the email. Put a shared logo in a layout, or
  pass an `<img>` tag as a `| raw` variable.
- **Attachments** are not stored on the email. Add them to the outgoing
  message in the `beforeSend` option.

## Limits

- **An email can be sent twice**, as described under
  [An email can be sent twice](#an-email-can-be-sent-twice).
- **`sendEmail` runs outside your transaction unless you pass `req`.**
  Without it, an email sent from a hook is created, and sent, even if the
  surrounding operation rolls back afterwards. See
  [Sending from a hook](#sending-from-a-hook).
- **Changing `scheduledAt` on an existing email does not move its job.** The
  job runs at the time that was set when the email was created.
- **`sent` means the adapter accepted the message.** There is no bounce,
  delivery or open tracking, and no hook that fires after a send or a failure.
- **Templates are not localised.** Use one template per language. The
  `locale` option only affects the date and currency filters.
- **No rate limit.** The plugin sends as fast as the job runner runs jobs.
- **Nothing in the admin panel resends an email.** Staff with `emails.update`
  can set a `failed` email back to `pending`, which queues it again.

## Reference

The options you are most likely to set are below.
[docs/reference.md](https://github.com/xtr-dev/payload-mailing/blob/main/docs/reference.md)
has all of them, and every export of the package.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `defaultFrom` | `string` | none | Sender address for emails without `from`. Set it unless every send passes its own `from`. |
| `defaultFromName` | `string` | none | Display name used with `defaultFrom`. |
| `collections` | `{ emails?, templates? }` | `'emails'`, `'email-templates'` | Rename or override the collections. See [Overriding the collections](#overriding-the-collections). |
| `queue` | `string` | `'default'` | Job queue for `process-email` jobs. |
| `retryAttempts` | `number` | `3` | Total send attempts per email, the first one included. `1` means no retry. `0` is treated as `3`. |
| `retryDelay` | `number` (ms) | `300000` | Wait after a failed attempt before the next one. |
| `processingTimeout` | `number` (ms) | `900000` | How long an email may stay `processing` before the sweep releases it. |
| `strictTemplates` | `boolean` | `false` | Reject a send whose template does not render, instead of sending it with the broken tags visible. Set it to `true`. |
| `layouts`, `defaultLayout` | object, `string` | none | Shared HTML around the template body. See [layouts](https://github.com/xtr-dev/payload-mailing/blob/main/docs/templates.md#layouts). |
| `beforeSend` | `(options, email) => options` | none | Change the outgoing message right before each delivery attempt. See [attachments](https://github.com/xtr-dev/payload-mailing/blob/main/docs/recipes.md#attachments). |

The other options are `templateEngine`, `templateRenderer`, `locale`,
`currency`, `timeZone`, `adminPreview`, `resolveInternalLink`,
`richTextEditor` and `initOrder`. The exports besides `mailingPlugin` and
`sendEmail` include `renderTemplate`, `perPart`, `escapeHtml`, `safeUrl`, the
error classes, the default collections `Emails` and `EmailTemplates`, and
[`ScheduleEmailTask`](https://github.com/xtr-dev/payload-mailing/blob/main/docs/schedule-email-task.md),
a Payload task that calls `sendEmail` from a workflow.

## Troubleshooting

**The Mailing collections are not in the admin panel, or templates cannot be
saved.** Access was not granted: `read` to see a collection, `create` and
`update` to edit templates. See quick start step 2.

**An email stays `pending`.** No job runner is running the email's queue.
Check that `jobs.autoRun` names the same queue as the plugin's `queue`
option, that the server stays running and has handled an admin or API request
since it started, and that the email's `scheduledAt` is not in the future. An
email with an `error` and a recent `lastAttemptAt` is waiting for its retry.
If you override `hooks` on the `emails` collection, see
[Overriding the collections](#overriding-the-collections).

**An email is `sent` but nothing arrived.** Without an `email` adapter in the
Payload config, Payload only logs the email. Look for `No email adapter
provided` in the server log.

**An email stays `processing`.** The process stopped during the send. Set up
the sweep from [Recommended production setup](#recommended-production-setup).

**The preview is missing from the template form.** Run
`payload generate:importmap` and restart the app.

**The email contains a literal `{{ name }}` or `{% if %}`.** The template has
a syntax error and `strictTemplates` is off. The server log has the error.

## Upgrade notes

The [changelog](https://github.com/xtr-dev/payload-mailing/blob/main/CHANGELOG.md)
lists every release. The latest release with breaking changes is **0.9.0**:

- `sendEmail` with `processImmediately` throws an `ImmediateProcessingError`
  when the delivery failed, where it used to resolve.
- `processAllEmails` no longer retries emails that used all their attempts.
  Call `retryFailedEmails(payload)` to retry those by hand.
- `liquidjs` `^10.30.1` is required. Older versions wrote `{% echo %}` output
  into the HTML body without escaping.

Issues and pull requests are welcome at the
[repository](https://github.com/xtr-dev/payload-mailing). Local setup is in
[DEVELOPMENT.md](https://github.com/xtr-dev/payload-mailing/blob/main/DEVELOPMENT.md).
MIT licensed.
