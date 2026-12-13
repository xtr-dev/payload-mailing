import { describe, expect, it } from 'vitest'

import { formatJobIds } from './formatJobIds.js'

describe('formatJobIds', () => {
  it('shows the id of one job, a number on SQL databases and a string on MongoDB', () => {
    expect(formatJobIds([12])).toBe('12')
    expect(formatJobIds(['675c1f0e9b1d4a0012345678'])).toBe('675c1f0e9b1d4a0012345678')
  })

  it('separates several jobs with a comma and a space', () => {
    expect(formatJobIds([15, 12])).toBe('15, 12')
  })

  it('takes the id of a job that was populated', () => {
    expect(formatJobIds([{ id: 15, taskSlug: 'process-email' }, 12])).toBe('15, 12')
  })

  it.each([[[]], [null], [undefined], [{}], [42], ['12']])('gives an empty text for %j', (value) => {
    expect(formatJobIds(value)).toBe('')
  })

  it('skips entries without an id', () => {
    expect(formatJobIds([12, null, '', {}, { id: null }])).toBe('12')
  })
})
