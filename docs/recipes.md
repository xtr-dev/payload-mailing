# Recipes

The code on this page was run with Payload 3.94, the attachment example with
`@payloadcms/email-nodemailer`.

## Payload's own auth emails

Payload's forgot-password and verification emails do not go through the
plugin. Payload hands them straight to the email adapter, so they use no
template and do not appear in `emails`. That includes the **Forgot password**
link on the admin login page and the `/api/users/forgot-password` endpoint.

To send a reset mail from a template, ask Payload for the token without its
mail and send your own, from a route or server action of yours:

```typescript
const token = await payload.forgotPassword({
  collection: 'users',
  data: { email },
  disableEmail: true, // Payload creates the token but sends nothing
})
if (token) {
  await sendEmail(payload, {
    template: { slug: 'reset-password', variables: { resetUrl: `https://example.com/admin/reset/${token}` } },
    data: { to: email },
  })
}
// Answer the same way whether or not the account exists (token is null when it does not).
```

`/admin/reset/<token>` is the reset page of the admin panel. Verification
works the same way: create the user with `disableVerificationEmail: true` and
`showHiddenFields: true`, and the returned document has `_verificationToken`
for your own link. Both tokens are then stored in the `emails` collection as
part of the email, which is one more reason to keep `emails.read` to staff.

## Attachments

The `emails` collection has no attachments field. Add attachments to the
outgoing message in the `beforeSend` option, from data you can find again by
something stored on the email, such as a variable. The hook runs again on
every retry.

The `attachments` format is the email adapter's, here
nodemailer's, and `renderInvoicePdf` stands for your own function that
returns a `Buffer`.

```typescript
mailingPlugin({
  beforeSend: async (options, email) => {
    if (email.templateSlug !== 'invoice') return options
    const { orderId } = email.variables as { orderId: string }
    const content = await renderInvoicePdf(orderId)
    return { ...options, attachments: [{ filename: `invoice-${orderId}.pdf`, content }] }
  },
})
```

## Images and logos

The rich-text content cannot hold images: an image uploaded in the editor is
left out of the email. Use an absolute URL to a file you host, in one of two
places:

- A logo that every email shares goes in a layout, which is plain HTML
  in the plugin config.
- An image that differs per email is passed as a variable
  and written as `{{ photo | raw }}` in the content (`{{{ photo }}}` with Mustache).

```typescript
// Plugin options: a layout around every template
layouts: {
  branded: { html: '<body><img src="https://example.com/logo.png" alt="Example" width="120">{{ content }}</body>' },
},
defaultLayout: 'branded',

// sendEmail: perPart keeps the tag out of the plain-text body
variables: { photo: perPart({ html: `<img src="${escapeHtml(photoUrl)}" alt="">`, text: '' }) }
```
