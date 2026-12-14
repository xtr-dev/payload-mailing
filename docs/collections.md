# Collection fields

The two collections that `@xtr-dev/payload-mailing` adds, in the admin group
**Mailing**. How to rename or extend them is under
[the `collections` option](https://github.com/xtr-dev/payload-mailing/blob/main/docs/reference.md#the-collections-option).

## `emails`

| Field | Description |
| --- | --- |
| `to`, `cc`, `bcc` | Recipient addresses, stored as arrays. Each one is a plain address such as `ada@example.com`. A comma-separated string is split into an array. The emails list shows them as `ada@example.com, bob@example.com`. |
| `from`, `fromName`, `replyTo` | Sender and reply-to. `from` and `replyTo` hold one plain address each. |
| `subject`, `html`, `text` | The rendered message. A [send-time variable](https://github.com/xtr-dev/payload-mailing/blob/main/docs/templates.md#send-time-variables) is stored as its placeholder. |
| `template`, `templateSlug` | The template the email was rendered from, if any. |
| `variables` | The variables passed to the template. A send-time variable has its placeholder as value. |
| `status` | `pending`, `processing`, `sent` or `failed`. |
| `attempts`, `lastAttemptAt`, `error` | Failed attempts so far, time of the last attempt, and the last error message. |
| `scheduledAt`, `sentAt` | Earliest send time and actual send time. |
| `priority` | `1` is the highest, default `5`. |
| `jobs` | Read-only list of the `process-email` jobs of this email, newest first. Nothing is stored: the jobs are looked up in `payload-jobs` when the email is read. See the notes under this table. |
| `htmlPreview` | Only with `adminPreview`. A `ui` field that shows the stored `html` in the admin panel. It stores nothing. |

The address fields are validated when a document is created, and on an
update when their value changes. The rule is the one `sendEmail` applies:
the `Name <address>` form and a domain without a dot, such as
`ada@localhost`, are refused with a `ValidationError`.

`jobs` lists the job of an email that waits for its `scheduledAt` or for a
retry. Payload deletes a job when it has finished, so a sent email lists none
unless your config sets `deleteJobOnComplete: false`. The lookup is one query
on `payload-jobs` for each `find` or `findByID` of emails, and none when
`select` leaves the field out. The ids are visible to everyone who can read
the email. A job is populated with `depth` only for a user who has read
access to `payload-jobs`. A `where` on the field fails with a `QueryError`
and a `sort` on it is ignored. A value written to it is ignored too, and a
job queued inside a database transaction is listed once the transaction has
committed.

In the admin panel the **Jobs** column and the **Jobs** field of an email
show the job ids. Payload's `payload-jobs` collection lets nobody read it
unless your config grants that in `jobs.jobsCollectionOverrides`. A user who
has that read access gets Payload's own relationship cell and field instead,
from which the job can be opened. With `adminPreview: false` the admin panel
does not show `jobs`, and the API still returns it.

## `email-templates`

| Field | Description |
| --- | --- |
| `name` | Label in the admin panel. |
| `slug` | Unique identifier that `sendEmail` refers to. Lowercased on save, and anything other than letters and digits becomes a dash. |
| `subject` | Subject line. May contain variables. |
| `content` | Rich-text body. |
| `variables` | Rows of `name`, `required` and `description`. A send without a required variable is rejected. |
| `layout` | Only when the `layouts` option is set. **Use default**, **None** or a layout name. |
| `sampleVariables` | Only with `adminPreview`. JSON used by the preview, never by a send. |

## Collection overrides and status hooks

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
start, for the reason given under [Limits](https://github.com/xtr-dev/payload-mailing/blob/main/docs/limits.md). `versions` without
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

## Preview of a stored email

An email in the admin panel has a **Preview** above its `html` field. It
shows the stored HTML body, or the `text` body when the HTML is empty, to
every user who can read the email. Nothing is rendered again: a
[send-time variable](https://github.com/xtr-dev/payload-mailing/blob/main/docs/sending.md#secrets-in-an-email) appears as its placeholder, and a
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
