# Limits

- **An email can be sent twice**, and a `sendEmail` without `req` is outside
  your transaction. See [Delivery guarantees](https://github.com/xtr-dev/payload-mailing/blob/main/docs/queue.md#delivery-guarantees) and
  [Sending from a hook](https://github.com/xtr-dev/payload-mailing/blob/main/docs/sending.md#sending-from-a-hook).
- **Changing `scheduledAt` on an existing email does not move its job.** The
  job runs at the time that was set when the email was created.
- **`sent` means the adapter accepted the message.** There is no bounce,
  delivery or open tracking.
- **Templates are not localised.** Use one template per language. The
  plugin option `locale` only affects the date and currency filters.
- **Images uploaded in the editor are left out of the email, and attachments
  are not stored.** The [recipes](https://github.com/xtr-dev/payload-mailing/blob/main/docs/recipes.md)
  show a logo in a layout and attachments added in `beforeSend`.
- **The emails collection cannot have drafts.** With `versions.drafts` on
  it, set through `collections.emails` or by another plugin, the app throws
  at startup. The claim described under [Delivery guarantees](https://github.com/xtr-dev/payload-mailing/blob/main/docs/queue.md#delivery-guarantees)
  is written straight to the database, and with drafts Payload updates a
  document from its latest version, so the next update would undo the claim
  and the email could be sent twice. `versions` without drafts works.
- **Nothing in the admin panel resends an email.** Staff with `emails.update`
  can set a `failed` email back to `pending`, which queues it again.
