import type { FieldHook, TextFieldManyValidation, TextFieldSingleValidation } from 'payload'

import { validations } from 'payload'

import { isPlainEmailAddress, splitAddressList } from '../utils/helpers.js'

/**
 * Checks on the address fields of the emails collection (`to`, `cc`, `bcc`,
 * `from` and `replyTo`).
 *
 * `sendEmail` checks its addresses before it creates the document, but a
 * document can also be created or changed without it: through REST, GraphQL
 * or the admin form by whoever the host gave `emails.create` or
 * `emails.update`, and through the Local API. Every pending document is
 * queued and sent, so the collection applies the rule of `sendEmail` itself
 * (`isPlainEmailAddress`) and such a document cannot hand the email adapter
 * an address `sendEmail` would have refused.
 *
 * Only a value that is new or changed is checked. Payload validates every
 * field on every update, also the ones the update does not mention, and the
 * plugin updates an email several times while sending it (the claim, the
 * outcome, a retry). An email stored before these checks existed can hold a
 * `Name <address>` recipient; checking it again on each of those writes would
 * leave it unable to be sent or even marked as failed.
 */

const refusal = (invalid: string[]): string =>
  `${invalid.length === 1 ? 'Invalid email address' : 'Invalid email addresses'}: ${invalid.join(', ')}. ` +
  'Give each one as a plain address such as ada@example.com, without a display name'

/**
 * Whether the value being written is the one the document already has. On a
 * create there is no stored value, so everything counts as new.
 */
const isUnchanged = (operation: string | undefined, value: unknown, previousValue: unknown): boolean =>
  operation === 'update' && JSON.stringify(value ?? null) === JSON.stringify(previousValue ?? null)

/**
 * `beforeValidate` hook for `to`, `cc` and `bcc`: turns a comma-separated
 * string into the list the field stores, the way `sendEmail` reads the same
 * string. Without it the string does not survive: the SQL adapters store an
 * empty list for it and MongoDB one entry that holds all the addresses.
 */
export const splitAddressString: FieldHook = ({ value }) =>
  typeof value === 'string' ? splitAddressList(value) : value

/**
 * Validation for `to`, `cc` and `bcc`. Payload's own checks for a text field
 * with several values come first (among them `required` for `to`), then every
 * entry has to be a plain address.
 */
export const validateAddressList: TextFieldManyValidation = (value, options) => {
  // Payload types its text validation for either one value or a list.
  const builtIn = (validations.text as unknown as TextFieldManyValidation)(value, options)
  if (builtIn !== true) {
    return builtIn
  }
  if (!Array.isArray(value) || isUnchanged(options.operation, value, options.previousValue)) {
    return true
  }
  const invalid = value.filter((entry) => !isPlainEmailAddress(entry))
  return invalid.length > 0 ? refusal(invalid.map(String)) : true
}

/**
 * Validation for `from` and `replyTo`, which hold one address each. An empty
 * value is accepted: both fields are optional, and the admin form submits an
 * empty string for a field that was left blank.
 */
export const validateSingleAddress: TextFieldSingleValidation = (value, options) => {
  const builtIn = (validations.text as unknown as TextFieldSingleValidation)(value, options)
  if (builtIn !== true) {
    return builtIn
  }
  if (!value || isUnchanged(options.operation, value, options.previousValue)) {
    return true
  }
  return isPlainEmailAddress(value) ? true : refusal([String(value)])
}
