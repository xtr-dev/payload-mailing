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
  data: { to: 'ada@example.com' },
})
```

> **v0.x** — minor versions may contain breaking changes until 1.0.

## Contents

- [Requirements](#requirements)
- [Quick start](#quick-start)
- [Sending email](#sending-email)
- [Templates](#templates)
- [Running the queue](#running-the-queue)
- [Access and security](#access-and-security)
- [Limits and known caveats](#limits-and-known-caveats)
- [Reference](#reference)
- [Troubleshooting](#troubleshooting)
- [Upgrade notes](#upgrade-notes)
- [Contributing](#contributing)

## Requirements

PayloadCMS ^3.37.0 · Node.js ^18.20.2 || >=20.9.0

- **Peer dependencies:** `payload` and `@payloadcms/richtext-lexical`, both
  `^3.37.0`. The templates collection uses the Lexical editor. `@payloadcms/ui`
  and `react` (18 or 19) are optional peers that only the admin preview needs,
  and an app with the Payload admin panel already has them.
- **Email adapter:** any Payload email adapter, for example
  `@payloadcms/email-nodemailer`. Without one, Payload writes each email to
  the console and the plugin records it as `sent`.
- **Database:** any Payload database adapter. The plugin uses only Payload's
  Local API. Its test suite runs on SQLite, and sending has also been run on
  Postgres and MongoDB. On Postgres and SQLite the collections need a
  migration (quick start step 4).
- **Template engines:** `liquidjs` (`^10.30.1`) and `mustache` are optional
  dependencies of the plugin and are installed with it by default.

## Quick start

These steps end with a sent email that you can see in the admin panel.

**1. Install** the plugin, and an email adapter if you have none:

```bash
pnpm add @xtr-dev/payload-mailing @payloadcms/email-nodemailer
```

**2. Configure** the email adapter, the plugin and a job runner in your Payload config:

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
    transportOptions: { host: 'smtp.example.com', port: 587, auth: { user: '...', pass: '...' } },
  }),
  jobs: {
    // Sends queued emails once a minute. Needs a server that stays running.
    autoRun: [{ cron: '* * * * *', queue: 'default' }],
  },
  plugins: [
    mailingPlugin({
      defaultFrom: 'noreply@example.com',
      collections: {
        emails: { access: { read: isStaff } },
        templates: { access: { read: isStaff, create: isStaff, update: isStaff, delete: isStaff } },
      },
    }),
  ],
})
```

Three things in this config are easy to get wrong:

