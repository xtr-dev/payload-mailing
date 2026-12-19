# Reference

Options and exports of `@xtr-dev/payload-mailing`.

## Plugin options

All options are optional. Without `defaultFrom`, an email that sets no `from`
is sent from the email adapter's default sender.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `defaultFrom` | `string` | the adapter's `defaultFromAddress` | Sender address for emails without `from`. |
| `defaultFromName` | `string` | the adapter's `defaultFromName`, when its address is used | Display name of the default sender. |
| `collections` | `{ emails?, templates? }` | `'emails'`, `'email-templates'` | Rename or override the collections. See [below](#the-collections-option). |
| `queue` | `string` | `'default'` | Job queue for `process-email` jobs. |
| `retryAttempts` | `number` | `3` | Total send attempts per email, the first one included. `1` means no retry, and so does `0`. |
| `retryDelay` | `number` (ms) | `300000` | Wait after a failed attempt before the next one. |
| `processingTimeout` | `number` (ms) | `900000` | How long an email may stay `processing` before `retryFailedEmails` releases it. |
| `strictTemplates` | `boolean` | `false` | Reject a send whose template does not render, instead of sending it with the broken tags visible. `false` is the default to stay compatible with earlier releases. Use `true` in a new project. |
| `templateEngine` | `'liquidjs' \| 'mustache' \| 'simple'` | `'liquidjs'` | See [template engines](https://github.com/xtr-dev/payload-mailing/blob/main/docs/templates.md#template-engines). |
| `templateRenderer` | `(template, variables) => string \| Promise<string>` | none | Custom renderer. Replaces `templateEngine`. |
| `templates` | `{ [slug]: { variables } }` | none | The variables your code passes for each template slug. Sends are checked against them, and the template editor warns about mismatches. See [Variables from code](https://github.com/xtr-dev/payload-mailing/blob/main/docs/templates.md#variables-from-code). |
| `templateSchemaWarnings` | `'warn' \| 'block'` | `'warn'` | What a save does when the template does not match its schema from `templates`. `'block'` refuses the save. |
| `layouts` | `{ [name]: { html: string; text?: string } }` | none | Wrappers around the template body. See [layouts](https://github.com/xtr-dev/payload-mailing/blob/main/docs/templates.md#layouts). |
| `defaultLayout` | `string` | none | Layout for templates set to **Use default**. |
| `locale` | `string` (BCP 47) | the runtime's locale | Used by `formatDate` and `formatCurrency`. Without it, `formatCurrency` and the `"long"` date format use `en-US`. |
| `currency` | `string` (ISO 4217) | `'USD'` | Used by `formatCurrency`. |
| `timeZone` | `string` (IANA) | server time zone | Used by `formatDate`. |
| `adminPreview` | `boolean \| { templates?: boolean; emails?: boolean }` | `true` | `templates` adds the **Sample Variables** field and the live preview to the template form. `emails` adds the [preview of a stored email](https://github.com/xtr-dev/payload-mailing/blob/main/docs/collections.md#preview-of-a-stored-email). `false` removes both, and the plugin's other admin components with them, so that the plugin needs no import map entry: the emails list then prints `to`, `cc` and `bcc` as JSON arrays, and the admin panel does not show the [`jobs`](https://github.com/xtr-dev/payload-mailing/blob/main/docs/collections.md#emails) of an email. |
| `beforeSend` | `(options, email, { payload, req }) => options` | none | Change the outgoing message. See below. |
| `resolveSendTimeVariables` | `({ email, names, payload, req }) => values` | none | Values for variables that are not stored. See below. |
| `resolveInternalLink` | `(fields) => string \| null \| undefined` | none | URL for a rich-text link to another document. See below. |
| `richTextEditor` | Lexical editor config | `lexicalEditor()` with default features | Editor for the template `content` field. |
| `jobPolling` | `{ initialDelay?, maxAttempts?, maxBackoffDelay?, maxTotalTime? }` | none | Deprecated. Has no effect, and is removed in a later release. |
| `initOrder` | `'before' \| 'after'` | `'before'` | Whether the plugin initialises before or after your own `onInit`. Keep `'before'` if your `onInit` calls `sendEmail`. |

An invalid `locale`, `currency` or `timeZone` throws when the config is built.

**`beforeSend(options, email, { payload, req })`** runs right before each
delivery attempt. `options` is the message handed to the email adapter
(`from`, `to`, `cc`, `bcc`, `replyTo`, `subject`, `html`, `text`), with its
send-time variables already filled in. `email` is the stored document, read
with `depth: 1`, which still has the placeholders.

You return the object to
send, with extra adapter fields such as `attachments` or `headers` if you
want them. What you return is sent and not stored. It may be async. The
result must still have `from`, `to`, `subject` and `html` or `text`.

If the
hook throws, the attempt counts as a failed send and is retried like one.
`req` is the request of the job run that sends the email. It is `undefined`
when `processEmails`, `processAllEmails` or `retryFailedEmails` sends it.

**`resolveSendTimeVariables({ email, names, payload, req })`** returns an
object with a value for each name in `names`, the
[send-time variables](https://github.com/xtr-dev/payload-mailing/blob/main/docs/templates.md#send-time-variables)
the email uses. It runs on every delivery attempt, before `beforeSend`, and
only for emails that have such variables. It may be async. `email` and `req`
are the same as for `beforeSend`.

A value is a non-empty string, a number or
a boolean. If the function throws, or a value is missing, `null`, `''` or of
another type, the attempt counts as a failed send and is retried like one.

**`resolveInternalLink(fields)`** receives the link's fields. `fields.doc`
has `relationTo` and `value`. Handle both forms of `value`: the linked
document, or only its ID. Return an absolute URL, or `null` to send the link
text without a link.

The function must be synchronous.

## The `collections` option

Pass a string to rename a collection, or an object to override its config:

```typescript
collections: {
  emails: 'outbox',                              // rename
  templates: { access: { read: isStaff } },      // override
}
```

In the object form, `access` and `admin` are merged with the plugin's values.
Every other key replaces the plugin's value, and three of them break the
plugin. The first two do so when you set them without spreading the defaults:

- **`hooks` on `emails` removes the hook that queues the send job.** Emails
  are then created and stay `pending`, with no error anywhere.
- **`fields` replaces all of the plugin's fields.**
- **`versions.drafts` on `emails` stops the app at startup**, with an error
  that names the collection. The plugin claims an email for a send attempt
  with a write straight to the database. With drafts, Payload updates a
  document from its latest version, which that write does not change, so the
  next update would undo the claim and a second run could send the email
  again.

  The same error is thrown when another plugin adds drafts to the
  collection, except on Postgres, where the database refuses the schema
  first (`enum_emails_status`). `versions` without drafts works.

Spread the exported defaults to keep the plugin's hooks and fields:

```typescript
import { Emails, mailingPlugin } from '@xtr-dev/payload-mailing'
import type { CollectionAfterChangeHook } from 'payload'

// Runs after every write to an email and reports one that just failed for
// good. It should not throw: see the section linked below.
const reportFailure: CollectionAfterChangeHook = ({ doc, previousDoc, req }) => {
  if (doc.status === 'failed' && previousDoc?.status !== 'failed') {
    req.payload.logger.error(`Email ${doc.id} to ${doc.to.join(', ')} failed: ${doc.error}`)
  }
}

mailingPlugin({
  collections: {
    emails: {
      access: { read: isStaff }, // isStaff: your own access function
      fields: [...Emails.fields, { name: 'orderId', type: 'text' }],
      hooks: {
        ...Emails.hooks,
        afterChange: [...(Emails.hooks?.afterChange ?? []), reportFailure],
      },
    },
  },
})
```

When your hook runs, and when it does not, is under
[Collection overrides and status hooks](https://github.com/xtr-dev/payload-mailing/blob/main/docs/collections.md#collection-overrides-and-status-hooks).

**To rename a collection and override it at once**, give the object a `slug`.
The plugin registers the collection under that slug and uses it for every
read and write:

```typescript
mailingPlugin({ collections: { emails: { slug: 'outbox', access: { read: isStaff } } } })
```

## Less common `sendEmail` options

`template.sendTimeVariables` (`string[]`) names the template variables whose
values are supplied by `resolveSendTimeVariables` when the email is sent and
are never stored. See
[send-time variables](https://github.com/xtr-dev/payload-mailing/blob/main/docs/templates.md#send-time-variables).

`collectionSlug` (`string`, default: the configured emails collection) is the
collection the email is created in. Leave it out unless you keep a second
collection with the plugin's `Emails.fields` and `Emails.hooks`.

`data.priority` (`number`, default `5`, `1` is the most urgent) is described
under [Throughput and priority](https://github.com/xtr-dev/payload-mailing/blob/main/docs/queue.md#throughput-and-priority).

When `sendEmail` is given a `req` that is in a transaction and the job cannot
be queued, the write of the email fails, because the database has given up
the transaction by then. Without a transaction that failure is only logged:
the email is stored `pending` without a job. The next `retryFailedEmails`
call that runs more than a minute later queues a new job for it, and
`processAllEmails` sends it itself.

## Synchronous sends

With `processImmediately: true`, `sendEmail` runs the email's job itself and
resolves with the `sent` email. It needs no job runner for that first attempt.

If the email was created but could not be delivered, `sendEmail` throws an
`ImmediateProcessingError`. The email is not lost: it is back to `pending`
with a retry job, which does need a job runner. Catch the error where a
queued email is acceptable.

`error.email` is the email document with its
current `status` and `error`. When the failed attempt was the only one
allowed (`retryAttempts: 1`), that status is `failed` and nothing retries it.
An email with a future `scheduledAt` is not sent early and does not throw.

```typescript
import { ImmediateProcessingError, sendEmail } from '@xtr-dev/payload-mailing'

try {
  await sendEmail(payload, { template: { slug: 'invite' }, data: { to }, processImmediately: true })
} catch (error) {
  if (!(error instanceof ImmediateProcessingError)) throw error
  // Stored and queued for a retry: treat it as accepted, or report error.email.error.
}
```

Together with `req`, what happens depends on the request's transaction:

| The request | What `sendEmail` does |
| --- | --- |
| is in an open transaction | Resolves with the `pending` email. The send runs right after the commit, in the same process, and the operation that owns the transaction returns once it has been tried. On a rollback nothing is sent. A failed delivery is logged and retried, not thrown. |
| is in no transaction, or the database has none | Sends before returning, as without `req`. |
| still names a transaction that has already ended | Resolves with the `pending` email and logs a warning. The email is not sent in this process. If it was stored, its queued job sends it, which needs a job runner. This happens when a request is kept and used after its operation finished. |

The send after the commit is held in memory. If the process stops between the
commit and the send, the email is `pending` with its job, and a job runner
sends it.

## Jobs

A `process-email` job sends only the attempt it was queued for. Its input
holds the email's ID and the `attempts` count the email had when the job was
queued, and the job does nothing when the count has changed since. So when
`processEmails` makes an attempt while a job for the same email is still
waiting, that job does not retry the email before `retryDelay` has passed.

A
`process-email` job that you queue yourself with only `emailId` in its input
sends the email whenever it is `pending`.

Payload's own endpoint, `GET /api/payload-jobs/run?queue=default`, runs the
jobs but does not release emails stuck in `processing`. It only accepts a
logged-in user, unless `jobs.access.run` in your Payload config returns
`true` for the request.

## Exports

From `@xtr-dev/payload-mailing`:

| Export | Returns | Description |
| --- | --- | --- |
| `mailingPlugin(options)` | Payload plugin | The plugin. |
| `sendEmail(payload, options)` | `Promise<Email>` | See [Sending email](https://github.com/xtr-dev/payload-mailing/blob/main/docs/sending.md). |
| `renderTemplate(payload, slug, variables)` | `Promise<{ html, text, subject }>` | Renders a stored template without sending, layout included. Throws when the slug does not exist. Does not check required variables or the schema from `templates`. |
| `processEmails(payload)` | `Promise<void>` | Releases emails stuck in `processing`, then sends up to 50 due `pending` emails. |
| `processAllEmails(payload)` | `Promise<void>` | `processEmails`, then one more attempt for `failed` emails that are below `retryAttempts`. It never retries an email that used all its attempts. For apps without a job runner. |
| `retryFailedEmails(payload, options?)` | `Promise<void>` | Releases stuck emails, queues a job for up to 50 due `pending` emails that have none, then gives up to 20 `failed` emails one more attempt. `{ onlyWithAttemptsLeft: true }` skips emails that used all their attempts. |
| `getMailing(payload)` | `{ payload, config, collections, service }` | The plugin's runtime state: your options, the two collection slugs, and the service object the functions above call. Throws when the plugin is not in the config. |
| `perPart({ html, text })` | marker object | A variable with separate values for the HTML and text parts. |
| `escapeHtml(value)` | `string` | Escapes `& < > " '`. For HTML you build yourself: a `\| raw` variable or a send without a template. |
| `safeUrl(url)` | `string` | Returns the HTML-escaped URL when it is `http:`, `https:`, `mailto:` or relative, and `#` otherwise. For an `href` in HTML you build yourself, not for a template variable. |
| `ImmediateProcessingError` | class | Thrown by `processImmediately` sends. Has `email` and `jobId`. |
| `defineTemplates(schemas)` | the same object | Keeps the literal types of the `templates` option for `createMailer`. |
| `createMailer(schemas)` | `{ sendEmail, templates }` | A `sendEmail` whose slug and variables TypeScript checks against the schemas. See [Typed sends](https://github.com/xtr-dev/payload-mailing/blob/main/docs/templates.md#typed-sends). |
| `TemplateVariablesError` | class | Thrown by `sendEmail` when the variables do not match the schema of the slug. Has `templateSlug` and `problems`. |
| `checkTemplateVariables(schema, variables)` | `string[]` | The problems `sendEmail` would report for these variables, without sending. |
| `TemplateRenderError` | class | Thrown on template errors with `strictTemplates: true`. The engine's error is its `cause`. |
| `Emails`, `EmailTemplates` | collection configs | The plugin's default collections, for spreading into overrides. |
| `emailPreviewField(options?)` | `ui` field | The [preview of a stored email](https://github.com/xtr-dev/payload-mailing/blob/main/docs/collections.md#preview-of-a-stored-email) for a collection of your own. Options: `htmlField` (default `html`), `textField` (default `text`) and `name` (default `htmlPreview`). |

Which queue function to call is under
[Which function to call](https://github.com/xtr-dev/payload-mailing/blob/main/docs/queue.md#which-function-to-call). The package also exports
its TypeScript types (`MailingPluginConfig`, `SendEmailOptions`,
`BaseEmailDocument`, `BaseEmailTemplateDocument`, `BeforeSendHook`,
`SendTimeVariablesResolver`, `TemplateSchemas`, `TemplateVariableSchema`,
`TemplateVariablesOf`) and lower-level helpers: `MailingService`, `processEmailById`,
`processJobById`, `ensureEmailJob`, `mailingJobs`,
`createEmailTemplatesCollection`, `parseAndValidateEmails`,
`sanitizeDisplayName`, `sanitizeFromName` and `isPerPartValue`. The helpers are undocumented and
may change in any release.

`@xtr-dev/payload-mailing/client` exports the six admin components:
`TemplatePreview`, `EmailPreview`, `AddressListCell`, the list cell that
shows `to`, `cc` and `bcc` as addresses, `EmailJobsCell` and
`EmailJobsField`, the list cell and the form field of an email's `jobs`, and
`TemplateVariableSchema`, the **Variables from code** panel of the template
form.
The plugin refers to them by their
import map paths, such as `@xtr-dev/payload-mailing/client#TemplatePreview`,
so you do not import them yourself.

`@xtr-dev/payload-mailing/tasks` exports `ScheduleEmailTask`, a Payload task
that calls `sendEmail` from a workflow. See
[docs/schedule-email-task.md](https://github.com/xtr-dev/payload-mailing/blob/main/docs/schedule-email-task.md).

The environment variable `PAYLOAD_MAILING_LOG_LEVEL` (default `info`) sets
how much the plugin logs, for example `debug` or `error`.
`PAYLOAD_TX_SILENCE_NO_TRANSACTIONS_WARNING` set to `true` or `1` silences
the warning the plugin logs at startup on a database without transactions.
