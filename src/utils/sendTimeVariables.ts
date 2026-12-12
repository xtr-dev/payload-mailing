import { createHmac, timingSafeEqual } from 'crypto'

import { escapeHtml } from './richTextSerializer.js'

/**
 * Send-time variables: template variables whose value is not known to the
 * database. `sendEmail` renders them as a placeholder, the placeholder is what
 * the emails collection stores, and each send attempt asks the host's
 * `resolveSendTimeVariables` for the values and puts them in the message that
 * goes to the email adapter.
 *
 * A placeholder looks like `~~send-time.orderToken.<32 hex characters>~~`:
 *
 * - It only uses characters that HTML escaping, URL encoding and the template
 *   engines leave alone, so it comes out of a render the way it went in, also
 *   inside an `href`.
 * - The hex part is an HMAC of the variable name under Payload's secret. Text
 *   that merely looks like a placeholder (typed into a form by a visitor, say)
 *   does not have it and is treated as ordinary content: it is neither replaced
 *   by a secret nor a reason to fail the send.
 */

const PLACEHOLDER_PREFIX = '~~send-time.'

const PLACEHOLDER = /~~send-time\.([A-Z_]\w*)\.([0-9a-f]{32})~~/gi

const VARIABLE_NAME = /^[A-Z_]\w*$/i

/**
 * Whether `name` can be a send-time variable: a single top-level variable name
 * of letters, digits and underscores. A dotted path (`order.token`) cannot,
 * because the placeholder stands in for the whole top-level variable.
 */
export const isSendTimeVariableName = (name: unknown): name is string =>
  typeof name === 'string' && VARIABLE_NAME.test(name)

const sign = (secret: string, name: string): string =>
  createHmac('sha256', secret).update(`@xtr-dev/payload-mailing send-time variable:${name}`).digest('hex').slice(0, 32)

/** The placeholder that stands in for the send-time variable `name`. */
export const sendTimePlaceholder = (secret: string, name: string): string =>
  `${PLACEHOLDER_PREFIX}${name}.${sign(secret, name)}~~`

const isSigned = (secret: string, name: string, signature: string): boolean => {
  const expected = Buffer.from(sign(secret, name))
  const given = Buffer.from(signature)
  return expected.length === given.length && timingSafeEqual(expected, given)
}

/**
 * The names of the send-time variables whose placeholder occurs in any of
 * `parts`, each once, in order of first appearance. Look-alikes without a
 * valid signature are not reported.
 */
export const findSendTimeVariables = (secret: string, ...parts: (null | string | undefined)[]): string[] => {
  const names = new Set<string>()
  for (const part of parts) {
    // Most messages have no placeholder at all; skip the regex for those.
    if (typeof part !== 'string' || !part.includes(PLACEHOLDER_PREFIX)) {
      continue
    }
    for (const match of part.matchAll(PLACEHOLDER)) {
      if (isSigned(secret, match[1], match[2])) {
        names.add(match[1])
      }
    }
  }
  return [...names]
}

/**
 * Replaces every placeholder in `part` by its value from `values`. With
 * `escape`, the value is HTML-escaped first, as a template variable is in the
 * HTML body. Placeholders of names that `values` lacks, and look-alikes
 * without a valid signature, are left as they are.
 */
export const fillSendTimeVariables = (
  secret: string,
  part: string,
  values: Record<string, string>,
  escape: boolean,
): string => {
  if (!part.includes(PLACEHOLDER_PREFIX)) {
    return part
  }
  return part.replace(PLACEHOLDER, (match, name: string, signature: string) => {
    if (!Object.prototype.hasOwnProperty.call(values, name) || !isSigned(secret, name, signature)) {
      return match
    }
    return escape ? escapeHtml(values[name]) : values[name]
  })
}

/**
 * Replaces every occurrence of a send-time value in `text` by
 * `[send-time variable <name>]`, in its plain and its HTML-escaped form.
 * Errors of a send attempt pass through this before they are logged or stored
 * on the email, because a mail transport or a `beforeSend` hook may quote the
 * message it was given. Values shorter than four characters are left alone:
 * they are too short to be a secret, and replacing them would garble the text.
 */
export const redactSendTimeValues = (text: string, values: Record<string, string>): string => {
  let redacted = text
  // Longest first, so a value that contains another one is replaced whole.
  const entries = Object.entries(values).sort((a, b) => b[1].length - a[1].length)
  for (const [name, value] of entries) {
    if (value.length < 4) {
      continue
    }
    for (const form of new Set([escapeHtml(value), value])) {
      redacted = redacted.split(form).join(`[send-time variable ${name}]`)
    }
  }
  return redacted
}
