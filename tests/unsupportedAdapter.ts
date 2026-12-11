import Emails from '../src/collections/Emails.js'

/**
 * The `collections` property for a stub Payload whose `db` is an empty object.
 *
 * `claimUpdate` looks the fields of a claim up in `payload.collections` before
 * it looks at the database adapter. With this in place it gets as far as the
 * adapter, finds one it has no atomic statement for, and throws
 * `AtomicUpdateUnavailableError`, exactly as it does on a third-party database
 * adapter. The mailing service then falls back to Payload's own `update`,
 * which is the call the stubbed tests observe.
 */
export const collectionsOfUnsupportedAdapter = {
  emails: { config: { slug: 'emails', flattenedFields: Emails.fields } },
}
