# Payload Mailing

<p align="center">
  <img src="https://raw.githubusercontent.com/xtr-dev/payload-mailing/main/.github/assets/logo.svg" width="96" height="96" alt="">
</p>
<p align="center">
  <a href="https://www.npmjs.com/package/@xtr-dev/payload-mailing"><img src="https://img.shields.io/npm/v/@xtr-dev/payload-mailing?style=flat" alt="npm version"></a>
  <a href="https://github.com/xtr-dev/payload-mailing/actions/workflows/ci.yml?query=branch%3Amain"><img src="https://github.com/xtr-dev/payload-mailing/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status on main"></a>
  <a href="https://payloadcms.com"><img src="https://img.shields.io/npm/dependency-version/@xtr-dev/payload-mailing/peer/payload?style=flat" alt="Supported Payload versions"></a>
  <a href="https://github.com/xtr-dev/payload-mailing/blob/main/LICENSE"><img src="https://img.shields.io/npm/l/@xtr-dev/payload-mailing?style=flat" alt="Licence"></a>
  <a href="https://plugins.xtr.dev/mailing/"><img src="https://img.shields.io/badge/docs-plugins.xtr.dev-informational?style=flat" alt="Documentation"></a>
</p>

A PayloadCMS plugin for transactional email. Editors write email templates in
the admin panel, your code sends them with one function call, and every email
is stored in a collection with its status, so you can see what was sent, what
failed and why.

<p align="center"><img src="https://raw.githubusercontent.com/xtr-dev/payload-mailing/main/.github/assets/screenshots/emails-list.png" width="820" alt="The Emails list in the Payload admin panel, with one failed email, one pending email scheduled for later and four sent emails, each with its recipient and send time."></p>

