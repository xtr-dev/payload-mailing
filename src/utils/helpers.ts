import type { Payload } from 'payload'

import type { BaseEmailTemplateDocument, MailingContext, PayloadID, PayloadRelation, RetryFailedEmailsOptions, TemplateVariables } from '../types/index.js'

import { validateRequiredTemplateVariables } from './templateVariables.js'

// The local part and a dot-separated host name, each label starting and ending
// with a letter or digit. Display names, angle brackets, spaces and commas do
// not match.
const PLAIN_ADDRESS = /^[\w.!#$%&'*+/=?^`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i

/**
 * Whether `value` is an address the plugin stores and sends to: a bare
 * `local@domain.tld`. The `Name <address>` form is not, and neither is a
 * domain without a dot (`user@localhost`).
 *
 * This is the one rule for every address of an email. `sendEmail` applies it
 * to what it is given, and the emails collection applies it to documents that
 * are created or changed without `sendEmail`.
 */
export const isPlainEmailAddress = (value: unknown): value is string => {
  if (typeof value !== 'string' || !PLAIN_ADDRESS.test(value)) {return false}
  if (value.includes('..') || value.startsWith('.') || value.endsWith('.')) {return false}
  if (value.includes('@.') || value.includes('.@')) {return false}
  const parts = value.split('@')
  return parts.length === 2 && parts[1].includes('.')
}

/**
 * Splits a comma-separated string of addresses into its entries, trimmed and
 * without empty ones. `'a@x.org, b@x.org'` and `'a@x.org,b@x.org,'` both give
 * two entries, and a string of only separators gives none.
 */
export const splitAddressList = (value: string): string[] =>
  value.split(',').map(email => email.trim()).filter(Boolean)

/**
 * Turns the addresses `sendEmail` was given, one string, a comma-separated
 * string or an array, into the list that is stored. Throws when an entry is
 * not a plain address (see `isPlainEmailAddress`).
 */
export const parseAndValidateEmails = (emails: null | string | string[] | undefined): string[] | undefined => {
  if (!emails || emails === null) {return undefined}

  const emailList = Array.isArray(emails) ? emails : splitAddressList(emails)

  const invalidEmails = emailList.filter(email => !isPlainEmailAddress(email))

  if (invalidEmails.length > 0) {
    throw new Error(`Invalid email addresses: ${invalidEmails.join(', ')}`)
  }

  return emailList
}

/**
 * Sanitize display names to prevent email header injection
 * Removes newlines, carriage returns, and control characters
 * @param displayName - The display name to sanitize
 * @param escapeQuotes - Whether to escape quotes and backslashes, for a name that is put
 *   between double quotes in an email header
 * @returns Sanitized display name
 */
export const sanitizeDisplayName = (displayName: string, escapeQuotes = false): string => {
  if (!displayName) {return displayName}

  let sanitized = displayName
    .trim()
    // Remove/replace newlines and carriage returns to prevent header injection
    .replace(/[\r\n]/g, ' ')
    // Remove control characters (except space and printable characters).
    // The control-character ranges are intentional here.
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1F\x7F-\x9F]/g, '')

  // Inside a quoted string in an email header (RFC 5322 `quoted-string`) a backslash
  // escapes the character after it. So the backslash itself has to be escaped along with
  // the quote: otherwise a name that already holds `\"` would come out as `\\"`, an
  // escaped backslash followed by a bare quote that ends the quoted string early, and the
  // rest of the name would be read as part of the address list.
  if (escapeQuotes) {
    sanitized = sanitized.replace(/[\\"]/g, '\\$&')
  }

  return sanitized
}

/**
 * Replaces line breaks in a value that becomes an email header (the subject)
 * with a space. A header ends at a line break, so a value that keeps one could
 * add headers of its own to the message. Some email adapters fold line breaks
 * themselves, but the plugin cannot know which adapter the host uses. Unicode's
 * line and paragraph separators are included because some mail software treats
 * them as line breaks too.
 */
export const stripLineBreaks = (value: string): string =>
  value.replace(/[\r\n\u2028\u2029]+/g, ' ')

/**
 * The slug a `collections.emails` / `collections.templates` setting gives the
 * collection: the string itself, the `slug` of an override object, or
 * `fallback`. The plugin registers the collection under this slug, and the
 * mailing service reads and writes it by the same slug; resolving it in one
 * place keeps the two from disagreeing.
 */
export const resolveCollectionSlug = (setting: unknown, fallback: string): string => {
  if (typeof setting === 'string' && setting) {
    return setting
  }
  if (setting && typeof setting === 'object') {
    const slug = (setting as { slug?: unknown }).slug
    if (typeof slug === 'string' && slug) {
      return slug
    }
  }
  return fallback
}

/**
 * Sanitize and validate fromName for emails
 * Wrapper around sanitizeDisplayName for consistent fromName handling
 * @param fromName - The fromName to sanitize
 * @returns Sanitized fromName or undefined if empty after sanitization
 */
export const sanitizeFromName = (fromName: null | string | undefined): string | undefined => {
  if (!fromName) {return undefined}

  const sanitized = sanitizeDisplayName(fromName, false)
  return sanitized.length > 0 ? sanitized : undefined
}

/**
 * Resolves a Payload relation to just the ID
 * Handles both populated (object with id) and unpopulated (string/number) values
 */
export const resolveID = <T extends { id: PayloadID }>(
  value: null | PayloadRelation<T> | undefined
): PayloadID | undefined => {
  if (value === null || value === undefined) {return undefined}

  if (typeof value === 'string' || typeof value === 'number') {
    return value
  }

  if (typeof value === 'object' && 'id' in value) {
    return value.id
  }

  return undefined
}

export const getMailing = (payload: Payload): MailingContext => {
  const mailing = (payload as any).mailing as MailingContext | undefined
  if (!mailing) {
    throw new Error('Mailing plugin not initialized. Make sure you have added the mailingPlugin to your Payload config.')
  }
  return mailing
}

export const renderTemplate = (payload: Payload, templateSlug: string, variables: TemplateVariables): Promise<{ html: string; subject: string; text: string }> => {
  const mailing = getMailing(payload)
  return mailing.service.renderTemplate(templateSlug, variables)
}

/**
 * Render a template and return both rendered content and template ID
 * This is used by sendEmail to avoid duplicate template lookups.
 * Not part of the package's public exports.
 */
export const renderTemplateWithId = async (
  payload: Payload,
  templateSlug: string,
  variables: TemplateVariables,
  options: {
    /**
     * Whether to check the Variables the template document declares. Off for
     * a slug with a code schema, which sendEmail has checked instead.
     */
    checkDeclaredVariables?: boolean
  } = {},
): Promise<{ html: string; subject: string; templateId: PayloadID; text: string }> => {
  const mailing = getMailing(payload)
  const templatesCollection = mailing.collections.templates || 'email-templates'

  // Runtime validation: Ensure the collection exists in Payload
  if (!payload.collections[templatesCollection]) {
    throw new Error(
      `Templates collection '${templatesCollection}' not found. ` +
      `Available collections: ${Object.keys(payload.collections).join(', ')}`
    )
  }

  // Look up the template document once
  const { docs: templateDocs } = await payload.find({
    collection: templatesCollection,
    limit: 1,
    where: {
      slug: {
        equals: templateSlug,
      },
    },
  })

  if (!templateDocs || templateDocs.length === 0) {
    throw new Error(`Template not found: ${templateSlug}`)
  }

  const templateDoc = templateDocs[0] as unknown as BaseEmailTemplateDocument

  // Reject the send before anything is queued when the template declares
  // required variables the caller did not supply, rather than dispatching an
  // email with the variables left as empty placeholders.
  if (options.checkDeclaredVariables !== false) {
    validateRequiredTemplateVariables(templateDoc, variables)
  }

  // Render using the document directly to avoid duplicate lookup
  const rendered = await mailing.service.renderTemplateDocument(templateDoc, variables)

  return {
    ...rendered,
    templateId: templateDoc.id,
  }
}

export const processEmails = (payload: Payload): Promise<void> => {
  const mailing = getMailing(payload)
  return mailing.service.processEmails()
}

/**
 * Gives up to 20 `failed` emails one more send attempt each, once `retryDelay`
 * has passed since their last attempt. By default that includes emails that
 * used up `retryAttempts`, so this is a manual "try again" action; pass
 * `{ onlyWithAttemptsLeft: true }` to leave those emails `failed`.
 */
export const retryFailedEmails = (payload: Payload, options?: RetryFailedEmailsOptions): Promise<void> => {
  const mailing = getMailing(payload)
  return mailing.service.retryFailedEmails(options)
}
