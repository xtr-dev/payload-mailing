# Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| The Mailing collections are not in the admin panel, or templates cannot be saved. | Access was not granted: `read` to see a collection, `create` and `update` to edit templates. See [quick start](https://github.com/xtr-dev/payload-mailing/blob/main/docs/getting-started.md) step 2. |
| An email stays `pending`. | No job runner is running the email's queue. Check that `jobs.autoRun` names the same queue as the plugin option `queue`, that the server stays running and has handled an admin or API request since it started, and that `scheduledAt` is not in the future. The email's `jobs` field lists the job that is queued for it. An email with an `error` and a recent `lastAttemptAt` is waiting for its retry. If you override `hooks` on the emails collection, spread `Emails.hooks`. |
| An email is `sent` but nothing arrived. | Without an `email` adapter in the Payload config, Payload only logs the email. Look for `No email adapter provided` in the server log. |
| An email stays `processing`. | The process stopped during the send. Add the route from [Recommended production setup](https://github.com/xtr-dev/payload-mailing/blob/main/docs/queue.md#recommended-production-setup). |
| The app does not start: `the emails collection "emails" has drafts enabled`. | `versions.drafts` is set on the emails collection, which the plugin does not support. Remove it from `collections.emails`, or from the plugin that adds it. See [Limits](https://github.com/xtr-dev/payload-mailing/blob/main/docs/limits.md). |
| The preview is missing from the template form or from an email, or the **To** or **Jobs** column of the emails list is empty, and the server log has `getFromImportMap: PayloadComponent not found in importMap`. | Run `payload generate:importmap` and restart the app. |
| The email contains a literal `{{ name }}` or `{% if %}`. | The template has a syntax error and `strictTemplates` is off. The server log has the error. |
