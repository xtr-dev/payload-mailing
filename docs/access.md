# Access and security

Both collections deny `read`, `create`, `update` and `delete` to everyone by
default, where Payload's own default would allow any logged-in user. Your
`access` functions are merged over that default per operation, so an
operation you do not mention stays denied. This only concerns the admin
panel and the REST and GraphQL APIs. `sendEmail` and the plugin's own code
use the Local API, which skips access control.

| Grant | Consequence |
| --- | --- |
| `emails.read` | Shows every email with its recipients, variables and rendered body. These often hold sign-in links, reset links and one-time codes, so a user who can read them can take over other accounts. Keep such values out of the collection with [send-time variables](https://github.com/xtr-dev/payload-mailing/blob/main/docs/sending.md#secrets-in-an-email). |
| `emails.create`, `emails.update` | Creating an `emails` document through the API queues it for sending, and so does setting one back to `pending`. Whoever has these can send mail from your domain. The addresses of such a document are checked like those given to `sendEmail`. The quick start leaves both denied. |
| `templates.read`, `templates.delete` | Shows the templates in the admin panel, and lets a user remove one. A send that names a deleted template throws. A user with `read` only gets a preview of the saved template, rendered with its saved **Sample Variables**. |
| `templates.create`, `templates.update` | Controls the wording and links of the mail you send, and allows `\| raw` on a variable. A preview of unsaved changes needs one of the two. |

A stored email is shown in a frame that runs no scripts and cannot reach the
admin panel. The frame does load the email's remote images, as a mail
client does, so the server that hosts an image sees the IP address of the
admin who opens the email, and a tracking pixel counts it as opened.

Emails are kept forever, including `variables`, `html` and `text`. Nothing
deletes them, and there is no option to skip storing. The only values that
are not stored are those of [send-time variables](https://github.com/xtr-dev/payload-mailing/blob/main/docs/sending.md#secrets-in-an-email).

Delete old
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
[Escaping](https://github.com/xtr-dev/payload-mailing/blob/main/docs/templates.md#escaping). The plugin only refuses a link URL whose scheme can
run script.