It sits on top of the [email adapter](https://payloadcms.com/docs/email/overview)
you already configured for Payload and adds:

- an `email-templates` collection with a rich-text editor, variables such as
  `{{ firstName }}` ([LiquidJS](https://liquidjs.com/) syntax) and a live preview;
- an `emails` collection that records every email with its status and last
  error, and shows its stored HTML body as a mail client would;
- background sending through Payload's job queue, with retries after a failed send;
- scheduled sends;
- optional layouts: HTML in the plugin config that wraps the body of a
  template, for a shared header and footer.

It is meant for mail that your application sends because something happened,
such as a welcome mail, an order confirmation or an invitation. One email is
one message, to one address or to a few with `cc` and `bcc`. It is not a
newsletter tool: it has no subscriber lists, unsubscribe handling, rate
limiting, or bounce and open tracking. Payload's own forgot-password and
verification mails do not go through it unless you add a
[recipe](https://github.com/xtr-dev/payload-mailing/blob/main/docs/recipes.md#payloads-own-auth-emails).

```typescript
import { sendEmail } from '@xtr-dev/payload-mailing'

// Stores the email and queues a Payload job. The job sends the email when your app runs its job queue.
await sendEmail(payload, {
  template: { slug: 'welcome', variables: { firstName: 'Ada' } },
  data: { to: 'ada@example.com' }, // fields of the stored email: to, cc, scheduledAt, ...
})
```

> **v0.x** — minor versions may contain breaking changes until 1.0. See [UPGRADING.md](https://github.com/xtr-dev/payload-mailing/blob/main/UPGRADING.md).

## Live demo

[Kiln](https://kiln.xtr.dev/) is a demo site for a made-up ceramics studio, built on Payload with this plugin and five other xtr-dev plugins. It sends a booking confirmation, a class reminder the day before a workshop, a welcome email, a scheduled monthly newsletter and shop order emails from templates. The site sends no real mail: every email is captured and shown on [/mailbox](https://kiln.xtr.dev/mailbox), where a signed-in member reads the ones addressed to them ([/login](https://kiln.xtr.dev/login) has a demo account picker). [/showcase#mailing](https://kiln.xtr.dev/showcase#mailing) shows the templates, and the plugin is configured in [`src/plugins/mailing.ts`](https://github.com/xtr-dev/payload-showcase/blob/main/src/plugins/mailing.ts).

**Contents:** [Live demo](#live-demo) · [Requirements](#requirements) · [Quick start](#quick-start) ·
[Sending email](#sending-email) · [Templates](#templates) ·
[Running the queue](#running-the-queue) ·
[Access and security](#access-and-security) · [Limits](#limits) ·
[Reference](#reference) · [Troubleshooting](#troubleshooting)

The repository's docs cover
[templates](https://github.com/xtr-dev/payload-mailing/blob/main/docs/templates.md),
[recipes](https://github.com/xtr-dev/payload-mailing/blob/main/docs/recipes.md),
[options and exports](https://github.com/xtr-dev/payload-mailing/blob/main/docs/reference.md),
[collection fields](https://github.com/xtr-dev/payload-mailing/blob/main/docs/collections.md)
and [`ScheduleEmailTask`](https://github.com/xtr-dev/payload-mailing/blob/main/docs/schedule-email-task.md),
a Payload task that calls `sendEmail` from a workflow.

## Requirements

PayloadCMS ^3.37.0 · Node.js ^22.23.5 || ^24.22.3 || >=26.13.1

- **Peer dependencies:** `payload` and `@payloadcms/richtext-lexical`. The
  template content field is a Lexical editor, even if your app uses another
  editor. `@payloadcms/ui` and `react` are optional and only needed for the
  admin previews.
- **Email adapter:** any, for example `@payloadcms/email-nodemailer`.
- **Database:** Payload's Postgres, SQLite or MongoDB adapter. The tests of
  transactions and of sending an email only once run on SQLite, Postgres 16
  and a MongoDB 7 replica set, the rest of the suite on SQLite. Another adapter has a weaker
  guarantee against double sends (see [Delivery guarantees](#delivery-guarantees)).
- **Template engines:** LiquidJS is the default and Mustache is an
  alternative. Both packages are installed with the plugin by default.

## Quick start

These steps end with a sent email that you can see in the admin panel. The
commands use pnpm. With npm, use `npm install` and `npx payload`.

**1. Install** the plugin and an email adapter:

```bash
pnpm add @xtr-dev/payload-mailing @payloadcms/email-nodemailer
```

**2. Configure** the email adapter, a job runner and the plugin in your
Payload config. A job runner is whatever executes Payload's queued jobs. Here
it is `autoRun`, a cron inside the server process. To try this without an
SMTP server, leave `email` out: Payload then logs each email and delivers
nothing, and the plugin still marks the email as sent.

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
    // Every minute, runs up to 10 jobs (Payload's default `limit`) from the
    // queue 'default', where the plugin puts its jobs. One job sends one
    // email. Needs a server that stays running.
    autoRun: [{ cron: '* * * * *', queue: 'default' }],
  },
  plugins: [
    mailingPlugin({
      defaultFrom: 'noreply@example.com', // sender of emails that set no `from`
      defaultFromName: 'Example',
      strictTemplates: true, // sendEmail throws on a template with a syntax error
      collections: {
        emails: { access: { read: isStaff } },
        templates: { access: { read: isStaff, create: isStaff, update: isStaff, delete: isStaff } },
      },
    }),
  ],
})
```

Four things in this config are easy to get wrong:

- Both collections deny every operation until you grant it, so without the
  `access` entries nobody sees them in the admin panel. Sent emails contain
  sign-in links and other secrets: grant access to staff only. `sendEmail`
  needs no grant, because it uses the Local API. See
  [Access and security](#access-and-security).
- Without `defaultFrom`, the plugin uses the adapter's default sender. An
  email with no sender at all fails with `Email from field is required`.
- Without `autoRun` or another job runner an email stays `pending`. A
  serverless host cannot use `autoRun`. See
  [Recommended production setup](#recommended-production-setup).
- `strictTemplates` is `false` by default, to stay compatible with earlier
  releases. A template with a syntax error is then sent with the broken tags
  visible, and only the server log has the error.

**3. Regenerate the import map and types.** The plugin has five components
in the admin panel: a preview on the template form, a preview on a stored
email, the cell that shows the recipients in the emails list, and the cell
and the field that show the jobs of an email. Each
needs an import map entry, and the types command adds `Email` and `EmailTemplate` to
your `payload-types.ts`. The dev server regenerates the import map itself, so
the first command is only needed before a production build.

```bash
pnpm payload generate:importmap
pnpm payload generate:types
```

**4. Migrate**, if you use Postgres or SQLite with migrations. The plugin adds
its two collections, and enables Payload's `payload-jobs` collection if your
app did not use jobs yet. With schema push, and on MongoDB, skip this step.

```bash
pnpm payload migrate:create mailing && pnpm payload migrate
```

**5. Create a template.** Start the app, log in to the admin panel and open
**Mailing → Email Templates → Create New**. Enter the name `Welcome`, the
slug `welcome`, the subject `Welcome, {{ firstName }}` and the content
`Hello {{ firstName }}, your account is ready.` Put `{"firstName": "Ada"}` in
**Sample Variables** to see the rendered email in the preview, then save.

**6. Send it.** `sendEmail` works in any server-side code that has the
`payload` instance. In a collection hook, also pass the hook's `req` (see
[Sending from a hook](#sending-from-a-hook)). For this trial, add a route
handler at `src/app/send-test/route.ts`, or `app/send-test/route.ts` without
a `src` folder, and call it with `curl -X POST http://localhost:3000/send-test`:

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
cron at the first admin or API request after the server started, so opening
the admin panel starts it. The recipient gets the subject `Welcome, Ada`, the
HTML body `<p>Hello Ada, your account is ready.</p>` and the same sentence as
plain text. Before you deploy, read
[Recommended production setup](#recommended-production-setup).

## Sending email

`sendEmail(payload, options)` renders the template, creates a document in the
`emails` collection and queues a job that sends it. It returns as soon as the
email is stored. Because the template is rendered at that moment, a later
edit of the template does not change emails that are already queued.

```typescript
// One message to both addresses, with sales in cc, sent in an hour.
await sendEmail(payload, {
  template: { slug: 'order-shipped', variables: { orderNumber: 'A-1001' } },
  data: {
    to: ['ada@example.com', 'bob@example.com'],
    cc: 'sales@example.com',
    scheduledAt: new Date(Date.now() + 3600_000),
  },
})

// With your own content, no template
await sendEmail(payload, { data: { to: 'ada@example.com', subject: 'Hi', html: '<h1>Hi</h1>', text: 'Hi' } })
```

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `template` | `{ slug: string; variables?: Record<string, any>; sendTimeVariables?: string[] }` | none | Renders the stored template with this slug. Its subject, HTML and text replace any `subject`, `html` and `text` in `data`. `sendTimeVariables` names variables whose values are not stored. See [Secrets in an email](#secrets-in-an-email). |
| `data` | object | none | Fields of the `emails` document to create. See the next table. |
| `req` | `PayloadRequest` | none | The request of the operation this send belongs to. The email then joins that request's database transaction. See [Sending from a hook](#sending-from-a-hook). |
| `processImmediately` | `boolean` | `false` | Send before returning, without waiting for the job runner. If the delivery fails, `sendEmail` throws an `ImmediateProcessingError` (exported by the package), and the email stays stored with a retry job that the job runner has to run. See [synchronous sends](https://github.com/xtr-dev/payload-mailing/blob/main/docs/reference.md#synchronous-sends). |
| `queue` | `string` | the plugin option `queue` (`'default'`) | Job queue for this one email and its retries. Your job runner has to run that queue too. |

Fields in `data`:

| Field | Type | Description |
| --- | --- | --- |
| `to` | `string \| string[]` | Required. One address, a comma-separated string, or an array. All addresses get the same message and see each other. |
| `cc`, `bcc` | `string \| string[]` | Same forms as `to`. |
| `from` | `string` | Sender address. Defaults to the plugin option `defaultFrom`, and without that to the email adapter's `defaultFromAddress`. |
| `fromName` | `string` | Sender display name. Only used together with `from`. An email without `from` gets the default sender and its name. Line breaks become spaces and control characters are removed. |
| `replyTo` | `string` | One reply-to address. |
| `subject`, `html` | `string` | Both required when you send without a template. |
| `text` | `string` | Plain-text body. Without a template it is not derived from `html`: an email sent without `text` has no text part. |
| `scheduledAt` | `Date \| string` | Earliest send time, as a `Date` or an ISO 8601 string. |

Addresses must be plain, such as `ada@example.com`. `sendEmail` throws on the
`Name <address>` form and on a domain without a dot, such as
`user@localhost`. The emails collection refuses the same addresses with a
`ValidationError` when a document is created or changed without `sendEmail`.
Fields that you [added to the collection](#collection-overrides-and-status-hooks)
can be passed in `data` too. In TypeScript, call `sendEmail<Email>(...)` with
the `Email` type from your `payload-types.ts` for that: without the type
argument the compiler rejects a field the plugin does not define.

### Return value and errors

`sendEmail` resolves with the created email document. Its `status` is
`pending`, or `sent` after a `processImmediately` send. It throws a plain
`Error`, and creates no email, in these cases:

| Case | Message |
| --- | --- |
| `to` is missing or empty | `Field "to" is required for sending emails` |
| An address is invalid | `Invalid email addresses: <addresses>` |
| The template slug does not exist | `Template not found: <slug>` |
| A variable that the template marks as required is missing, `null` or `''` | `Missing required template variable(s) for template "<slug>": <names>` |
| `subject` or `html` is missing in a send without a template | `Fields "subject" and "html" are required when sending direct emails without a template` |
| `template.sendTimeVariables` is used without the plugin option `resolveSendTimeVariables` | `sendEmail was given template.sendTimeVariables, but the mailing plugin has no resolveSendTimeVariables option ...` |
| A name in `template.sendTimeVariables` is not a plain variable name | `Invalid send-time variable name(s): <names>. ...` |
| The plugin is not in the Payload config | `Mailing plugin not initialized. ...` |

With `strictTemplates: true` it also throws a `TemplateRenderError` (exported
by the package) when the template does not render. A failed delivery does
not make `sendEmail` throw, because the delivery happens later in a job. The
email is retried, and the outcome is on the email document (`status`, `error`).

### Sending from a hook

A hook runs inside the database transaction of the operation that fired it.
Pass the hook's `req` to make the email part of that transaction. This hook
on an `orders` collection with an `email` field sends a `receipt` template:

```typescript
import type { CollectionAfterChangeHook } from 'payload'

const sendReceipt: CollectionAfterChangeHook = async ({ doc, operation, req }) => {
  if (operation !== 'create') return doc
  await sendEmail(req.payload, {
    template: { slug: 'receipt', variables: { order: doc } }, // {{ order.total }} in the template
    data: { to: doc.email },
    req,
  })
  return doc
}
```

The email and its job are stored when the operation commits and are gone when
it rolls back, so nothing is sent for an order that was never stored. With
`processImmediately` as well, `sendEmail` resolves with the `pending` email
and the send happens right after the commit. A failed delivery is then
logged and retried, not thrown.

Without `req`, the email is stored on its own and is sent even when the
operation around it rolls back. The same happens on a database without
transactions (SQLite by default, MongoDB without a replica set), where the
plugin logs one warning at startup.

### Secrets in an email

The `emails` collection stores the rendered subject, body and variables of
every email, and whoever can read the collection can read them. For a value
that only the recipient may see, such as the access token in an order link or
a sign-in link, name the variable in `template.sendTimeVariables`. The email
is then stored with a placeholder in its place, and the plugin asks your
`resolveSendTimeVariables` function for the value each time it sends the
email: on the first attempt, on every retry, and in whichever process runs
the job.

This example sends an order confirmation whose link holds the order's access
token. The template contains
`{{ siteUrl }}/orders/{{ orderNumber }}?t={{ orderToken }}`. The emails
collection has an `order` relationship, so the function can find the order
again:

```typescript
import { Emails, mailingPlugin, sendEmail } from '@xtr-dev/payload-mailing'

// In the Payload config
mailingPlugin({
  collections: {
    emails: {
      fields: [...Emails.fields, { name: 'order', type: 'relationship', relationTo: 'orders' }],
    },
  },
  resolveSendTimeVariables: ({ email }) => {
    // The email is read with depth 1, so `order` is the order document.
    const order = (email as { order?: { accessToken: string; customerEmail: string } | null }).order
    if (!order || typeof order !== 'object') {
      throw new Error('The order this email is about no longer exists')
    }
    // Staff who can create emails could address one to themselves and link
    // it to someone else's order. The token only goes to the order's customer.
    const recipients = [...email.to, ...(email.cc ?? []), ...(email.bcc ?? [])]
    if (recipients.some((address) => address !== order.customerEmail)) {
      throw new Error('An order link is only sent to the address on its order')
    }
    return { orderToken: order.accessToken }
  },
})

// Where the order is paid. `Email` is the generated type from your
// payload-types.ts. Without it TypeScript rejects the `order` field.
await sendEmail<Email>(payload, {
  template: {
    slug: 'order-confirmation',
    variables: { orderNumber: order.orderNumber, siteUrl: 'https://shop.example.com' },
    sendTimeVariables: ['orderToken'],
  },
  data: { to: order.customerEmail, order: order.id },
})
```

The stored email, and so the admin panel and the API, shows
`https://shop.example.com/orders/A-1001?t=~~send-time.orderToken.5f0c...~~`.
The customer gets the link with the token. The job that sends the email
holds the email's ID and attempt count, and no variables.

If the function throws, or returns no value for a variable the email uses,
that attempt fails like a failed delivery: nothing is sent, the error is
stored on the email, and the attempt is retried. The message of an error
your function throws is stored in the email's `error` field, so keep the
secret out of it.

[docs/templates.md](https://github.com/xtr-dev/payload-mailing/blob/main/docs/templates.md#send-time-variables)
has the rules for the template, the escaping, and what the placeholder does
not protect against.

## Templates

A template has a **Name**, a unique **Slug** that your code refers to, a
**Subject**, rich-text **Content** that becomes an HTML body and a plain-text
body, and an optional list of declared **Variables**.

<p align="center"><img src="https://raw.githubusercontent.com/xtr-dev/payload-mailing/main/.github/assets/screenshots/template-editor.png" width="820" alt="A template in the admin panel: Name, Slug, a Subject containing {{siteName}} and {{firstName}}, and rich-text Content with a heading, a list and variables."></p>

Write variables as `{{ name }}` in the subject, the content and link URLs.
With LiquidJS, nested values (`{{ user.name }}`), `{% if %}`, `{% for %}` and
filters work too. A variable that was not passed renders as an empty string,
unless the template lists it under **Variables** as **Required**. Then
`sendEmail` throws. Saving a template does not check its syntax. With
`strictTemplates: true` the preview shows the error.

<p align="center"><img src="https://raw.githubusercontent.com/xtr-dev/payload-mailing/main/.github/assets/screenshots/template-preview.png" width="820" alt="The preview below the template form: the subject and HTML body rendered with the sample variables, inside a layout with a coloured header."></p>

What happens to a variable's value depends on where it lands:

| Where | What happens |
| --- | --- |
| HTML body | HTML-escaped. To insert a value as markup, write `{{ value \| raw }}` with LiquidJS, the default engine, or `{{{ value }}}` with Mustache. Use that only for values your own code produced. The `'simple'` engine always escapes, and a custom `templateRenderer` gets no escaping from the plugin; see [template engines](https://github.com/xtr-dev/payload-mailing/blob/main/docs/templates.md#template-engines). |
| Plain-text body | Inserted as is. |
| Subject | Inserted as is. Line breaks become spaces when the email is handed to the adapter, so a value cannot add headers. |
| Link URL, such as `{{link}}` | HTML-escaped. A value with the scheme `javascript:`, `data:` or `vbscript:` is refused. Other schemes are not checked. |

**A link URL from user input still needs a check of your own.** When the
content has a link to `{{link}}` and the value is `javascript:alert(1)`, the
link is rendered with `href="#"` and the error is logged. With
`strictTemplates: true`, `sendEmail` throws a `TemplateRenderError` instead
and no email is created. The same goes for `data:` and `vbscript:` URLs,
however they are capitalised or padded with whitespace. Every other URL is
used as it is, including one to a site you did not expect. Check a URL that
your code did not build before you pass it. Here `input` is such a URL and
`share` a template with that link:

```typescript
const url = new URL(input) // throws on a malformed or relative URL
if (url.protocol !== 'https:') throw new Error('Unexpected link scheme')
await sendEmail(payload, {
  template: { slug: 'share', variables: { link: url.href } },
  data: { to: 'ada@example.com' },
})
```

Do not use the exported `safeUrl(url)` for this. It returns an HTML-escaped
URL, or `#` when the scheme is not `http:`, `https:` or `mailto:`, and is
meant for an `href` in HTML that you build yourself. As a variable its result
is escaped a second time, so `&` arrives as `&amp;amp;`.

A layout wraps the rendered body of every template that uses it. The body is
placed at `{{ content }}`:

```typescript
mailingPlugin({
  // ...the options from the quick start
  layouts: {
    branded: { html: '<html><body>{{ content }}<p>Example Ltd.</p></body></html>' },
  },
  defaultLayout: 'branded', // for every template that does not choose another layout
})
```

[docs/templates.md](https://github.com/xtr-dev/payload-mailing/blob/main/docs/templates.md)
has the rest: escaping in full, `perPart` (a variable with one value for the
HTML body and another for the text body), the `formatDate` and
`formatCurrency` filters, the Mustache and custom engines, and the preview.

## Running the queue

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
again. `retryFailedEmails`, a function the package exports, releases an
email that has been `processing` for longer than `processingTimeout`
(default 15 minutes). It counts the interrupted send as a failed attempt and
queues a retry job. `retryDelay`, `retryAttempts` and `processingTimeout`
are [plugin options](#reference).

An email can also be `pending` without a job, for example when queueing the
job failed on a database without transactions. `retryFailedEmails` queues a
new job for a `pending` email that is due, has no job that can still run, and
was last written more than a minute ago. Overlapping calls queue one job.

### Recommended production setup

Run a job runner for the plugin's queue, and call `retryFailedEmails` from a
scheduled route.

```typescript
// payload.config.ts: the job runner, on a server that stays running.
// `limit` raises the 10 jobs per minute of the quick start to 100.
//   jobs: { autoRun: [{ cron: '* * * * *', queue: 'default', limit: 100 }] },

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

### Which function to call

| Call | What it does | When |
| --- | --- | --- |
| `retryFailedEmails(payload, { onlyWithAttemptsLeft: true })` | Releases emails stuck in `processing`, and queues a job for due `pending` emails that have none. Also retries `failed` emails that have attempts left, which happens only after you raise `retryAttempts`. Sends no `pending` emails itself. | On a schedule, next to a job runner, as in [Recommended production setup](#recommended-production-setup). |
| `processAllEmails(payload)` | Does what the first row does, and sends up to 50 due `pending` emails itself. An email is due when its `scheduledAt` and its retry delay have passed. | On a schedule when you have no job runner at all. The queued jobs are then never run and stay in `payload-jobs`. |
| `retryFailedEmails(payload)` | Gives up to 20 `failed` emails one more attempt, including those that used all their attempts. | By hand, after you fixed the cause, such as an outage at the mail provider. Never on a schedule: it would resend a permanently failing email on every call. |

### Delivery guarantees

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

### Throughput and priority

One `autoRun` entry runs at most `limit` jobs per tick, 10 by default, and
one job sends one email. Raise `limit`, as the production example does, or
run the cron more often. The plugin has no rate limit of its own.

`data.priority` (default `5`, `1` is the most urgent) has no effect with a
job runner, which runs jobs in the order they were queued. Only
`processAllEmails` uses it: lowest number first, oldest first among equals.

## Access and security

Both collections deny `read`, `create`, `update` and `delete` to everyone by
default, where Payload's own default would allow any logged-in user. Your
`access` functions are merged over that default per operation, so an
operation you do not mention stays denied. This only concerns the admin
panel and the REST and GraphQL APIs. `sendEmail` and the plugin's own code
use the Local API, which skips access control.

| Grant | Consequence |
| --- | --- |
| `emails.read` | Shows every email with its recipients, variables and rendered body. These often hold sign-in links, reset links and one-time codes, so a user who can read them can take over other accounts. Keep such values out of the collection with [send-time variables](#secrets-in-an-email). |
| `emails.create`, `emails.update` | Creating an `emails` document through the API queues it for sending, and so does setting one back to `pending`. Whoever has these can send mail from your domain. The addresses of such a document are checked like those given to `sendEmail`. The quick start leaves both denied. |
| `templates.read`, `templates.delete` | Shows the templates in the admin panel, and lets a user remove one. A send that names a deleted template throws. A user with `read` only gets a preview of the saved template, rendered with its saved **Sample Variables**. |
| `templates.create`, `templates.update` | Controls the wording and links of the mail you send, and allows `\| raw` on a variable. A preview of unsaved changes needs one of the two. |

A stored email is shown in a frame that runs no scripts and cannot reach the
admin panel, but the frame loads the email's remote images like a mail
client does, so the server that hosts an image sees the IP address of the
admin who opens the email, and a tracking pixel counts it as opened.

Emails are kept forever, including `variables`, `html` and `text`. Nothing
deletes them, and there is no option to skip storing. The only values that
are not stored are those of [send-time variables](#secrets-in-an-email). Delete old
emails yourself, for example from a scheduled task. This call deletes emails
that were sent or failed more than 30 days ago and leaves the others alone:

```typescript
await payload.delete({
  collection: 'emails',
  where: {
    status: { in: ['sent', 'failed'] },
    updatedAt: { less_than: new Date(Date.now() - 30 * 24 * 3600_000).toISOString() },
  },
})
```

Before passing user input as a template variable, read the table under
[Templates](#templates). The plugin only refuses a link URL whose scheme can
run script.

### Collection overrides and status hooks

`collections.emails` and `collections.templates` take a string to rename the
collection, or an object to override its config. `access` and `admin` are
merged with the plugin's values, and every other key replaces the plugin's
value. Set `fields` or `hooks` on `emails` only with the exported defaults
spread in, as in `fields: [...Emails.fields, { name: 'orderId', type: 'text' }]`.
Without the spread the hook that queues the send job is gone, and emails stay
`pending` with no error anywhere.
[The `collections` option](https://github.com/xtr-dev/payload-mailing/blob/main/docs/reference.md#the-collections-option)
has a full example, with a hook that reports failed emails.

Do not set `versions.drafts` on the emails collection: the app then fails to
start, for the reason given under [Limits](#limits). `versions` without
drafts works.

To react to a send or a failure, add your own `afterChange` hook to the
emails collection, with `Emails.hooks` spread in. It runs once when the email is created, with
status `pending`, and then for these updates:

- A delivered email: once, from `processing` to `sent`.
- A failed attempt: once, from `processing` to `pending`, or to `failed`
  after the last attempt. `doc.attempts` is one higher than
  `previousDoc.attempts`, and `doc.error` holds the send error.
- A stuck email that `retryFailedEmails` or `processAllEmails` releases: once,
  from `processing` to `pending`, or to `failed` when it has no attempts left.

It does not run when an email is claimed (`pending` to `processing`), because
that change is written straight to the database. To act once per change,
compare the two statuses:
`if (doc.status === 'failed' && previousDoc?.status !== 'failed')`.

The hook should not throw. If it throws on `sent`, `pending` or `failed`, the
plugin logs the error and records the status straight in the database, so the
email is not sent again, but on a database with transactions whatever your
hooks wrote for that change is rolled back. A failed attempt is counted in
the write that sets `pending` or `failed`, so the count and the send error
are recorded the same way.

### Preview of a stored email

An email in the admin panel has a **Preview** above its `html` field. It
shows the stored HTML body, or the `text` body when the HTML is empty, to
every user who can read the email. Nothing is rendered again: a
[send-time variable](#secrets-in-an-email) appears as its placeholder, and a
line under the preview says so. Clicking a link in the preview does nothing.

The plugin adds the preview to whatever fields the emails collection has, as
long as one of them is a top-level field named `html`. To put the same
preview on a collection of your own, for example one that keeps mail
captured in development, add the field with `emailPreviewField`:

```typescript
import type { CollectionConfig } from 'payload'

import { emailPreviewField } from '@xtr-dev/payload-mailing'

export const CapturedMail: CollectionConfig = {
  slug: 'captured-mail',
  fields: [
    { name: 'subject', type: 'text' },
    // Reads the fields `html` and `text` unless told otherwise.
    emailPreviewField({ htmlField: 'body', textField: 'plainBody' }),
    { name: 'body', type: 'textarea' },
    { name: 'plainBody', type: 'textarea' },
  ],
}
```

The field is a `ui` field named `htmlPreview` (pass `name` for another one),
so it stores nothing and needs no migration. Its component is
`@xtr-dev/payload-mailing/client#EmailPreview`, which has to be in your
import map: run `payload generate:importmap` after adding the field.

The plugin option `adminPreview: { emails: false }` removes the preview from
the emails collection, `adminPreview: { templates: false }` removes the one
on the template form, and `adminPreview: false` removes both.

## Limits

- **An email can be sent twice**, and a `sendEmail` without `req` is outside
  your transaction. See [Delivery guarantees](#delivery-guarantees) and
  [Sending from a hook](#sending-from-a-hook).
- **Changing `scheduledAt` on an existing email does not move its job.** The
  job runs at the time that was set when the email was created.
- **`sent` means the adapter accepted the message.** There is no bounce,
  delivery or open tracking.
- **Templates are not localised.** Use one template per language. The
  plugin option `locale` only affects the date and currency filters.
- **Images uploaded in the editor are left out of the email, and attachments
  are not stored.** The [recipes](https://github.com/xtr-dev/payload-mailing/blob/main/docs/recipes.md)
  show a logo in a layout and attachments added in `beforeSend`.
- **The emails collection cannot have drafts.** With `versions.drafts` on
  it, set through `collections.emails` or by another plugin, the app throws
  at startup. The claim described under [Delivery guarantees](#delivery-guarantees)
  is written straight to the database, and with drafts Payload updates a
  document from its latest version, so the next update would undo the claim
  and the email could be sent twice. `versions` without drafts works.
- **Nothing in the admin panel resends an email.** Staff with `emails.update`
  can set a `failed` email back to `pending`, which queues it again.

## Reference

The plugin options you are most likely to set are below.
[docs/reference.md](https://github.com/xtr-dev/payload-mailing/blob/main/docs/reference.md)
has all of them, every export of the package, and the less common
`sendEmail` options.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `defaultFrom` | `string` | the adapter's `defaultFromAddress` | Sender address for emails without `from`. |
| `defaultFromName` | `string` | the adapter's `defaultFromName`, when its address is used | Display name of the default sender. |
| `collections` | `{ emails?, templates? }` | `'emails'`, `'email-templates'` | Rename or override the collections. See [Collection overrides and status hooks](#collection-overrides-and-status-hooks). |
| `queue` | `string` | `'default'` | Job queue for `process-email` jobs. |
| `retryAttempts` | `number` | `3` | Total send attempts per email, the first one included. `1` means no retry, and so does `0`. |
| `retryDelay` | `number` (ms) | `300000` | Wait after a failed attempt before the next one. |
| `processingTimeout` | `number` (ms) | `900000` | How long an email may stay `processing` before `retryFailedEmails` releases it. |
| `strictTemplates` | `boolean` | `false` | With `true`, `sendEmail` throws a `TemplateRenderError` for a template that does not render. With `false` the email is sent with the broken tags visible. `false` is the default to stay compatible with earlier releases. Use `true` in a new project. |
| `layouts`, `defaultLayout` | object, `string` | none | HTML around the template body. See [Templates](#templates). |
| `adminPreview` | `boolean \| { templates?: boolean; emails?: boolean }` | `true` | The preview on the template form (`templates`) and the one on a stored email (`emails`). `false` removes both, and also the cell that shows recipients as addresses in the emails list and the `jobs` of an email from the admin panel, so the plugin then needs no import map entry. See [Preview of a stored email](#preview-of-a-stored-email). |
| `beforeSend` | `(options, email, { payload, req }) => options` | none | Changes the outgoing message right before each delivery attempt, for example to add [attachments](https://github.com/xtr-dev/payload-mailing/blob/main/docs/recipes.md#attachments). If it throws, the attempt counts as a failed send and is retried like one. |
| `resolveSendTimeVariables` | `({ email, names, payload, req }) => values` | none | Returns the values of the variables a send named in `template.sendTimeVariables`. Called on every delivery attempt. See [Secrets in an email](#secrets-in-an-email). |

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| The Mailing collections are not in the admin panel, or templates cannot be saved. | Access was not granted: `read` to see a collection, `create` and `update` to edit templates. See quick start step 2. |
| An email stays `pending`. | No job runner is running the email's queue. Check that `jobs.autoRun` names the same queue as the plugin option `queue`, that the server stays running and has handled an admin or API request since it started, and that `scheduledAt` is not in the future. The email's `jobs` field lists the job that is queued for it. An email with an `error` and a recent `lastAttemptAt` is waiting for its retry. If you override `hooks` on the emails collection, spread `Emails.hooks`. |
| An email is `sent` but nothing arrived. | Without an `email` adapter in the Payload config, Payload only logs the email. Look for `No email adapter provided` in the server log. |
| An email stays `processing`. | The process stopped during the send. Add the route from [Recommended production setup](#recommended-production-setup). |
| The app does not start: `the emails collection "emails" has drafts enabled`. | `versions.drafts` is set on the emails collection, which the plugin does not support. Remove it from `collections.emails`, or from the plugin that adds it. See [Limits](#limits). |
| The preview is missing from the template form or from an email, or the **To** or **Jobs** column of the emails list is empty, and the server log has `getFromImportMap: PayloadComponent not found in importMap`. | Run `payload generate:importmap` and restart the app. |
| The email contains a literal `{{ name }}` or `{% if %}`. | The template has a syntax error and `strictTemplates` is off. The server log has the error. |

## Upgrade notes

[UPGRADING.md](https://github.com/xtr-dev/payload-mailing/blob/main/UPGRADING.md)
says what to do for each version, with the one schema change (0.5.0). The
[changelog](https://github.com/xtr-dev/payload-mailing/blob/main/CHANGELOG.md)
lists every change. Both files are in the repository, not in the npm package.

Issues and pull requests are welcome at the
[repository](https://github.com/xtr-dev/payload-mailing). Local setup is in
[DEVELOPMENT.md](https://github.com/xtr-dev/payload-mailing/blob/main/DEVELOPMENT.md).
MIT licensed.
