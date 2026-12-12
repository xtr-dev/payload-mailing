import { describe, expect, it } from 'vitest'

import { hasSendTimePlaceholder, toPreviewDocument } from './emailPreview.js'
import { sendTimePlaceholder } from './sendTimeVariables.js'

const BASE = '<base target="_blank">'

describe('toPreviewDocument', () => {
  it('puts the base element in front of an email without a doctype', () => {
    expect(toPreviewDocument('<p><a href="https://example.com">x</a></p>')).toBe(
      `${BASE}<p><a href="https://example.com">x</a></p>`,
    )
  })

  it('puts it after the doctype, so the email is not rendered in quirks mode', () => {
    expect(toPreviewDocument('<!DOCTYPE html><html><body>x</body></html>')).toBe(
      `<!DOCTYPE html>${BASE}<html><body>x</body></html>`,
    )
  })

  it('finds a doctype after whitespace and comments, and an XHTML one', () => {
    const doctype =
      '\n<!-- generated -->\n<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">'
    expect(toPreviewDocument(`${doctype}<html></html>`)).toBe(`${doctype}${BASE}<html></html>`)
  })

  it('treats a doctype after other content, or after an unclosed comment, as absent', () => {
    expect(toPreviewDocument('<p>x</p><!DOCTYPE html>')).toBe(`${BASE}<p>x</p><!DOCTYPE html>`)
    expect(toPreviewDocument('<!-- open <!DOCTYPE html>')).toBe(`${BASE}<!-- open <!DOCTYPE html>`)
  })

  it('handles a long run of comments in linear time', () => {
    const html = '<!--'.concat('--><!--'.repeat(50_000))
    const started = Date.now()
    toPreviewDocument(html)
    expect(Date.now() - started).toBeLessThan(1000)
  })

  it('rewrites target="_self" on links, areas and forms, in any quoting and case', () => {
    const out = toPreviewDocument(
      `<a href="/a" target="_self">a</a><A TARGET='_SELF' href="/b">b</A><area target=_self href="/c"><form target = "_self"></form>`,
    )
    expect(out).not.toMatch(/_self/i)
    expect(out.match(/target="_blank"/g)).toHaveLength(5)
  })

  it('leaves the text of the email and other targets alone', () => {
    const html = '<p>Use target="_self" here</p><a href="/a" target="_top">a</a>'
    expect(toPreviewDocument(html)).toBe(BASE + html)
  })
})

describe('hasSendTimePlaceholder', () => {
  it('recognises the placeholder that sendEmail stores', () => {
    const placeholder = sendTimePlaceholder('some-secret', 'orderToken')
    expect(hasSendTimePlaceholder(`<a href="https://shop.example.com/o?t=${placeholder}">Order</a>`)).toBe(true)
  })

  it('is false for other content and for values that are not text', () => {
    expect(hasSendTimePlaceholder('<p>~~strikethrough~~ and send-time.</p>')).toBe(false)
    expect(hasSendTimePlaceholder('~~send-time.orderToken.tooshort~~')).toBe(false)
    expect(hasSendTimePlaceholder(undefined)).toBe(false)
    expect(hasSendTimePlaceholder({ html: 'x' })).toBe(false)
  })
})
