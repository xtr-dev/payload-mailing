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
