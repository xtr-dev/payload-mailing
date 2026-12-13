/**
 * Returns the addresses of an email field (`to`, `cc` or `bcc`) as the text a
 * list shows: the entries joined with a comma and a space.
 *
 * The value is a list of strings in a stored email. A single string is
 * returned as it is, and anything else, such as the `null` of an email
 * without CC, gives an empty string. Entries that are not text are left out.
 */
export const formatAddressList = (value: unknown): string => {
  if (typeof value === 'string') {
    return value
  }
  if (!Array.isArray(value)) {
    return ''
  }
  return value.filter((entry): entry is string => typeof entry === 'string' && entry !== '').join(', ')
}
