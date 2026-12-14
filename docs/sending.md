# Sending email

`sendEmail(payload, options)` renders the template, creates a document in the
`emails` collection and queues a job that sends it. It returns as soon as the
email is stored. Because the template is rendered at that moment, a later
edit of the template does not change emails that are already queued.

```typescript
// One message to both addresses, with sales in cc, sent in an hour.
await sendEmail(payload, {
  template: { slug: 'order-shipped', variables: { orderNumber: 'A-1001' } },
  data: {
    to: ['ada@example.com', 'bob@example.com'],
    cc: 'sales@example.com',
    scheduledAt: new Date(Date.now() + 3600_000),
  },
})

// With your own content, no template
await sendEmail(payload, { data: { to: 'ada@example.com', subject: 'Hi', html: '<h1>Hi</h1>', text: 'Hi' } })
```

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `template` | `{ slug: string; variables?: Record<string, any>; sendTimeVariables?: string[] }` | none | Renders the stored template with this slug. Its subject, HTML and text replace any `subject`, `html` and `text` in `data`. `sendTimeVariables` names variables whose values are not stored. See [Secrets in an email](#secrets-in-an-email). |
| `data` | object | none | Fields of the `emails` document to create. See the next table. |
| `req` | `PayloadRequest` | none | The request of the operation this send belongs to. The email then joins that request's database transaction. See [Sending from a hook](#sending-from-a-hook). |
| `processImmediately` | `boolean` | `false` | Send before returning, without waiting for the job runner. If the delivery fails, `sendEmail` throws an `ImmediateProcessingError` (exported by the package), and the email stays stored with a retry job that the job runner has to run. See [synchronous sends](https://github.com/xtr-dev/payload-mailing/blob/main/docs/reference.md#synchronous-sends). |
| `queue` | `string` | the plugin option `queue` (`'default'`) | Job queue for this one email and its retries. Your job runner has to run that queue too. |

Fields in `data`:

| Field | Type | Description |
| --- | --- | --- |
| `to` | `string \| string[]` | Required. One address, a comma-separated string, or an array. All addresses get the same message and see each other. |
| `cc`, `bcc` | `string \| string[]` | Same forms as `to`. |
| `from` | `string` | Sender address. Defaults to the plugin option `defaultFrom`, and without that to the email adapter's `defaultFromAddress`. |
| `fromName` | `string` | Sender display name. Only used together with `from`. An email without `from` gets the default sender and its name. Line breaks become spaces and control characters are removed. |
| `replyTo` | `string` | One reply-to address. |
| `subject`, `html` | `string` | Both required when you send without a template. |
| `text` | `string` | Plain-text body. Without a template it is not derived from `html`: an email sent without `text` has no text part. |
| `scheduledAt` | `Date \| string` | Earliest send time, as a `Date` or an ISO 8601 string. |

Addresses must be plain, such as `ada@example.com`. `sendEmail` throws on the
`Name <address>` form and on a domain without a dot, such as
`user@localhost`. The emails collection refuses the same addresses with a
`ValidationError` when a document is created or changed without `sendEmail`.

Fields that you [added to the collection](https://github.com/xtr-dev/payload-mailing/blob/main/docs/collections.md#collection-overrides-and-status-hooks)
can be passed in `data` too. In TypeScript, call `sendEmail<Email>(...)` with
the `Email` type from your `payload-types.ts` for that: without the type
argument the compiler rejects a field the plugin does not define.

## Return value and errors

`sendEmail` resolves with the created email document. Its `status` is
`pending`, or `sent` after a `processImmediately` send. It throws a plain
`Error`, and creates no email, in these cases:

| Case | Message |
| --- | --- |
| `to` is missing or empty | `Field "to" is required for sending emails` |
| An address is invalid | `Invalid email addresses: <addresses>` |
| The template slug does not exist | `Template not found: <slug>` |
| A variable that the template marks as required is missing, `null` or `''` | `Missing required template variable(s) for template "<slug>": <names>` |
| `subject` or `html` is missing in a send without a template | `Fields "subject" and "html" are required when sending direct emails without a template` |
| `template.sendTimeVariables` is used without the plugin option `resolveSendTimeVariables` | `sendEmail was given template.sendTimeVariables, but the mailing plugin has no resolveSendTimeVariables option ...` |
| A name in `template.sendTimeVariables` is not a plain variable name | `Invalid send-time variable name(s): <names>. ...` |
| The plugin is not in the Payload config | `Mailing plugin not initialized. ...` |

With `strictTemplates: true` it also throws a `TemplateRenderError` (exported
by the package) when the template does not render. A failed delivery does
not make `sendEmail` throw, because the delivery happens later in a job. The
email is retried, and the outcome is on the email document (`status`, `error`).

## Sending from a hook

A hook runs inside the database transaction of the operation that fired it.
Pass the hook's `req` to make the email part of that transaction. This hook
on an `orders` collection with an `email` field sends a `receipt` template:

```typescript
import type { CollectionAfterChangeHook } from 'payload'

const sendReceipt: CollectionAfterChangeHook = async ({ doc, operation, req }) => {
  if (operation !== 'create') return doc
  await sendEmail(req.payload, {
    template: { slug: 'receipt', variables: { order: doc } }, // {{ order.total }} in the template
    data: { to: doc.email },
    req,
  })
  return doc
}
```

The email and its job are stored when the operation commits and are gone when
it rolls back, so nothing is sent for an order that was never stored. With
`processImmediately` as well, `sendEmail` resolves with the `pending` email
and the send happens right after the commit. A failed delivery is then
logged and retried, not thrown.

Without `req`, the email is stored on its own and is sent even when the
operation around it rolls back. The same happens on a database without
transactions (SQLite by default, MongoDB without a replica set), where the
plugin logs one warning at startup.

## Secrets in an email

The `emails` collection stores the rendered subject, body and variables of
every email, and whoever can read the collection can read them.

For a value
that only the recipient may see, such as the access token in an order link or
a sign-in link, name the variable in `template.sendTimeVariables`. The email
is then stored with a placeholder in its place, and the plugin asks your
`resolveSendTimeVariables` function for the value each time it sends the
email: on the first attempt, on every retry, and in whichever process runs
the job.

This example sends an order confirmation whose link holds the order's access
token. The template contains
`{{ siteUrl }}/orders/{{ orderNumber }}?t={{ orderToken }}`. The emails
collection has an `order` relationship, so the function can find the order
again:

```typescript
import { Emails, mailingPlugin, sendEmail } from '@xtr-dev/payload-mailing'

// In the Payload config
mailingPlugin({
  collections: {
    emails: {
      fields: [...Emails.fields, { name: 'order', type: 'relationship', relationTo: 'orders' }],
    },
  },
  resolveSendTimeVariables: ({ email }) => {
    // The email is read with depth 1, so `order` is the order document.
    const order = (email as { order?: { accessToken: string; customerEmail: string } | null }).order
    if (!order || typeof order !== 'object') {
      throw new Error('The order this email is about no longer exists')
    }
    // Staff who can create emails could address one to themselves and link
    // it to someone else's order. The token only goes to the order's customer.
    const recipients = [...email.to, ...(email.cc ?? []), ...(email.bcc ?? [])]
    if (recipients.some((address) => address !== order.customerEmail)) {
      throw new Error('An order link is only sent to the address on its order')
    }
    return { orderToken: order.accessToken }
  },
})

// Where the order is paid. `Email` is the generated type from your
// payload-types.ts. Without it TypeScript rejects the `order` field.
await sendEmail<Email>(payload, {
  template: {
    slug: 'order-confirmation',
    variables: { orderNumber: order.orderNumber, siteUrl: 'https://shop.example.com' },
    sendTimeVariables: ['orderToken'],
  },
  data: { to: order.customerEmail, order: order.id },
})
```

The stored email, and so the admin panel and the API, shows
`https://shop.example.com/orders/A-1001?t=~~send-time.orderToken.5f0c...~~`.
The customer gets the link with the token. The job that sends the email
holds the email's ID and attempt count, and no variables.

If the function throws, or returns no value for a variable the email uses,
that attempt fails like a failed delivery: nothing is sent, the error is
stored on the email, and the attempt is retried. The message of an error
your function throws is stored in the email's `error` field, so keep the
secret out of it.

[docs/templates.md](https://github.com/xtr-dev/payload-mailing/blob/main/docs/templates.md#send-time-variables)
has the rules for the template, the escaping, and what the placeholder does
not protect against.
