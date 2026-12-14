import { describe, expect, test } from 'vitest'

import type { TemplateSchema } from './variableSchema.js'

import { checkTemplateAgainstSchema, schemaChecksApply, usedVariablePaths } from './templateUsage.js'

const paragraph = (...children: object[]) => ({
  type: 'paragraph',
  children,
  direction: 'ltr',
  format: '',
  indent: 0,
  version: 1,
})
const text = (value: string) => ({ type: 'text', detail: 0, format: 0, mode: 'normal', style: '', text: value, version: 1 })
const link = (url: string, label: string) => ({
  type: 'link',
  children: [text(label)],
  direction: 'ltr',
  fields: { linkType: 'custom', newTab: false, url },
  format: '',
  indent: 0,
  version: 3,
})
const contentOf = (...paragraphs: object[]) => ({
  root: { type: 'root', children: paragraphs, direction: 'ltr', format: '', indent: 0, version: 1 },
})

describe('usedVariablePaths', () => {
  test('finds variables in the subject, the content and link URLs', async () => {
    const result = await usedVariablePaths(
      {
        content: contentOf(paragraph(text('Hi {{ customer.name }},'), link('{{trackingUrl}}', 'Track'))),
        subject: 'Order {{ orderNumber }}',
      },
      {},
    )
    expect(result).toEqual({
      ok: true,
      subject: [['orderNumber']],
      template: [['orderNumber'], ['customer', 'name'], ['trackingUrl']],
      withLayout: [['orderNumber'], ['customer', 'name'], ['trackingUrl']],
    })
  })

  test('counts variables in conditions and loops, and leaves out loop and assigned variables', async () => {
    const result = await usedVariablePaths(
      {
        content: contentOf(
          paragraph(text('{% if customer.vip %}Thanks!{% endif %}')),
          paragraph(text('{% for item in items %}{{ item.title }} {{ forloop.index }}{% endfor %}')),
          paragraph(text('{% assign total = items.size %}{{ total }} {{ items[0].title }} {{ items[i].title }}')),
        ),
        subject: 'x',
      },
      {},
    )
    expect(result.ok && result.template).toEqual([
      ['customer', 'vip'],
      ['items'],
      ['items', 'size'],
      ['items', 0, 'title'],
      ['items', '*', 'title'],
      ['i'],
    ])
  })

  test('adds the variables of the layout the template uses to withLayout only', async () => {
    const result = await usedVariablePaths(
      { content: contentOf(paragraph(text('{{ a }}'))), layout: 'default', subject: 'x' },
      { defaultLayout: 'branded', layouts: { branded: { html: '{{ content }} {{ siteName }}' } } },
    )
    expect(result).toEqual({ ok: true, subject: [], template: [['a']], withLayout: [['a'], ['siteName']] })
  })

  test('reports a template that does not parse', async () => {
    const result = await usedVariablePaths({ content: contentOf(paragraph(text('{% if %}'))), subject: 'x' }, {})
    expect(result.ok).toBe(false)
  })
})

describe('schemaChecksApply', () => {
  test('only for the default LiquidJS engine without a custom renderer', () => {
    expect(schemaChecksApply({})).toBe(true)
    expect(schemaChecksApply({ templateEngine: 'liquidjs' })).toBe(true)
    expect(schemaChecksApply({ templateEngine: 'mustache' })).toBe(false)
    expect(schemaChecksApply({ templateEngine: 'simple' })).toBe(false)
    expect(schemaChecksApply({ templateRenderer: (source) => source })).toBe(false)
  })
})

describe('checkTemplateAgainstSchema', () => {
  const schema: TemplateSchema = {
    variables: {
      orderNumber: { type: 'string', required: true },
      siteName: { type: 'string', required: true },
    },
  }

  test('a required variable used only by the layout counts as used, a typo is reported', async () => {
    const result = await checkTemplateAgainstSchema(
      { content: contentOf(paragraph(text('{{ ordrNumber }}'))), subject: 'Order {{ orderNumber }}' },
      schema,
      { defaultLayout: 'branded', layouts: { branded: { html: '{{ content }} {{ siteName }}' } } },
    )
    expect(result).toEqual({
      status: 'checked',
      warnings: [expect.objectContaining({ field: 'content', kind: 'unknown', path: 'ordrNumber' })],
    })
  })

  test('a variable the subject uses is attached to the subject', async () => {
    const result = await checkTemplateAgainstSchema(
      { content: contentOf(paragraph(text('{{ siteName }}'))), subject: 'Order {{ ordrNumber }}' },
      schema,
      {},
    )
    expect(result.warnings).toEqual([
      expect.objectContaining({ field: 'subject', kind: 'unknown', path: 'ordrNumber' }),
      expect.objectContaining({ field: 'content', kind: 'unused', path: 'orderNumber' }),
    ])
  })

  test('is skipped for other engines', async () => {
    const result = await checkTemplateAgainstSchema({ content: contentOf(), subject: '{{ x }}' }, schema, {
      templateEngine: 'mustache',
    })
    expect(result).toEqual({ status: 'skipped', warnings: [] })
  })

  test('says so when the template does not parse', async () => {
    const result = await checkTemplateAgainstSchema({ content: contentOf(), subject: '{{ x' }, schema, {})
    expect(result.status).toBe('error')
  })
})
