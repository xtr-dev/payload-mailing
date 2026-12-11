# Reference

Options and exports of `@xtr-dev/payload-mailing`. Links without a file name
point into the [README](https://github.com/xtr-dev/payload-mailing#readme).

## Plugin options

All options are optional in the type. Set `defaultFrom` unless every send
passes its own `from`.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `defaultFrom` | `string` | none | Sender address for emails without `from`. |
| `defaultFromName` | `string` | none | Display name used with `defaultFrom`. |
| `collections` | `{ emails?, templates? }` | `'emails'`, `'email-templates'` | Rename or override the collections. See [below](#the-collections-option). |
| `queue` | `string` | `'default'` | Job queue for `process-email` jobs. |
| `retryAttempts` | `number` | `3` | Total send attempts per email, the first one included. `1` means no retry. `0` is treated as `3`. |
| `retryDelay` | `number` (ms) | `300000` | Wait after a failed attempt before the next one. |
| `processingTimeout` | `number` (ms) | `900000` | How long an email may stay `processing` before the sweep releases it. |
| `strictTemplates` | `boolean` | `false` | Reject a send whose template does not render, instead of sending it with the broken tags visible. Set it to `true`. |
| `templateEngine` | `'liquidjs' \| 'mustache' \| 'simple'` | `'liquidjs'` | See [template engines](https://github.com/xtr-dev/payload-mailing/blob/main/docs/templates.md#template-engines). |
| `templateRenderer` | `(template, variables) => string \| Promise<string>` | none | Custom renderer. Replaces `templateEngine`. |
| `layouts` | `{ [name]: { html: string; text?: string } }` | none | Wrappers around the template body. See [layouts](https://github.com/xtr-dev/payload-mailing/blob/main/docs/templates.md#layouts). |
| `defaultLayout` | `string` | none | Layout for templates set to **Use default**. |
| `locale` | `string` (BCP 47) | the runtime's locale | Used by `formatDate` and `formatCurrency`. Without it, `formatCurrency` and the `"long"` date format use `en-US`. |
| `currency` | `string` (ISO 4217) | `'USD'` | Used by `formatCurrency`. |
| `timeZone` | `string` (IANA) | server time zone | Used by `formatDate`. |
| `adminPreview` | `boolean` | `true` | Adds the **Sample Variables** field and the live preview to the template form. |
| `beforeSend` | `(options, email) => options` | none | Change the outgoing message. See below. |
| `resolveInternalLink` | `(fields) => string \| null \| undefined` | none | URL for a rich-text link to another document. See below. |
| `richTextEditor` | Lexical editor config | `lexicalEditor()` with default features | Editor for the template `content` field. |
| `initOrder` | `'before' \| 'after'` | `'before'` | Whether the plugin initialises before or after your own `onInit`. Keep `'before'` if your `onInit` calls `sendEmail`. |

An invalid `locale`, `currency` or `timeZone` throws when the config is built.

**`beforeSend(options, email)`** runs right before each delivery attempt.
`options` is the message handed to the email adapter (`from`, `to`, `cc`,
`bcc`, `replyTo`, `subject`, `html`, `text`), and you return the object to
send, with extra adapter fields such as `attachments` or `headers` if you
want them. It may be async. The result must still have `from`, `to`,
`subject` and `html` or `text`. If the hook throws, the attempt counts as a
failed send and is retried like one.

**`resolveInternalLink(fields)`** receives the link's fields. `fields.doc`
has `relationTo` and `value`. Handle both forms of `value`: the linked
document, or only its ID. Return an absolute URL, or `null` to send the link
text without a link. It must be synchronous.

## The `collections` option

Pass a string to rename a collection, or an object to override its config:

```typescript
collections: {
  emails: 'outbox',                              // rename
  templates: { access: { read: isStaff } },      // override
}
```

In the object form, `access` and `admin` are merged with the plugin's values.
Every other key replaces the plugin's value, and two of them break the plugin
when you set them without spreading the defaults:

- **`hooks` on `emails` removes the hook that queues the send job.** Emails
  are then created and stay `pending`, with no error anywhere.
- **`fields` replaces all of the plugin's fields.**

Spread the exported defaults to keep both:

```typescript
import { Emails, mailingPlugin } from '@xtr-dev/payload-mailing'

mailingPlugin({
  collections: {
    emails: {
      access: { read: isStaff },
      fields: [...Emails.fields, { name: 'orderId', type: 'text' }],
      hooks: {
        ...Emails.hooks,
        afterChange: [...(Emails.hooks?.afterChange ?? []), myAfterChangeHook],
      },
    },
  },
})
```

**A renamed collection cannot get access rules through this option.** The
string form takes no `access`, and a `slug` key in the object form breaks
sending, because the plugin keeps looking for `emails`. Rename with the
string form and grant access in a plugin of your own, listed after
`mailingPlugin`:

```typescript
import type { Plugin } from 'payload'

const grantOutboxAccess: Plugin = (config) => ({
  ...config,
  collections: config.collections?.map((c) =>
    c.slug === 'outbox' ? { ...c, access: { ...c.access, read: isStaff } } : c,
  ),
})
// plugins: [mailingPlugin({ collections: { emails: 'outbox' } }), grantOutboxAccess]
```

## Synchronous sends

With `processImmediately: true`, `sendEmail` runs the email's job itself and
resolves with the `sent` email. It needs no job runner for that first attempt.

If the email was created but could not be delivered, `sendEmail` throws an
`ImmediateProcessingError`. The email is not lost: it is back to `pending`
with a retry job, which does need a job runner. Catch the error where a
queued email is acceptable. `error.email` is the email document with its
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

## Exports

From `@xtr-dev/payload-mailing`:

| Export | Returns | Description |
| --- | --- | --- |
| `mailingPlugin(options)` | Payload plugin | The plugin. |
| `sendEmail(payload, options)` | `Promise<Email>` | See [Sending email](https://github.com/xtr-dev/payload-mailing#sending-email). |
| `renderTemplate(payload, slug, variables)` | `Promise<{ html, text, subject }>` | Renders a stored template without sending, layout included. Throws when the slug does not exist. Does not check required variables. |
| `processEmails(payload)` | `Promise<void>` | Releases emails stuck in `processing`, then sends up to 50 due `pending` emails. |
| `processAllEmails(payload)` | `Promise<void>` | `processEmails`, then one more attempt for `failed` emails that are below `retryAttempts`. It never retries an email that used all its attempts. For apps without a job runner. |
| `retryFailedEmails(payload, options?)` | `Promise<void>` | Releases stuck emails, then gives up to 20 `failed` emails one more attempt. `{ onlyWithAttemptsLeft: true }` skips emails that used all their attempts. |
| `getMailing(payload)` | `{ payload, config, collections, service }` | The plugin's runtime state: your options, the two collection slugs, and the service object the functions above call. Throws when the plugin is not in the config. |
| `perPart({ html, text })` | marker object | A variable with separate values for the HTML and text parts. |
| `escapeHtml(value)` | `string` | Escapes `& < > " '`. For HTML you build yourself: a `\| raw` variable or a send without a template. |
| `safeUrl(url)` | `string` | Returns the HTML-escaped URL when it is `http:`, `https:`, `mailto:` or relative, and `#` otherwise. For an `href` in HTML you build yourself, not for a template variable. |
| `ImmediateProcessingError` | class | Thrown by `processImmediately` sends. Has `email` and `jobId`. |
| `TemplateRenderError` | class | Thrown on template errors with `strictTemplates: true`. The engine's error is its `cause`. |
| `Emails`, `EmailTemplates` | collection configs | The plugin's default collections, for spreading into overrides. |

Which queue function to call is under
[Which function to call](https://github.com/xtr-dev/payload-mailing#which-function-to-call). The package also exports
its TypeScript types (`MailingPluginConfig`, `SendEmailOptions`,
`BaseEmailDocument`, `BaseEmailTemplateDocument`) and lower-level helpers such
as `MailingService` and `processEmailById`. The helpers are undocumented and
may change in any release.

`@xtr-dev/payload-mailing/tasks` exports `ScheduleEmailTask`, a Payload task
that calls `sendEmail` from a workflow. See
[docs/schedule-email-task.md](https://github.com/xtr-dev/payload-mailing/blob/main/docs/schedule-email-task.md).
The environment variable `PAYLOAD_MAILING_LOG_LEVEL` (default `info`) sets
how much the plugin logs, for example `debug` or `error`.
`PAYLOAD_TX_SILENCE_NO_TRANSACTIONS_WARNING` set to `true` or `1` silences
the warning the plugin logs at startup on a database without transactions.
