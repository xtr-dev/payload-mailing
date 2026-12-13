import { describe, expect, it } from 'vitest'

import { formatAddressList } from './formatAddressList.js'

describe('formatAddressList', () => {
  it('shows one recipient as the address alone, without brackets or quotes', () => {
    expect(formatAddressList(['mara@kiln.test'])).toBe('mara@kiln.test')
  })

  it('separates several recipients with a comma and a space', () => {
    expect(formatAddressList(['one@example.com', 'two@example.com'])).toBe('one@example.com, two@example.com')
  })

  it.each([[[]], [null], [undefined], [{}], [42]])('gives an empty text for %j', (value) => {
    expect(formatAddressList(value)).toBe('')
  })

  it('returns a single string as it is, and skips entries that are not text', () => {
    expect(formatAddressList('ada@example.com')).toBe('ada@example.com')
    expect(formatAddressList(['ada@example.com', null, '', 7])).toBe('ada@example.com')
  })
})
