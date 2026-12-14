# Upgrading

What to do when moving between versions of `@xtr-dev/payload-mailing`, newest
first. The [changelog](https://github.com/xtr-dev/payload-mailing/blob/main/CHANGELOG.md)
lists every change. Until 1.0, a minor version can contain breaking changes.

Two versions change the database schema: 0.5.0 and 0.14.0. A schema change
needs a migration on Postgres and SQLite: run `payload migrate:create`, review
the file, then `payload migrate`. In development with schema push, Payload
applies the change on the next start. MongoDB needs nothing.

## Unreleased

### Security: templates can no longer read files on the server

Since 0.0.12, the first release with LiquidJS, a template could load a file
from the server's working directory with `{% render 'file' %}`,
`{% include 'file' %}` or `{% layout 'file' %}`. Anyone who could edit a
template could put the content of a file such as `.env` into the preview or
into a sent email. LiquidJS now has no file access, and the three tags fail
with `The {% render %} tag is not available in email templates`.

What you see: a template that uses one of these tags renders the tag as
typed, and the error is logged. With `strictTemplates: true`, `sendEmail`
throws a `TemplateRenderError` and the preview shows the error.

What to do: upgrade. Templates that used these tags on purpose have to put
the shared text in a [layout](https://github.com/xtr-dev/payload-mailing/blob/main/docs/templates.md#layouts)
or a variable instead. Check your templates for the three tags if editors
you do not fully trust can edit them.

### New: variable schemas per template slug

The new `templates` option describes the variables your code passes for each
template slug. Nothing changes until you set it. See
[Variables from code](https://github.com/xtr-dev/payload-mailing/blob/main/docs/templates.md#variables-from-code).

What changes for a slug you add to `templates`:

- `sendEmail` refuses a send with a missing required variable or a value of
  the wrong type, with a `TemplateVariablesError`. Check that your sends of
  that slug pass what the schema says before you deploy.
- The **Required** flags in the template's **Variables** list are no longer
  checked for that slug. The list becomes read-only in the admin panel, and
  changes to it through the API are ignored. Move any required variable from
  the list into the schema.
- With `templateSchemaWarnings: 'block'`, a template of that slug that uses a
  variable the schema does not provide, or does not use a required one,
  cannot be saved. Check your existing templates in the editor first.

The template form gets a new component from the import map,
`@xtr-dev/payload-mailing/client#TemplateVariableSchema`. Run
`payload generate:importmap` after the upgrade. With `adminPreview: false` it
is not used. The database schema does not change.

## To 0.15.0

### Breaking: Node.js 18 and 20 are no longer supported

`engines.node` was `^18.20.2 || >=20.9.0` and is now `^22.23.5 || ^24.22.3 ||
>=26.13.1`: Node.js 22 from 22.23.5, Node.js 24 from 24.22.3, or 26.13.1 and
newer. It is the range Payload 3.96.0 declares, the version the plugin's tests
run on. This affects you if your project runs on Node.js 18 or 20, or on an
older release of 22 or 24 (`node --version` shows it).

What you see: on a Node.js outside the range, npm prints `npm warn EBADENGINE
Unsupported engine` for the package and installs it anyway, and pnpm installs
it without a message. With `engine-strict` set, both refuse to install: npm
with `EBADENGINE`, pnpm with `ERR_PNPM_UNSUPPORTED_ENGINE`. No code was
changed for this, so nothing new fails at run time.

What to do: move the project to a Node.js release in the range. If you cannot
yet, stay on 0.14.1, the last version that declares the old range.

Why: the plugin is developed and tested against Payload 3.96.0, which needs
this range itself, and no CI job runs the plugin on Node.js 18 or 20. The old
range promised versions that nothing checked.

For an older Payload this is stricter than Payload's own requirement. The
plugin still accepts `payload` `^3.37.0`, and Payload up to 3.90 declares
`^18.20.2 || >=20.9.0` (3.91: `>=20.18.1`; 3.92 and 3.93: `^22.23.4 ||
>=24.22.1`). A project on such a Payload and on Node.js 20 satisfies Payload
but not this package, and gets the engines message above from the plugin
alone.

## To 0.14.0

Schema change on Postgres and SQLite: the `emails_rels` table loses its
`payload_jobs_id` column, or is dropped. The section on the `jobs` field
says which.

What to run after upgrading:

1. `payload generate:importmap`, for three new admin components. Skip it if
   your config has `adminPreview: false`.
2. `payload generate:types`. Only doc comments in the `Email` type change.
3. On Postgres and SQLite with migrations, `payload migrate:create` and
   `payload migrate`, before or after the new version is deployed.

### Regenerate the import map for the emails list and the `jobs` field

The plugin has three new client components, and each has to be in your
import map. Run `payload generate:importmap` after upgrading.

| Import map entry | Where it is used |
| --- | --- |
| `@xtr-dev/payload-mailing/client#AddressListCell` | The list cell of `to`, `cc` and `bcc`. The emails list printed **To** as a JSON array, `["ada@example.com"]`, and now shows `ada@example.com, bob@example.com`. |
| `@xtr-dev/payload-mailing/client#EmailJobsCell` | The list cell of `jobs`. |
| `@xtr-dev/payload-mailing/client#EmailJobsField` | The `jobs` field on the page of an email. |

The section on the `jobs` field says what the two `jobs` components show.

If you do not regenerate the import map, the app starts and everything else
works, but the **To** and **Jobs** columns are empty, the page of an email
has no **Jobs** field, and each time one of those pages is opened the server
logs `getFromImportMap: PayloadComponent not found in importMap`.

With `adminPreview: false` the plugin sets none of the three, so an app that
has that setting needs no new import map entry. The emails list then keeps
the JSON in **To**, and the admin panel does not show `jobs` at all: no
column, and no field on the page of an email. The API returns `jobs` as it
does without the setting. `adminPreview: { emails: false }` and
`{ templates: false }` keep all three components.

In a field list of your own (`collections.emails.fields`):

- The address cell goes on a top-level text field with `hasMany` named `to`,
  `cc` or `bcc` that has no `admin.components.Cell` of its own.
- The two `jobs` components go on a top-level field named `jobs` that is a
  virtual relationship to `payload-jobs`, which it is when you copied the
  plugin's field. A `Cell` or `Field` component that you set on it stays.
  With `adminPreview: false` the plugin sets `admin.disabled: true` on that
  field, unless you set `admin.disabled` yourself.

### The `jobs` field of an email is looked up, not stored

`jobs` on the emails collection was a stored relationship to `payload-jobs`
that the plugin never wrote, so it was empty on every email. It is now a
virtual field.

Each time an email is read, the plugin looks up the
`process-email` jobs whose `input.emailId` is that email and returns their
ids, newest first. An email that waits for its `scheduledAt` or for a retry
lists its job. An email that was sent lists none, because Payload deletes a
job that has finished, unless your config sets `deleteJobOnComplete: false`.

What happens to your database:

| Database | Change |
| --- | --- |
| Postgres, SQLite | `jobs` was the only relationship of the collection stored in the table `emails_rels` (`<slug>_rels` for a renamed collection). If you added no such relationship yourself, the migration drops the table: on Postgres it is `DROP TABLE "emails_rels" CASCADE;`. Otherwise it drops the column `payload_jobs_id` with its index and foreign key. Create and run the migration as described at the top of this page. The plugin never wrote rows there, so data is lost only if your own code wrote `jobs`. |
| MongoDB | Nothing to run. A `jobs` value that a stored document still holds stays there and is ignored. |

The new version does not read or write that table or column, and works the
same while they are still in the database. You can therefore deploy the new
version first and run the migration afterwards, or the other way round.

What happens to your code:

- Code that read `email.jobs` keeps working and now gets the jobs. The type
  is unchanged: ids at `depth: 0`, job documents with `depth`.
- A value written to `jobs` is ignored, in `payload.create`, `payload.update`
  and through the API. 0.13.0 named
  `payload.update({ collection: 'emails', id, data: { jobs } })` as the
  replacement for `updateEmailJobRelationship`. Remove such calls.
- A `where` on `jobs` now fails with a `QueryError`, and a `sort` on it is
  ignored. Query `payload-jobs` on `input.emailId` instead.
- `jobs` is no longer in the collection's `defaultPopulate`, so an email that
  is populated into another document comes without it.

What a read costs: one query on `payload-jobs` for each `find`, whatever the
number of emails on the page, and one for each `findByID`. The document that
a create or an update returns is read too. A read that leaves the field out
with `select` runs no query.

A lookup reads at most the 500 newest jobs of
the emails on the page. Until a lookup has found a job since the app started,
one that finds none runs a second query that reads the 100 newest
`process-email` jobs, in case the database cannot filter on a job's input.

The ids are visible to everyone who can read the email. A job is populated
(with `depth`) only for a user who has read access to `payload-jobs`.

In the admin panel, what a user sees depends on that same read access.
Payload's `payload-jobs` collection lets nobody read it, an admin included,
unless your config grants it in `jobs.jobsCollectionOverrides`.

| The user | **Jobs** column of the emails list | **Jobs** field on the page of an email |
| --- | --- | --- |
| cannot read `payload-jobs` (every user, by default) | The job ids, such as `12` | A read-only text input with the job ids |
| can read `payload-jobs` | Payload's relationship cell: the job's title, which is its id unless you gave the jobs collection another `useAsTitle` | Payload's relationship field, from which the job can be opened |

You do not have to grant read access to `payload-jobs` for the admin panel
to work, and the plugin does not grant it. Grant it if your admins should be
able to open a job from its email:

```ts
jobs: {
  jobsCollectionOverrides: ({ defaultJobsCollection }) => ({
    ...defaultJobsCollection,
    access: {
      ...defaultJobsCollection.access,
      // Replace with your own rule for who may read jobs.
      read: ({ req }) => Boolean(req.user),
    },
  }),
},
```

A job that was queued inside a database transaction appears once the
transaction has committed.

### An emails document created or changed without `sendEmail` has its addresses checked

Until now only `sendEmail` checked addresses. A document created through
REST, GraphQL, the admin form or `payload.create` was queued and sent with
whatever it held. The emails collection now validates `to`, `cc`, `bcc`,
`from` and `replyTo` with the rule `sendEmail` uses: a plain address such as
`ada@example.com`. Such a create or update now fails with a `ValidationError`
(status 400 over the API) when a field holds:

- the `Name <address>` form, such as `Ada <ada@example.com>`
- a domain without a dot, such as `ada@localhost`
- anything else that is not an address

If your code creates emails with a display name in an address, pass the bare
address. For the sender, put the name in `fromName`. There is no field for a
recipient's name.

A comma-separated string given for `to`, `cc` or `bcc` is split into a list,
as `sendEmail` does with it. Before, Postgres and SQLite stored an empty
list for such a string, and MongoDB stored the whole string as one
recipient. `from` and `replyTo` take one address each.

Nothing changes for `sendEmail`, the `schedule-email` task and the plugin's
retries. Emails that are already stored are not checked again: the check
runs on a create, and on an update only for an address field whose value
changes. A stored email with a `Name <address>` recipient is still sent, and
you can still set it back to `pending`.

If you replace the collection's fields with `collections.emails.fields`,
your fields have no such check unless you take them from `Emails.fields`.

## To 0.13.0

No schema change.

### Five leftover exports are removed

The package no longer exports the names below. An import of one of them fails
to compile, or fails at start-up in JavaScript. If you import none of them,
there is nothing to do.

| Removed | Use instead |
| --- | --- |
| `mailingPluginDefault` | `mailingPlugin`. It was a second name for the same function. |
| `sendEmailDefault` | `sendEmail`. It was a second name for the same function. |
| `findExistingJobs(payload, emailId)` | Query the jobs yourself, as shown under this table. To make sure an email has a job, call `ensureEmailJob(payload, emailId)`: it returns the ids of the jobs that can still run and queues one only when there is none. |
| `updateEmailJobRelationship(payload, emailId, jobIds)` | `payload.update({ collection: 'emails', id: emailId, data: { jobs: jobIds } })`. The plugin never called this function and does not fill the `jobs` field. |
| `QueuedEmail` (type) | `BaseEmailDocument`, the type `sendEmail` and the hooks use for a stored email, or the `Email` type Payload generates for your app. |

`findExistingJobs` returned the `process-email` jobs of one email that were
not finished. The email id is inside the job's `input`, which not every
database can filter on, so filter on the task and compare the id in code:

```ts
const { docs } = await payload.find({
  collection: 'payload-jobs',
  depth: 0,
  limit: 100,
  sort: '-createdAt',
  where: {
    and: [
      { taskSlug: { equals: 'process-email' } },
      { completedAt: { exists: false } },
      { hasError: { not_equals: true } },
    ],
  },
})
const jobsOfEmail = docs.filter(
  (job) => String((job.input as { emailId?: string } | null)?.emailId) === String(emailId),
)
```

## To 0.12.0

No schema change.

### Regenerate the import map for the stored-email preview

The emails collection gets a `ui` field named `htmlPreview`, placed above
`html`, that shows the stored HTML body of an email in the admin panel. Its
client component, `@xtr-dev/payload-mailing/client#EmailPreview`, has to be
in your import map. Run `payload generate:importmap` after upgrading.

If you do not, the app starts and everything else works, but the preview is
missing from the email form, and each time an email is opened the server
logs `getFromImportMap: PayloadComponent not found in importMap` with the
key `@xtr-dev/payload-mailing/client#EmailPreview`.

The field is also added when you set `collections.emails.fields` yourself,
provided the list has a top-level field named `html` and no field named
`htmlPreview`. A `ui` field stores nothing, so there is no migration.

To leave the preview out, set `adminPreview: { emails: false }`.
`adminPreview: false`, which so far removed the template preview, now
removes both, so an app that has it needs no new import map entry.

### A user who can only read templates gets a preview

The template preview used to show "Preview failed (403)" to a user with
`read` access but without `update` or `create` access on the templates
collection. Such a user now sees the saved template rendered with its saved
**Sample Variables**, and a line that says so. The endpoint
`/mailing/preview-template` takes the template's `id` for this and reads the
template with the user's own access. It still renders the content in the
request only for a user with `update` or `create` access.

## To 0.11.0

No schema change. An app that does not use the new options only sees a
change if it has hooks on the emails collection, described in
[Hooks on the emails collection run once after a failed attempt](#hooks-on-the-emails-collection-run-once-after-a-failed-attempt).

### Send-time variables keep secrets out of the emails collection

`sendEmail` accepts `template.sendTimeVariables`, a list of variable names
whose values are not stored. The email is stored with a placeholder, and the
new plugin option `resolveSendTimeVariables` supplies the values on every
delivery attempt. See
[Secrets in an email](https://github.com/xtr-dev/payload-mailing/blob/main/docs/sending.md#secrets-in-an-email).

If you kept a secret out of the stored email by rendering your own
placeholder and replacing it in `beforeSend`, you can move the lookup to
`resolveSendTimeVariables` and remove the replacing. The value is then
HTML-escaped in the HTML body, like any other variable.

Emails stored by an earlier version are sent as before.

### Hooks on the emails collection run once after a failed attempt

After a failed send attempt, the plugin counts the attempt in the update that
sets the email to `pending` or `failed`. Up to 0.10.1 it counted the attempt
in an update of its own first, so your hooks on the emails collection ran
twice: once with `status: 'processing'` in both `doc` and `previousDoc`, and
once for the status change.

That first run is gone. A hook that acted on it,
for example on `doc.attempts !== previousDoc.attempts` while the status was
`processing`, has to act on the change to `pending` or `failed` instead,
where `doc.attempts` is one higher than `previousDoc.attempts`. A hook that
compares `doc.status` with `previousDoc.status` needs no change.

A hook that throws in that update no longer leaves the email `processing`.
Up to 0.10.1, a throw in the update that counted the attempt left the email
`processing` without the send error until it was released as a stuck email,
which counted a second attempt for the one failed send. The plugin now logs
the hook's error and writes the count, the send error and the status straight
to the database.

### `beforeSend` gets `payload` and `req`

`beforeSend` is called with a third argument, `{ payload, req }`. `req` is
the request of the job run that sends the email, and is `undefined` when
`processEmails`, `processAllEmails` or `retryFailedEmails` sends it. Hooks
that take two arguments keep working.

If you replaced the mailing service or call `processEmailItem` yourself: it
takes an optional fourth argument, `{ req }`, and `processEmailById` passes
it.

## To 0.10.1

No schema change.

### Drafts on the emails collection stop the app

A config that sets `versions.drafts` on the emails collection, through
`collections.emails` or through another plugin, throws when the app starts:

```text
@xtr-dev/payload-mailing: the emails collection "emails" has drafts enabled (versions.drafts), which is not supported. ...
```

The same error stops `payload migrate` and `payload generate:types`. Up to
0.10.0 such an app started, and an email could be sent by more than one run.

Remove `versions.drafts` from the emails collection. `versions` without drafts
works.

### `@xtr-dev/payload-tx` 0.2

The plugin depends on `@xtr-dev/payload-tx` `^0.2.0` instead of `^0.1.1`. Your
package manager installs it. There is nothing else to do.

## To 0.10.0

No schema change. Run `payload generate:types`: the input of the
`process-email` job has a new optional `attempts` field.

### New dependency, and a warning on a database without transactions

The plugin depends on `@xtr-dev/payload-tx`, which your package manager
installs with it.

On a database without transactions (SQLite by default, MongoDB without a
replica set) the plugin logs one warning at startup. Set
`PAYLOAD_TX_SILENCE_NO_TRANSACTIONS_WARNING=true` if you run that way on
purpose.

### Hooks on the emails collection

If you added hooks to the emails collection, check what they expect.

- Claiming an email for a send (`pending` to `processing`) is written straight
  to the database, so no hook runs for it. Up to 0.9.0 your hooks ran for
  that change.
- Your hooks run when an email becomes `sent`, goes back to `pending` after a
  failed attempt, or becomes `failed`. That now includes an email that was
  stuck in `processing` and is released.
- After a failed attempt your hooks still run once with `status: 'processing'`,
  for the update that counts the attempt, before the update that sets
  `pending` or `failed`.
- A hook that throws no longer causes a second delivery. Up to 0.9.0, an
  `afterChange` hook that threw while the email was saved as `sent` put the
  email back to `pending`, and it was sent again. The plugin now logs the
  error and writes the status straight to the database. On a database with
  transactions, whatever your hooks wrote for that change is rolled back.

### `retryAttempts: 0` means no retry

`retryAttempts: 0` was treated as 3. It now behaves like `1`: the first attempt
is made, and a failed email is `failed` at once. Set `retryAttempts: 3`, or
remove the option, to keep three attempts.

### Emails without a sender use the adapter's default

An email with no `from`, in a config with no `defaultFrom`, used to fail with
`Email from field is required`. It is now sent from the `defaultFromAddress`
of Payload's email adapter, with the plugin's `defaultFromName` or else the
adapter's. Nothing changes when `defaultFrom` is set.

### Creating an email with a `req`

`sendEmail` takes a new optional `req`. With it the email and its job are
written in that request's transaction: both are stored when it commits and
gone when it rolls back.

With `processImmediately` and an open transaction, `sendEmail` resolves with the `pending` email, the send runs right after the
commit, and a failed delivery is logged and retried instead of thrown. Calls
without `req` behave as before. See
[Sending from a hook](https://github.com/xtr-dev/payload-mailing/blob/main/docs/sending.md#sending-from-a-hook).

The same holds for your own `payload.create` on the emails collection with a
`req`: the job is now queued in the transaction of that request. If the job
cannot be queued inside a transaction, the create throws. Up to 0.9.0 the
error was only logged, which is still what happens outside a transaction.

### Link variables with a script scheme are refused

A rich-text link whose URL comes from a template variable, and gets a
`javascript:`, `data:` or `vbscript:` URL from it, is sent with `href="#"`
and an error is logged. With `strictTemplates: true` the render fails and
`sendEmail` throws a `TemplateRenderError`. Pass `http:`, `https:`, `mailto:`
or relative URLs in such variables.

### Line breaks in a subject become spaces

Line breaks in a subject, from the template or from `beforeSend`, are replaced
with a space before the adapter gets the message. The stored `subject` is not
changed.

### `retryFailedEmails` queues missing jobs

`retryFailedEmails`, and `processAllEmails` which calls it, also queues a job
for up to 50 due `pending` emails that have no job that can still run and were
last written more than a minute ago. If you kept emails `pending` without a
job on purpose, they are now sent by your job runner.

### Smaller changes

- An email is sent once when processing overlaps. Overlapping job runs,
  `processEmails` calls and sweeps could send the same email twice. The claim
  is one conditional statement on Postgres, SQLite and MongoDB. Other database
  adapters keep the old guarded update, which narrows the overlap but does not
  close it.
- `collections.emails: { slug: 'outbox' }` and the same form for `templates`
  work. Up to 0.9.0 the collection was registered under that slug while the
  plugin read and wrote `emails`, so every send threw.
- A `process-email` job that you queue yourself without `attempts` sends the
  email whenever it is `pending`, as before.

## To 0.9.0

No schema change.

### `sendEmail` with `processImmediately` throws when the email is not delivered

In 0.8.0 `sendEmail({ processImmediately: true })` resolved when the delivery
failed, for example with the SMTP server down. It now reads the email back
after the inline run and throws an `ImmediateProcessingError` unless the
status is `sent`.

- The email is not lost. It is `pending` with a retry job, or `failed` when
  that was its last attempt. `error.email` is the document after the attempt
  and `error.jobId` the job that ran.
- If "queued" is good enough for the caller, catch the error:

  ```typescript
  import { ImmediateProcessingError, sendEmail } from '@xtr-dev/payload-mailing'

  try {
    await sendEmail(payload, { processImmediately: true, /* ... */ })
  } catch (error) {
    if (!(error instanceof ImmediateProcessingError)) throw error
    // error.email.status is 'pending' (will be retried) or 'failed'
  }
  ```

- On success `sendEmail` resolves with the email as it is after the send
  (`status: 'sent'`, `sentAt`). It used to resolve with the `pending` document
  from before the send.
- A `processImmediately` send with a `scheduledAt` in the future does not
  throw. It resolves with the `pending` email.
- The `schedule-email` task returns `emailId` and `status` next to
  `errorMessage` when the immediate send fails.

### `processAllEmails` leaves emails that used all their attempts

`processAllEmails` no longer retries an email whose `attempts` reached
`retryAttempts`. Such an email stays `failed`. In 0.8.0 a scheduled
`processAllEmails` sent it again once per `retryDelay`, without end.

To try those emails again, call `retryFailedEmails(payload)` by hand.
`retryFailedEmails` takes a new option `{ onlyWithAttemptsLeft: true }`, which
is what `processAllEmails` passes.

### `liquidjs` `^10.30.1`

The range of the optional dependency `liquidjs` moves from `^10.27.0` to
`^10.30.1`. From that version `{% echo x %}` is HTML-escaped in the HTML body,
like `{{ x }}`. With an older installed version it was inserted as markup.
Where markup is intended, write `{% echo x | raw %}`, and only for values your
own code produced.

## To 0.8.0

No schema change. If you call `processAllEmails` on a schedule, go to 0.9.0
or later instead: in 0.8.0 it resends permanently failed emails without end.

### Failed sends are retried by a job

A send that failed inside a job run used to leave the email `pending` without
a new job, and only a `processEmails` call of yours sent it again. Now the
plugin queues a `process-email` job for `retryDelay` later (default 5
minutes), so a job runner retries without any call from you. `processEmails`
also waits `retryDelay` after a failed attempt before it sends the email
again. It used to send it on its next run.

### `retryFailedEmails` retries emails that used all their attempts

`retryFailedEmails` used to select `failed` emails with attempts left. An
email only becomes `failed` when its attempts are used up, so the call found
nothing. It now gives up to 20 `failed` emails one more attempt each, once
`retryDelay` has passed since their last attempt.

Call it by hand after you fixed the cause. On a schedule it resends a
permanently failing email on every call.

### Emails stuck in `processing` are released

An email whose process stopped during a send stayed `processing`. Now
`processEmails` and `retryFailedEmails` release an email that has been
`processing` for longer than the new `processingTimeout` option (default 15
minutes). The interrupted send counts as a failed attempt.

Keep the option well above your slowest send, because a send that runs
longer can be sent twice. Run one of the two calls on a schedule to get the
release. A job runner alone does not release stuck emails.

### Smaller changes

- A failed inline run of a `processImmediately` send throws the new exported
  `ImmediateProcessingError` instead of a plain `Error`. The message is the
  same.
- `sendEmail` throws `Field "to" is required for sending emails` for a `to`
  that holds no address, such as `' , '`.
- With `templateEngine: 'mustache'`, values in the subject and the text body
  are no longer HTML-escaped. A subject that showed `Tom &amp; Jerry` now
  shows `Tom & Jerry`. The HTML body is escaped as before.
- `react-dom` is no longer an optional peer dependency.

## To 0.7.1

No schema change and nothing to do. Fixes only:

- A required template variable with a dotted name, such as `user.name`, is
  looked up as a path into the variables (`{ user: { name } }`). A send that
  was refused for that variable now goes through.
- A `processImmediately` send on a queue other than `default` is run inline.
- `templateSlug` is filled on Postgres and SQLite, where the template ID is a
  number.

## To 0.7.0

No schema change.

### Peer dependencies

- `@payloadcms/richtext-lexical` `^3.37.0` is a required peer dependency. The
  plugin already loaded it at runtime. Install it if your project does not
  have it.
- `@xtr-dev/payload-automation` is no longer a peer dependency. Install it
  yourself if you use the `ScheduleEmailTask` with it.

### The template preview needs template access

`POST /api/mailing/preview-template` used to answer every logged-in user. It
now answers `403` unless the user passes the `update` or `create` access of
the templates collection. A user who can edit templates in the admin panel
keeps the preview.

### The `queue` option of `sendEmail` is used

`sendEmail({ queue: 'x' })` used to queue the job on the plugin's queue. The
job now goes to queue `x`. Check that a job runner runs every queue you pass,
or those emails stay `pending`.

### Rich text renders differently

Check your templates in the admin preview after the upgrade.

- Links made in the Payload 3 editor keep their URL. They used to render with
  `href="#"`.
- An internal link (a link to a Payload document) renders as plain text
  unless you set the new `resolveInternalLink` option.
- Liquid tags typed in the editor are passed to the engine as typed, so
  `{% if n > 5 %}` and `{{ d | formatDate: "long" }}` work. They used to fail
  to parse, and the email went out with the raw tags.
- `processEmails` sends emails of equal priority oldest first.

## To 0.6.0

No schema change.

### The collections deny all access by default

The `emails` and `email-templates` collections used to have Payload's default
access, which lets every logged-in user read and change them. They now deny
every operation in the admin panel and over REST and GraphQL, and the
collections are not shown in the admin panel until you grant access. Sending
is not affected, because the plugin uses the Local API.

Grant what your app needs. Your `access` is merged over the defaults, so an
operation you leave out stays denied:

```typescript
import type { Access } from 'payload'

// Replace this with your own staff check.
const isStaff: Access = ({ req: { user } }) => Boolean(user)

mailingPlugin({
  collections: {
    emails: { access: { read: isStaff } },
    templates: { access: { read: isStaff, create: isStaff, update: isStaff, delete: isStaff } },
  },
})
```

### Dependencies

- `nodemailer` is no longer a dependency of the plugin, which never used it.
  If your code imports `nodemailer` and relied on the plugin to install it,
  add it to your own dependencies.
- The range of the optional dependency `liquidjs` moves from `^10.19.0` to
  `^10.27.0`.

## To 0.5.0

### Schema change: new fields on the templates collection

| Field | Type | Added when |
| --- | --- | --- |
| `variables` | array of `name`, `required`, `description` | Always |
| `sampleVariables` | JSON | Unless `adminPreview: false` |
| `layout` | select | Only when the `layouts` option has entries |

On Postgres and SQLite, create and run a migration. Existing templates need no
change: a template without `variables` accepts every send, and one without
`layout` uses `defaultLayout`.

The options of `layout` are `default`, `none` and the names in `layouts`. On
Postgres a select is an enum, so adding, renaming or removing a layout later
needs a migration too.

### The template preview needs the import map

The templates collection gets a preview field with a client component. Run
`payload generate:importmap` and restart the app, or set `adminPreview: false`
to leave the preview out. `@payloadcms/ui` and `react` are optional peer
dependencies for it.

### Variables are HTML-escaped in the HTML body

With the LiquidJS and simple engines, a variable with markup in its value
used to be inserted into the HTML body as markup. It is now escaped.

Where markup is intended, write
`{{ value | raw }}` (LiquidJS) or `{{{ value }}}` (Mustache), and only for
values your own code produced. The subject and the text body are not escaped.

Text typed in the rich-text editor is escaped as well, and a link URL with a
scheme other than the allowed ones renders as `href="#"`.

### Priorities of the `schedule-email` task

The task's `priority` names map to other numbers. A lower number is sent
first, so the old mapping sent `low` before `critical`.

| Name | Before | Now |
| --- | --- | --- |
| `critical` | 4 | 1 |
| `high` | 3 | 3 |
| `normal` (default) | 2 | 5 |
| `low` | 1 | 7 |

Emails created before the upgrade keep their stored number.

### `jobPolling` is ignored

A `processImmediately` send takes the job ID from the create and no longer
polls for it. The `jobPolling` option is still accepted and has no effect.
Remove it.

## Before 0.5.0

0.4.22 is the first version in the
[changelog history](https://github.com/xtr-dev/payload-mailing/blob/main/changelog/HISTORY.md).
Earlier versions have no upgrade notes. To upgrade from one of them, compare
your generated types before and after, and create a migration on Postgres and
SQLite.
