# Quick start

These steps end with a sent email that you can see in the admin panel. The
commands use pnpm. With npm, use `npm install` and `npx payload`.

**1. Install** the plugin and an email adapter:

```bash
pnpm add @xtr-dev/payload-mailing @payloadcms/email-nodemailer
```

**2. Configure** the email adapter, a job runner and the plugin in your
Payload config. A job runner is whatever executes Payload's queued jobs. Here
it is `autoRun`, a cron inside the server process.

To try this without an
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

Four settings in this config are often set wrong:

- Both collections deny every operation until you grant it, so without the
  `access` entries nobody sees them in the admin panel. Sent emails contain
  sign-in links and other secrets: grant access to staff only. `sendEmail`
  needs no grant, because it uses the Local API. See
  [Access and security](https://github.com/xtr-dev/payload-mailing/blob/main/docs/access.md).
- Without `defaultFrom`, the plugin uses the adapter's default sender. An
  email with no sender at all fails with `Email from field is required`.
- Without `autoRun` or another job runner an email stays `pending`. Payload
  starts the `autoRun` cron only after an admin or API request, or when your
  app loads Payload with `cron: true` at startup. A serverless host cannot use
  `autoRun`. See
  [Recommended production setup](https://github.com/xtr-dev/payload-mailing/blob/main/docs/queue.md#recommended-production-setup).
- `strictTemplates` is `false` by default, to stay compatible with earlier
  releases. A template with a syntax error is then sent with the broken tags
  visible, and only the server log has the error.

**3. Regenerate the import map and types.** The plugin has five components
in the admin panel: a preview on the template form, a preview on a stored
email, the cell that shows the recipients in the emails list, and the cell
and the field that show the jobs of an email.

Each of them
needs an import map entry, and the types command adds `Email` and `EmailTemplate` to
your `payload-types.ts`. Run both commands after adding the plugin.

The dev server regenerates the import map only when the config changes while
it runs, not when it starts. Without the first command, the admin panel
cannot find the plugin components.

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
[Sending from a hook](https://github.com/xtr-dev/payload-mailing/blob/main/docs/sending.md#sending-from-a-hook)). For this trial, add a route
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
the admin panel starts it. In production, start it when the server starts, as
in [Start the job runner when the server starts](https://github.com/xtr-dev/payload-mailing/blob/main/docs/queue.md#start-the-job-runner-when-the-server-starts).

The recipient gets the subject `Welcome, Ada`, the
HTML body `<p>Hello Ada, your account is ready.</p>` and the same sentence as
plain text.

Before you deploy, read
[Recommended production setup](https://github.com/xtr-dev/payload-mailing/blob/main/docs/queue.md#recommended-production-setup).
