import { describe, expect, test } from 'vitest'

import { escapeHtml } from './richTextSerializer.js'
import {
  fillSendTimeVariables,
  findSendTimeVariables,
  isSendTimeVariableName,
  redactSendTimeValues,
  sendTimePlaceholder,
} from './sendTimeVariables.js'

const SECRET = 'unit-secret'
const placeholder = sendTimePlaceholder(SECRET, 'orderToken')

describe('send-time placeholders', () => {
  test('a placeholder is unchanged by HTML escaping and URL encoding', () => {
    expect(placeholder).toMatch(/^~~send-time\.orderToken\.[0-9a-f]{32}~~$/)
    expect(escapeHtml(placeholder)).toBe(placeholder)
    expect(encodeURIComponent(placeholder)).toBe(placeholder)
    expect(encodeURI(`https://shop.test/o?t=${placeholder}`)).toBe(`https://shop.test/o?t=${placeholder}`)
  })

  test('only top-level names of letters, digits and underscores are accepted', () => {
    expect(isSendTimeVariableName('orderToken')).toBe(true)
    expect(isSendTimeVariableName('_t1')).toBe(true)
    for (const name of ['order.token', '1st', 'a-b', '', ' a', undefined, 5]) {
      expect(isSendTimeVariableName(name)).toBe(false)
    }
  })

  test('finds each name once, in order of first appearance, across the parts', () => {
    const other = sendTimePlaceholder(SECRET, 'loginLink')
    expect(findSendTimeVariables(SECRET, `Subject ${other}`, `<p>${placeholder} ${other}</p>`, null, undefined)).toEqual([
      'loginLink',
      'orderToken',
    ])
    expect(findSendTimeVariables(SECRET, 'nothing here')).toEqual([])
  })

  test('text that looks like a placeholder but is not signed with the secret is content', () => {
    const forged = `~~send-time.orderToken.${'0'.repeat(32)}~~`
    const fromAnotherInstallation = sendTimePlaceholder('another-secret', 'orderToken')
    // A valid signature for one name does not carry over to another name.
    const renamed = placeholder.replace('orderToken', 'adminToken')
    const upperCased = placeholder.toUpperCase()

    for (const lookalike of [forged, fromAnotherInstallation, renamed, upperCased]) {
      expect(findSendTimeVariables(SECRET, lookalike)).toEqual([])
      expect(fillSendTimeVariables(SECRET, lookalike, { adminToken: 'S', orderToken: 'S' }, false)).toBe(lookalike)
    }
  })

  test('fills every occurrence, HTML-escaped only when asked', () => {
    const values = { orderToken: `a&b<c>"d'` }
    const body = `x=${placeholder} y=${placeholder}`
    expect(fillSendTimeVariables(SECRET, body, values, false)).toBe(`x=a&b<c>"d' y=a&b<c>"d'`)
    expect(fillSendTimeVariables(SECRET, body, values, true)).toBe(
      'x=a&amp;b&lt;c&gt;&quot;d&#39; y=a&amp;b&lt;c&gt;&quot;d&#39;',
    )
  })

  test('a value is inserted literally, also when it holds replacement patterns', () => {
    expect(fillSendTimeVariables(SECRET, `[${placeholder}]`, { orderToken: '$& $1 $$' }, false)).toBe('[$& $1 $$]')
  })

  test('a placeholder without a value stays in place', () => {
    expect(fillSendTimeVariables(SECRET, placeholder, {}, false)).toBe(placeholder)
  })

  test('redaction removes the plain and the escaped form of a value, and leaves very short values', () => {
    const values = { n: '7', token: 'tok&en-123' }
    expect(redactSendTimeValues('refused "tok&en-123" and tok&amp;en-123 on line 7', values)).toBe(
      'refused "[send-time variable token]" and [send-time variable token] on line 7',
    )
  })
})
