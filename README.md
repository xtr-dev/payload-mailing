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
- variable schemas per template slug in code: a send with missing or mistyped
  variables is refused, and the template editor warns about typos;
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

> Until 1.0, a minor version may contain breaking changes. See [UPGRADING.md](https://github.com/xtr-dev/payload-mailing/blob/main/UPGRADING.md).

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
  guarantee against double sends (see [Delivery guarantees](https://github.com/xtr-dev/payload-mailing/blob/main/docs/queue.md#delivery-guarantees)).
- **Template engines:** LiquidJS is the default and Mustache is an
  alternative. Both packages are installed with the plugin by default.

## Install and configure

Install the plugin and an email adapter (with npm, use `npm install`):

```bash
pnpm add @xtr-dev/payload-mailing @payloadcms/email-nodemailer
```

Then add the email adapter, a job runner and the plugin to your Payload
config. A job runner is whatever executes Payload's queued jobs. Here it is
`autoRun`, a cron inside the server process.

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

With this config, `sendEmail` stores an email as `pending`, and within a
minute the cron sends it and marks it `sent` in **Mailing → Emails**. Payload
starts the cron at the first admin or API request after a restart. To start it
with the server, load Payload with `cron: true` from `instrumentation.ts`, as in
[Start the job runner when the server starts](https://github.com/xtr-dev/payload-mailing/blob/main/docs/queue.md#start-the-job-runner-when-the-server-starts). Users
who pass `isStaff` can read emails and manage templates, and every other
operation on the two collections stays denied.

Before the first run,
regenerate the import map and types, and create a migration if you use them. The [quick start](https://github.com/xtr-dev/payload-mailing/blob/main/docs/getting-started.md) walks
through all of it up to a sent email, including four settings in this
config that are often set wrong. Before you deploy, read
[Recommended production setup](https://github.com/xtr-dev/payload-mailing/blob/main/docs/queue.md#recommended-production-setup).

## Live demo

[Kiln](https://kiln.xtr.dev/) is a demo site for a made-up ceramics studio, built on Payload with this plugin and five other xtr-dev plugins. It sends a booking confirmation, a class reminder the day before a workshop, a welcome email, a scheduled monthly newsletter and shop order emails from templates.

The site sends no real mail: every email is captured and shown on [/mailbox](https://kiln.xtr.dev/mailbox), where a signed-in member reads the ones addressed to them ([/login](https://kiln.xtr.dev/login) has a demo account picker). [/showcase#mailing](https://kiln.xtr.dev/showcase#mailing) shows the templates, and the plugin is configured in [`src/plugins/mailing.ts`](https://github.com/xtr-dev/payload-showcase/blob/main/src/plugins/mailing.ts).

## Limits

- It is not a newsletter tool: no subscriber lists, unsubscribe handling,
  rate limiting, or bounce and open tracking.
- An email can be sent twice when the process stops during a send, and
  `sent` means the email
  adapter accepted the message.
- Templates are not localised, and the emails collection cannot have drafts.

The full list is in [Limits](https://github.com/xtr-dev/payload-mailing/blob/main/docs/limits.md).

## Documentation

The full manual is at [plugins.xtr.dev/mailing](https://plugins.xtr.dev/mailing/).
Its pages are also in [`docs/`](https://github.com/xtr-dev/payload-mailing/tree/main/docs):

- [Quick start](https://github.com/xtr-dev/payload-mailing/blob/main/docs/getting-started.md): from install to a sent email, step by step.
- [Sending email](https://github.com/xtr-dev/payload-mailing/blob/main/docs/sending.md): `sendEmail` options, errors, sending from a hook, and keeping secrets out of stored emails.
- [Templates](https://github.com/xtr-dev/payload-mailing/blob/main/docs/templates.md): variables, escaping, links, filters, engines, layouts and the preview.
- [Running the queue](https://github.com/xtr-dev/payload-mailing/blob/main/docs/queue.md): statuses and retries, the production setup, delivery guarantees and throughput.
- [Access and security](https://github.com/xtr-dev/payload-mailing/blob/main/docs/access.md): what each access grant allows, and how long emails are kept.
- [Collection fields](https://github.com/xtr-dev/payload-mailing/blob/main/docs/collections.md): the fields of both collections, status hooks and the preview of a stored email.
- [Reference](https://github.com/xtr-dev/payload-mailing/blob/main/docs/reference.md): every plugin option and export.
- [Recipes](https://github.com/xtr-dev/payload-mailing/blob/main/docs/recipes.md): Payload's own auth emails, attachments, and images.
- [`ScheduleEmailTask`](https://github.com/xtr-dev/payload-mailing/blob/main/docs/schedule-email-task.md): a Payload task that calls `sendEmail` from a workflow.
- [Limits](https://github.com/xtr-dev/payload-mailing/blob/main/docs/limits.md) and [Troubleshooting](https://github.com/xtr-dev/payload-mailing/blob/main/docs/troubleshooting.md).

## Works with

- [`@xtr-dev/payload-automation`](https://plugins.xtr.dev/automation/): add [`ScheduleEmailTask`](https://github.com/xtr-dev/payload-mailing/blob/main/docs/schedule-email-task.md) to its steps, and a workflow can send an email as one of its steps.
- [`@xtr-dev/payload-billing`](https://plugins.xtr.dev/billing/): its invoice PDF can be attached to an email in this plugin's `beforeSend` hook, see [Attach the PDF to an email](https://github.com/xtr-dev/payload-billing/blob/main/docs/invoice-pdf.md#attach-the-pdf-to-an-email).
- [`@xtr-dev/payload-tx`](https://plugins.xtr.dev/tx/) is installed with this plugin and handles its database transactions.

All xtr-dev plugins are listed on [plugins.xtr.dev](https://plugins.xtr.dev/).

## Upgrade notes

[UPGRADING.md](https://github.com/xtr-dev/payload-mailing/blob/main/UPGRADING.md)
says what to do for each version, including the two schema changes (0.5.0
and 0.14.0). The
[changelog](https://github.com/xtr-dev/payload-mailing/blob/main/CHANGELOG.md)
lists every change. Both files are in the repository, not in the npm package.

Issues and pull requests are welcome at the
[repository](https://github.com/xtr-dev/payload-mailing). Local setup is in
[DEVELOPMENT.md](https://github.com/xtr-dev/payload-mailing/blob/main/DEVELOPMENT.md).
MIT licensed.
