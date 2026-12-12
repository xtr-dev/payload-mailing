# Collection fields

The two collections that `@xtr-dev/payload-mailing` adds, in the admin group
**Mailing**. How to rename or extend them is under
[the `collections` option](https://github.com/xtr-dev/payload-mailing/blob/main/docs/reference.md#the-collections-option).

## `emails`

| Field | Description |
| --- | --- |
| `to`, `cc`, `bcc` | Recipient addresses, stored as arrays. |
| `from`, `fromName`, `replyTo` | Sender and reply-to. |
| `subject`, `html`, `text` | The rendered message. A [send-time variable](https://github.com/xtr-dev/payload-mailing/blob/main/docs/templates.md#send-time-variables) is stored as its placeholder. |
| `template`, `templateSlug` | The template the email was rendered from, if any. |
| `variables` | The variables passed to the template. A send-time variable has its placeholder as value. |
| `status` | `pending`, `processing`, `sent` or `failed`. |
| `attempts`, `lastAttemptAt`, `error` | Failed attempts so far, time of the last attempt, and the last error message. |
| `scheduledAt`, `sentAt` | Earliest send time and actual send time. |
| `priority` | `1` is the highest, default `5`. |
| `jobs` | Read-only list of the `process-email` jobs for this email. |
| `htmlPreview` | Only with `adminPreview`. A `ui` field that shows the stored `html` in the admin panel. It stores nothing. |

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