- Both collections deny every operation until you grant it. Without the
  `access` entries nobody sees them in the admin panel, and with only `read`
  on `templates` nobody can create a template. Sent emails contain sign-in
  links and other secrets, so grant access to staff only. See
  [Access and security](#access-and-security).
- `defaultFrom` is the sender of every email that does not set its own `from`.
  The plugin does not fall back to the adapter's `defaultFromAddress`. An
  email without a sender fails with `Email from field is required`.
- Emails are sent by Payload's job queue. Without `autoRun`, or another job
  runner, an email stays `pending`. See [Running the queue](#running-the-queue)
  for serverless hosts.

**3. Regenerate the import map and types.** The template preview is an admin
component, so the import map needs an entry for it. Payload's dev server
regenerates the import map when it starts. Run the commands yourself before
a production build, or when the preview is missing.

```bash
pnpm payload generate:importmap
pnpm payload generate:types
```

**4. Migrate**, if you use Postgres or SQLite with migrations. The plugin adds
the `emails` and `email-templates` collections, and enables Payload's
`payload-jobs` collection if your app did not use jobs yet.

```bash
pnpm payload migrate:create mailing
pnpm payload migrate
```

In development with schema push, and on MongoDB, you can skip this step.

**5. Create a template.** Start the app, log in to the admin panel and open
**Mailing → Email Templates → Create New**:

- **Name:** `Welcome`
- **Slug:** `welcome`
- **Subject:** `Welcome, {{ firstName }}`
- **Content:** `Hello {{ firstName }}, your account is ready.`

Put `{"firstName": "Ada"}` in **Sample Variables** to see the rendered email
in the preview below it, then save.

**6. Send it** from any server-side code that has the `payload` instance, for
example a route handler or a collection hook:

```typescript
import config from '@payload-config'
import { sendEmail } from '@xtr-dev/payload-mailing'
import { getPayload } from 'payload'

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
`Pending` and changes to `Sent` within a minute, when the job runner picks it
up. The recipient gets the subject `Welcome, Ada`, the HTML body
`<p>Hello Ada, your account is ready.</p>` and the same sentence as plain text.

## Sending email

`sendEmail(payload, options)` creates a document in the `emails` collection
and queues a job that sends it. It returns as soon as the email is stored.

```typescript
// From a stored template
await sendEmail(payload, {
  template: { slug: 'order-shipped', variables: { order } },
  data: {
    to: ['ada@example.com', 'bob@example.com'],
    cc: 'sales@example.com',
    replyTo: 'support@example.com',
    scheduledAt: new Date(Date.now() + 3600_000), // send in an hour
  },
})

// With your own content, no template
await sendEmail(payload, {
  data: { to: 'ada@example.com', subject: 'Hi', html: '<h1>Hi</h1>', text: 'Hi' },
})
```

### Options

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `template` | `{ slug: string; variables?: Record<string, any> }` | none | Renders the stored template with this slug. Its subject, HTML and text replace any `subject`, `html` and `text` in `data`. |
| `data` | object | none | Fields of the `emails` document to create. See the next table. |
| `processImmediately` | `boolean` | `false` | Send before returning instead of waiting for the job runner. See [Synchronous sends](#synchronous-sends). |
| `queue` | `string` | the plugin's `queue` | Job queue for this one email, for example `'high'`. Retries of the email stay on that queue. |
| `collectionSlug` | `string` | the configured emails collection | Collection to create the email in. |

### Fields in `data`

| Field | Type | Description |
| --- | --- | --- |
| `to` | `string \| string[]` | Required. One address, a comma-separated string, or an array. |
| `cc`, `bcc` | `string \| string[]` | Same forms as `to`. |
| `from` | `string` | Sender address. Defaults to the plugin's `defaultFrom`. |
| `fromName` | `string` | Sender display name. Only used together with `from`. An email without `from` gets `defaultFrom` and `defaultFromName`. Line breaks become spaces and control characters are removed. |
| `replyTo` | `string` | Reply-to address. If you pass several, the first is used. |
| `subject`, `html` | `string` | Both required when you send without a template. |
| `text` | `string` | Plain-text body. For a direct send it is not derived from `html`, so leave it out and the email has no text part. |
| `scheduledAt` | `Date \| string` | Earliest send time. |
| `priority` | `number` | Default `5`. Lower numbers go first when [`processEmails`](#running-the-queue) picks emails. The job runner does not look at it. |

Addresses must be plain, such as `ada@example.com`. The `Name <address>` form
and addresses without a dot in the domain are rejected. Custom fields you
added to the collection can be passed in `data` too, and
`sendEmail<Email>(...)` with your generated `Email` type checks them.

### Return value and errors

`sendEmail` resolves with the created email document. Its `status` is
`pending`, or `sent` after a successful `processImmediately` send.

It throws a plain `Error`, and creates no email, when:

- `to` is missing, empty or holds an invalid address (`Invalid email addresses: ...`);
- the template slug does not exist (`Template not found: <slug>`);
- a variable the template marks as required is missing, `null` or `''`;
- `subject` or `html` is missing in a send without a template;
- the plugin is not in the Payload config.

With `strictTemplates: true` it also throws a `TemplateRenderError` when the
template does not render. A delivery failure does not make `sendEmail` throw,
except with `processImmediately`: the email is retried in the background, and
the outcome is on the email document (`status`, `error`).

`sendEmail` has no `req` argument, so it does not join a database transaction
that your code has open. An email sent from a hook is created, and sent, even
if the surrounding operation rolls back afterwards.

### Synchronous sends

With `processImmediately: true`, `sendEmail` runs the email's job itself and
resolves with the `sent` email. It needs no job runner for that first attempt.

If the email was created but could not be delivered, `sendEmail` throws an
`ImmediateProcessingError`. The email is not lost. It is back to `pending`
with a retry job, which does need a job runner. `error.email` is the email
document with its current `status` and `error`, and `error.jobId` is the job
that ran.

```typescript
import { ImmediateProcessingError, sendEmail } from '@xtr-dev/payload-mailing'

try {
  await sendEmail(payload, { template: { slug: 'invite' }, data: { to }, processImmediately: true })
} catch (error) {
  if (!(error instanceof ImmediateProcessingError)) throw error
  // Stored and queued for a retry: treat it as accepted, or report error.email.error.
}
```

When the failed attempt was the only one allowed (`retryAttempts: 1`),
`error.email.status` is `failed` and nothing retries it. An email with a
future `scheduledAt` is not sent early and does not throw. `sendEmail` returns
it as `pending`.

### Rendering without sending

`renderTemplate(payload, slug, variables)` resolves with
`{ html, text, subject }`. It throws when the slug does not exist. It does not
check required variables. A missing variable renders as an empty string.

## Templates

A template has a **Name**, a unique **Slug** that your code refers to, a
**Subject**, rich-text **Content**, and an optional list of declared
**Variables**. The slug is lowercased and anything other than letters and
digits becomes a dash when you save.

The content is converted to both parts of the email: HTML for the `html` body
and plain text for the `text` body. Paragraphs, headings, lists, quotes, links,
line breaks, horizontal rules and bold, italic, underline, strikethrough and
inline code are converted. Other editor nodes, such as uploaded images, blocks
and tables, are left out.

### Variables

Write variables as `{{ name }}` in the subject, the content and link URLs.
With the default engine, [LiquidJS](https://liquidjs.com/), you also get
nested values (`{{ user.name }}`), conditions (`{% if isPremium %}...{% endif %}`),
loops and filters. A variable that was not passed renders as an empty string.

A tag has to be typed in one formatting run. If half of `{{ name }}` is bold,
the editor stores it as two pieces and the engine does not see a tag.

To catch missing data, add entries under **Variables** and tick **Required**.
A send that omits a required variable, or passes `null` or `''`, is rejected
before an email is created. A dotted name such as `user.name` is looked up as
a nested path. Templates without declared variables accept anything.

### Escaping

| Where | What happens to a variable's value |
| --- | --- |
| HTML body | HTML-escaped. Write `{{ value \| raw }}` (LiquidJS) or `{{{ value }}}` (Mustache) to insert it as markup. |
| Plain-text body, subject | Inserted as is. |
| HTML layout | HTML-escaped, with no raw opt-out. |

Use `| raw` only on values your own code produced. Text that an editor types
in the content field is always escaped, so an editor cannot add HTML tags by
typing them. LiquidJS `{% echo value %}` is escaped like `{{ value }}`.

The subject is passed to the email adapter as rendered. The plugin does not
remove line breaks from it, so do not put unchecked user input in a subject
variable unless your adapter sanitises headers.

When a variable holds markup, give the two parts different values with
`perPart`. The subject uses the text value.

```typescript
import { perPart, sendEmail } from '@xtr-dev/payload-mailing'

await sendEmail(payload, {
  template: {
    slug: 'login-link',
    variables: {
      // In the template: {{ button | raw }}
      button: perPart({
        html: '<a href="https://example.com/login?t=abc">Log in</a>',
        text: 'Log in: https://example.com/login?t=abc',
      }),
    },
  },
  data: { to: 'ada@example.com' },
})
```

### Links

A link URL in the editor can contain variables, such as `{{siteUrl}}/account`
or `{{resetUrl}}`. Leave out the spaces inside the braces, because the link
field rejects URLs with spaces.

A URL typed in the editor is only kept when it starts with `http:`, `https:`
or `mailto:`, or is relative. Anything else becomes `#`. That check runs on
the URL as typed, so the value of a variable is not checked: `{{resetUrl}}`
is sent with whatever `resetUrl` holds. Pass only URLs you built yourself, or
run them through the exported `safeUrl` first.

Links to other Payload documents ("internal links") are sent as plain text
unless you set [`resolveInternalLink`](#plugin-options).

### Filters

LiquidJS templates have three extra filters besides the
[built-in ones](https://liquidjs.com/filters/overview.html):

| Filter | Example | Output |
| --- | --- | --- |
| `formatDate` | `{{ createdAt \| formatDate: "long" }}` | `"long"` gives `December 11, 2026`, `"short"` a numeric date, no argument a date and time. |
| `formatCurrency` | `{{ total \| formatCurrency }}` | `$12.50` |
| `capitalize` | `{{ name \| capitalize }}` | First letter in upper case. |

`formatDate` and `formatCurrency` use the plugin's `locale`, `currency` and
`timeZone` options. A template can override them per use:
`{{ d | formatDate: "long", "nl-NL" }}` and
`{{ total | formatCurrency: "EUR", "nl-NL" }}`.

### Template engines

Set `templateEngine` to pick the syntax:

| Engine | Syntax | Notes |
| --- | --- | --- |
| `'liquidjs'` (default) | `{{ user.name }}`, `{% if %}`, filters | Everything on this page applies. |
| `'mustache'` | `{{ name }}`, `{{{ raw }}}`, sections | No filters. |
| `'simple'` | `{{name}}` only | No spaces inside the braces, no dotted names, no logic. An unknown name is left in the text. |

For any other engine, pass `templateRenderer: (template, variables) => string`
(it may return a promise). The plugin calls it separately for the subject, the
HTML body, the text body and each layout. It does no escaping for a custom
renderer, so the renderer has to escape values in the HTML body itself.

### When a template fails to render

By default (`strictTemplates: false`) a template with a syntax error is still
sent. The error is logged, and the affected part is rendered with the `simple`
engine instead: `{{name}}` is replaced, while `{{ name }}` with spaces and
every `{% %}` tag appear in the email as typed. In the HTML body the replaced
values and the rest of the text are HTML-escaped. The same fallback is used
when the `liquidjs` or `mustache` package is not installed.

Set `strictTemplates: true` to reject such sends instead. `sendEmail` then
throws a `TemplateRenderError`, no email is created, and the admin preview
shows the error. Strict mode also treats an unknown LiquidJS filter as an
error. It is the safer setting for production.

### Layouts

A layout is a wrapper defined in the plugin config. The rendered template
body is placed at `{{ content }}`.

```typescript
mailingPlugin({
  layouts: {
    branded: {
      html: '<html><body><main>{{ content }}</main><footer>{{ siteName }}</footer></body></html>',
      text: '{{ content }}\n-- \n{{ siteName }}', // optional
    },
  },
  defaultLayout: 'branded',
})
```

Once layouts exist, each template gets a **Layout** field with **Use default**,
**None** and the layout names. A layout sees the same variables as the
template. Without a `text` variant, the plain-text body is not wrapped.
Layouts apply to template sends only, not to the subject and not to emails
sent with your own `html`.

### Preview

The template form shows a live preview of the HTML and text output, rendered
on the server with the **Sample Variables** you enter. Sample variables are
only used for the preview. The preview needs `update` or `create` access on
the templates collection, and the import map entry from quick start step 3.
Set `adminPreview: false` to remove it.

## Running the queue

Each email has a status:

| Status | Meaning |
| --- | --- |
| `pending` | Waiting to be sent, or waiting for a retry after a failed attempt. |
| `processing` | A send is in progress. |
| `sent` | The email adapter accepted the message. |
| `failed` | Every allowed attempt failed. `error` holds the last error. |

Creating an email queues one `process-email` job on the plugin's `queue`
(default `'default'`), delayed until `scheduledAt` when that is set. The
plugin registers the task itself. Something has to run the jobs. Pick one:

- **A server that stays running:** configure
  [`jobs.autoRun`](https://payloadcms.com/docs/jobs-queue/queues) for the
  queue, as in the quick start. Payload starts this cron inside the server
  process once the admin panel or the REST or GraphQL API has handled a
  request.
- **Serverless hosts:** `autoRun` does not run there. Let the platform's
  scheduler call Payload's `GET /api/payload-jobs/run?queue=default` endpoint,
  which by default only accepts a logged-in user (Payload's `jobs.access.run`
  changes that), or your own route that calls
  `payload.jobs.run({ queue: 'default' })`.
- **No job runner at all:** call `processAllEmails(payload)` on a schedule.
  It sends due emails directly, up to 50 per call. The queued jobs are then
  never run and stay in `payload-jobs`.

A job runner is enough for sending and for retries. It does not recover from
a crash in the middle of a send (see below).

### Retries

When a send fails, the email goes back to `pending`, its `error` is set, and a
new job is queued that runs after `retryDelay` (default 5 minutes). After
`retryAttempts` failed attempts (default 3) the email is `failed` and is left
alone. The `attempts` field counts failed attempts, so an email that was sent
at the first try has `attempts: 0`.

To try `failed` emails again by hand, call `retryFailedEmails(payload)`. It
gives up to 20 of them one more attempt each, oldest first. Do not put that
call on a schedule, because it would retry a permanently failing email forever.

### Crash recovery

If the process dies between claiming an email and recording the result, the
email stays `processing`. The job runner never picks it up again. It is only
released by `processEmails`, `processAllEmails` or `retryFailedEmails`, which
treat an email that has been `processing` for longer than `processingTimeout`
(default 15 minutes) as one failed attempt. The email may or may not have
been delivered before the crash.

So with a job runner alone, a crashed send stays stuck until you call one of
those functions. Calling `processAllEmails(payload)` from a scheduled route
covers it:

```typescript
import config from '@payload-config'
import { processAllEmails } from '@xtr-dev/payload-mailing'
import { getPayload } from 'payload'

export async function GET() {
  const payload = await getPayload({ config })
  await processAllEmails(payload)
  return Response.json({ ok: true })
}
```

Protect that route, and run it rarely, for example once an hour. Two runs
that handle the same email at the same moment can both send it (see
[Limits](#limits-and-known-caveats)), and `processAllEmails` also sends any
due `pending` email it finds.

### Queueing an email from a job or workflow

`ScheduleEmailTask` is a Payload task with the slug `schedule-email` that
calls `sendEmail`. Use it when the send should be a step in a Payload workflow
or an [`@xtr-dev/payload-automation`](https://github.com/xtr-dev/payload-automation)
workflow. In ordinary code, call `sendEmail` with `scheduledAt`. The task is
not registered automatically:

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

Input fields: `to` (required), `templateSlug` and `templateVariables`, or
`subject` and `html` (and optionally `text`) for a send without a template,
plus `cc`, `bcc`, `from`, `fromName`, `replyTo`, `scheduledAt` (ISO string),
`priority` (`'low'`, `'normal'`, `'high'` or `'critical'`) and
`processImmediately`.

The task never fails. On success its output has `emailId` and `status`. When
the send was rejected, for example because of an unknown template, the job
still completes and the output has `errorMessage` instead, so check for it.

## Access and security

Both collections deny `read`, `create`, `update` and `delete` to everyone by
default, where Payload's own default would allow any logged-in user. Your
`access` functions are merged over that default per operation, so an
operation you do not mention stays denied. This only concerns the admin
panel and the REST and GraphQL APIs. `sendEmail` and the plugin's own code
use the Local API, which skips access control, so sending works with no
access granted.

What each grant means:

| Grant | Consequence |
| --- | --- |
| `emails.read` | Shows every email with its recipients, variables and rendered body. These often hold sign-in links, reset links and one-time codes, so a user who can read them can take over other accounts. |
| `emails.create`, `emails.update` | Creating an `emails` document through the API queues it for sending, and so does setting one back to `pending`. Whoever has these can send mail from your domain. The quick start leaves both denied. |
| `templates.create`, `templates.update` | Controls the wording and links of the mail you send, and allows `\| raw` on a variable. Also needed for the preview. |

Other points to decide when you set the plugin up:

- **Stored content.** Emails are kept forever, including `variables`, `html`
  and `text`. Nothing redacts or deletes them. Delete old ones yourself, for
  example from a scheduled task:

  ```typescript
  await payload.delete({
    collection: 'emails',
    where: {
      status: { equals: 'sent' },
      sentAt: { less_than: new Date(Date.now() - 30 * 24 * 3600_000).toISOString() },
    },
  })
  ```

- **Untrusted values.** Read [Escaping](#escaping) and [Links](#links) before
  passing user input as a variable. The subject and link targets are the two
  places where a value is not made safe for you.
- **Broken templates** are sent in degraded form unless `strictTemplates` is
  `true`. See [When a template fails to render](#when-a-template-fails-to-render).

## Limits and known caveats

- **An email can be sent twice when two runs process it at the same moment.**
  A run claims an email by changing `pending` to `processing`, but that claim
  is a read followed by a write, so two runs that start together can both
  claim it. This happens when `processEmails` or `processAllEmails` calls
  overlap each other or the job runner, and when one email has two jobs that
  come due together. An email gets a second job when `processEmails` handles
  a failed attempt while the original job is still queued. A job runner on
  its own queues one job per email at a time.
- **On SQLite, such overlapping runs can also store the recipients several
  times** in the email's `to`, `cc` and `bcc`.
- **A send that takes longer than `processingTimeout`** can be released and
  sent again by crash recovery. Keep the timeout above your slowest send.
- **`sendEmail` runs outside your transaction**, as described under
  [Return value and errors](#return-value-and-errors).
- **Changing `scheduledAt` on an existing email does not move its job.** The
  job runs at the time that was set when the email was created.
- **`sent` means the adapter accepted the message.** There is no bounce,
  delivery or open tracking, and no hook that fires after a send or a failure.
- **No attachments field.** The `emails` collection does not store
  attachments. `beforeSend` can add them to the outgoing message.
- **Templates are not localised.** There is one subject and one content per
  template. Use one template per language. The `locale` option only affects
  the date and currency filters.
- **No throttling.** `processEmails` handles at most 50 emails per call and
  `retryFailedEmails` at most 20. Neither number is configurable, and the job
  runner's own `limit` applies to jobs.
- **Collection overrides are shallow.** See [`collections`](#the-collections-option).

## Reference

### Plugin options

All options are optional in the type. Set `defaultFrom` unless every send
passes its own `from`.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `defaultFrom` | `string` | none | Sender address for emails without `from`. |
| `defaultFromName` | `string` | none | Display name used with `defaultFrom`. |
| `collections` | `{ emails?, templates? }` | `'emails'`, `'email-templates'` | Rename or override the collections. See below. |
| `queue` | `string` | `'default'` | Job queue for `process-email` jobs. |
| `retryAttempts` | `number` | `3` | Total send attempts per email, the first one included. `1` means no retry. |
| `retryDelay` | `number` (ms) | `300000` | Wait after a failed attempt before the next one. |
| `processingTimeout` | `number` (ms) | `900000` | Age at which a `processing` email counts as abandoned. See [Crash recovery](#crash-recovery). |
| `templateEngine` | `'liquidjs' \| 'mustache' \| 'simple'` | `'liquidjs'` | See [Template engines](#template-engines). |
| `templateRenderer` | `(template, variables) => string \| Promise<string>` | none | Custom renderer. Replaces `templateEngine`. |
| `strictTemplates` | `boolean` | `false` | Throw on a template error instead of sending a degraded email. |
| `layouts` | `{ [name]: { html: string; text?: string } }` | none | See [Layouts](#layouts). |
| `defaultLayout` | `string` | none | Layout for templates set to **Use default**. |
| `locale` | `string` (BCP 47) | runtime locale, `en-US` for currency and the long date | Used by `formatDate` and `formatCurrency`. |
| `currency` | `string` (ISO 4217) | `'USD'` | Used by `formatCurrency`. |
| `timeZone` | `string` (IANA) | server time zone | Used by `formatDate`. |
| `adminPreview` | `boolean` | `true` | Adds the **Sample Variables** field and the live preview to the template form. |
| `beforeSend` | `(options, email) => options` | none | Change the outgoing message. See below. |
| `resolveInternalLink` | `(fields) => string \| null \| undefined` | none | URL for a rich-text link to another document. See below. |
| `richTextEditor` | Lexical editor config | `lexicalEditor()` with default features | Editor for the template `content` field. |
| `initOrder` | `'before' \| 'after'` | `'before'` | Whether the plugin sets itself up before or after your own `onInit`. With `'before'`, your `onInit` can already call `sendEmail`. |

An invalid `locale`, `currency` or `timeZone` throws when the config is built.

**`beforeSend(options, email)`** runs right before each delivery attempt.
`options` is the message handed to the email adapter (`from`, `to`, `cc`,
`bcc`, `replyTo`, `subject`, `html`, `text`), and you return the object to
send, with extra adapter fields such as `attachments` or `headers` if you
want them. It may be async. The result must still have `from`, `to`,
`subject` and `html` or `text`. If the hook throws, the attempt counts as a
failed send and is retried like one.

**`resolveInternalLink(fields)`** receives the link's fields. `fields.doc`
has `relationTo` and `value`, which is the linked document or only its ID.
Return an absolute URL, or `null` to send the link text without a link. It
must be synchronous.

#### The `collections` option

Pass a string to rename a collection, or an object to override its config:

```typescript
collections: {
  emails: 'outbox',                              // rename
  templates: { access: { read: isStaff } },      // override
}
```

In the object form, `access` and `admin` are merged with the plugin's values.
Every other key replaces the plugin's value. That has two consequences. A
`fields` array replaces all of the plugin's fields, and a `hooks` object on
`emails` removes the hook that queues the send job. Spread the exported
defaults to keep them:

```typescript
import { Emails, mailingPlugin } from '@xtr-dev/payload-mailing'

mailingPlugin({
  collections: {
    emails: {
      access: { read: isStaff },
      fields: [...Emails.fields, { name: 'orderId', type: 'text' }],
    },
  },
})
```

The object form cannot rename a collection.

### Exports

From `@xtr-dev/payload-mailing`:

| Export | Returns | Description |
| --- | --- | --- |
| `mailingPlugin(options)` | Payload plugin | The plugin. |
| `sendEmail(payload, options)` | `Promise<Email>` | See [Sending email](#sending-email). |
| `renderTemplate(payload, slug, variables)` | `Promise<{ html, text, subject }>` | Renders a stored template. Throws when the slug does not exist. |
| `processEmails(payload)` | `Promise<void>` | Releases abandoned `processing` emails, then sends up to 50 due `pending` emails, lowest `priority` number first, then oldest. |
| `processAllEmails(payload)` | `Promise<void>` | `processEmails`, then one more attempt for `failed` emails that have attempts left. Those only exist after you raise `retryAttempts`. Safe to schedule. |
| `retryFailedEmails(payload, options?)` | `Promise<void>` | One more attempt for up to 20 `failed` emails, including those that used all their attempts. `{ onlyWithAttemptsLeft: true }` skips those. |
| `getMailing(payload)` | `{ payload, config, collections, service }` | The plugin's runtime state: your options, the two collection slugs, and the service object the functions above call. Throws when the plugin is not in the config. |
| `perPart({ html, text })` | marker object | A variable with separate values for the HTML and text parts. See [Escaping](#escaping). |
| `escapeHtml(value)` | `string` | Escapes `& < > " '`. Use it when you build HTML for a `\| raw` variable or a direct send. |
| `safeUrl(url)` | `string` | Returns the escaped URL when it is `http:`, `https:`, `mailto:` or relative, and `#` otherwise. |
| `ImmediateProcessingError` | class | Thrown by `processImmediately` sends. Has `email` and `jobId`. |
| `TemplateRenderError` | class | Thrown on template errors with `strictTemplates: true`. The engine's error is its `cause`. |
| `Emails`, `EmailTemplates` | collection configs | The plugin's default collections, for spreading into overrides. |

The package also exports lower-level helpers that the functions above are
built from (`MailingService`, `processEmailById`, `processJobById`,
`ensureEmailJob`, `parseAndValidateEmails` and others) and the TypeScript
types `MailingPluginConfig`, `SendEmailOptions`, `BaseEmailDocument` and
`BaseEmailTemplateDocument`.

From `@xtr-dev/payload-mailing/tasks`: `ScheduleEmailTask`. See
[Queueing an email from a job or workflow](#queueing-an-email-from-a-job-or-workflow).

### Collection fields

`emails` (admin group **Mailing**):

| Field | Description |
| --- | --- |
| `to`, `cc`, `bcc` | Recipient addresses, stored as arrays. |
| `from`, `fromName`, `replyTo` | Sender and reply-to. |
| `subject`, `html`, `text` | The rendered message. |
| `template`, `templateSlug` | The template the email was rendered from, if any. |
| `variables` | The variables passed to the template. |
| `status` | `pending`, `processing`, `sent` or `failed`. |
| `attempts`, `lastAttemptAt`, `error` | Failed attempts so far, time of the last attempt, and the last error message. |
| `scheduledAt`, `sentAt` | Earliest send time and actual send time. |
| `priority` | `1` is the highest, default `5`. |

`email-templates`: `name`, `slug`, `subject`, `content`, `variables` (rows of
`name`, `required`, `description`), `layout` (only when layouts are
configured), and `sampleVariables` (only with `adminPreview`).

### Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `PAYLOAD_MAILING_LOG_LEVEL` | `info` | Log level of the plugin's logger, for example `debug` or `error`. |

## Troubleshooting

**The Mailing collections are not in the admin panel.** No `read` access was
granted. See quick start step 2.

**Templates cannot be created or saved.** `templates` has `read` access but
not `create` or `update`.

**An email stays `pending`.** No job runner is running the email's queue.
Check that `jobs.autoRun` names the same queue as the plugin's `queue`
option, that the server stays running, and that the email's `scheduledAt` is
not in the future. An email with an `error` and a recent `lastAttemptAt` is
waiting for its retry.

**An email stays `processing`.** The process stopped during the send. See
[Crash recovery](#crash-recovery).

**An email is `failed` with `Email from field is required`.** Set
`defaultFrom` in the plugin options.

**The preview is missing from the template form.** Run
`payload generate:importmap` and restart the app. The preview also needs
`update` or `create` access on templates.

**The email contains a literal `{{ name }}`.** The template has a syntax
error and was sent through the fallback. The server log has the error. See
[When a template fails to render](#when-a-template-fails-to-render).

## Upgrade notes

The full list of changes is in the
[changelog](https://github.com/xtr-dev/payload-mailing/blob/main/CHANGELOG.md).
Changes that need action:

- **0.9.0**
  - `sendEmail` with `processImmediately` throws an `ImmediateProcessingError`
    when the delivery failed. Before 0.9.0 it resolved in that case. Catch
    the error where a queued email is acceptable.
  - `processAllEmails` no longer retries emails that used all their attempts.
    Call `retryFailedEmails(payload)` to retry those by hand.
  - `liquidjs` `^10.30.1` is required. Older versions wrote `{% echo %}`
    output into the HTML body without escaping.
- **0.6.0**
  - Both collections deny all access by default. Grant it through
    `collections.emails.access` and `collections.templates.access`.

The `jobPolling` option is deprecated and has no effect.

## Contributing

Issues and pull requests are welcome at the
[repository](https://github.com/xtr-dev/payload-mailing). Local setup is
described in
[DEVELOPMENT.md](https://github.com/xtr-dev/payload-mailing/blob/main/DEVELOPMENT.md).

MIT licensed.
