import { describe, expect, test } from 'vitest'

import type { TemplateSchema } from './variableSchema.js'

import { perPart } from './perPart.js'
import {
  checkTemplateVariables,
  findSchemaWarnings,
  TemplateVariablesError,
  validateTemplateVariables,
} from './variableSchema.js'

const orderShipped: TemplateSchema = {
  variables: {
    customer: {
      type: 'object',
      fields: {
        name: { type: 'string', required: true },
        vip: { type: 'boolean' },
      },
      required: true,
    },
    items: {
      type: 'array',
      items: { type: 'object', fields: { quantity: { type: 'number' }, title: { type: 'string' } } },
    },
    orderNumber: { type: 'string', description: 'Shown in the subject', required: true },
    shippedAt: { type: 'date' },
    supportEmail: { type: 'email' },
    trackingUrl: { type: 'url' },
  },
}

const valid = {
  customer: { name: 'Ada', vip: true },
  items: [{ quantity: 2, title: 'Pen' }],
  orderNumber: 'A-1',
  shippedAt: '2026-12-14T10:00:00Z',
  supportEmail: 'help@example.com',
  trackingUrl: 'https://track.example.com/A-1',
}

describe('checkTemplateVariables', () => {
  test('accepts variables that match the schema', () => {
    expect(checkTemplateVariables(orderShipped, valid)).toEqual([])
  })

  test('accepts unknown extra variables', () => {
    expect(checkTemplateVariables(orderShipped, { ...valid, somethingElse: 1 })).toEqual([])
  })

  test('names each missing required variable, nested ones by their path', () => {
    expect(checkTemplateVariables(orderShipped, { customer: {} })).toEqual([
      'customer.name is required (string) but missing',
      'orderNumber is required (string) but missing',
    ])
  })

  test('treats null and empty strings as missing, as the admin Required flag does', () => {
    expect(checkTemplateVariables(orderShipped, { ...valid, orderNumber: '' })).toEqual([
      'orderNumber is required (string) but missing',
    ])
    expect(checkTemplateVariables(orderShipped, { ...valid, orderNumber: null })).toEqual([
      'orderNumber is required (string) but missing',
    ])
  })

  test('does not check the fields of an optional object that was not passed', () => {
    const schema: TemplateSchema = {
      variables: { address: { type: 'object', fields: { city: { type: 'string', required: true } } } },
    }
    expect(checkTemplateVariables(schema, {})).toEqual([])
  })

  test('names wrong types with the type that was expected and the one passed', () => {
    expect(
      checkTemplateVariables(orderShipped, {
        ...valid,
        customer: { name: 42, vip: 'yes' },
        items: [{ quantity: '2', title: 'Pen' }, 'x'],
        orderNumber: 7,
        shippedAt: 'not a date',
        supportEmail: 'Ada <ada@example.com>',
        trackingUrl: '/relative',
      }),
    ).toEqual([
      'customer.name must be a string, got number',
      'customer.vip must be a boolean, got string',
      'items[0].quantity must be a number, got string',
      'items[1] must be an object, got string',
      'orderNumber must be a string, got number',
      'shippedAt must be a date (a Date or a date string), got string',
      'supportEmail must be an email address, got string',
      'trackingUrl must be an absolute http or https URL, got string',
    ])
  })

  test('accepts a Date object for a date', () => {
    expect(checkTemplateVariables(orderShipped, { ...valid, shippedAt: new Date() })).toEqual([])
    expect(checkTemplateVariables(orderShipped, { ...valid, shippedAt: new Date('nope') })).toEqual([
      'shippedAt must be a date (a Date or a date string), got an invalid Date',
    ])
  })

  test('rejects arrays and NaN where an object or number is expected', () => {
    expect(checkTemplateVariables(orderShipped, { ...valid, customer: [] })).toEqual([
      'customer must be an object, got array',
    ])
    expect(checkTemplateVariables(orderShipped, { ...valid, items: [{ quantity: Number.NaN }] })).toEqual([
      'items[0].quantity must be a number, got NaN',
    ])
  })

  test('checks both parts of a perPart value', () => {
    expect(checkTemplateVariables(orderShipped, { ...valid, orderNumber: perPart({ html: '<b>A-1</b>', text: 'A-1' }) })).toEqual([])
    expect(checkTemplateVariables(orderShipped, { ...valid, trackingUrl: perPart({ html: 'https://x.example', text: 'nope' }) })).toEqual([
      'trackingUrl must be an absolute http or https URL, got string',
    ])
  })

  test('looks up a dotted schema name as a nested path, the way the template reads it', () => {
    const schema: TemplateSchema = { variables: { 'user.name': { type: 'string', required: true } } }
    expect(checkTemplateVariables(schema, { user: { name: 'Ada' } })).toEqual([])
    expect(checkTemplateVariables(schema, { user: {} })).toEqual(['user.name is required (string) but missing'])
  })

  test('refuses a flat dotted key, which the template would render as empty', () => {
    const required: TemplateSchema = { variables: { 'user.name': { type: 'string', required: true } } }
    expect(checkTemplateVariables(required, { 'user.name': 'Ada' })).toEqual([
      'user.name was passed as the key "user.name", which the template does not read. Pass it nested: { user: { name } }',
    ])
    const optional: TemplateSchema = { variables: { customer: { type: 'object', fields: { 'address.city': { type: 'string' } } } } }
    expect(checkTemplateVariables(optional, { customer: { 'address.city': 'Delft' } })).toEqual([
      'customer.address.city was passed as the key "address.city", which the template does not read. Pass it nested: { address: { city } }',
    ])
  })

  test('a url accepts http and https by default, other schemes when listed', () => {
    const schema: TemplateSchema = { variables: { link: { type: 'url' }, mail: { type: 'url', schemes: ['mailto'] } } }
    expect(checkTemplateVariables(schema, { link: 'http://x.example', mail: 'mailto:a@example.com' })).toEqual([])
    expect(checkTemplateVariables(schema, { link: 'mailto:a@example.com', mail: 'https://x.example' })).toEqual([
      'link must be an absolute http or https URL, got string',
      'mail must be an absolute mailto URL, got string',
    ])
    expect(checkTemplateVariables(schema, { link: 'javascript:alert(1)' })).toEqual([
      'link must be an absolute http or https URL, got string',
    ])
  })

  test('never quotes a value in a message', () => {
    const messages = checkTemplateVariables(orderShipped, {
      ...valid,
      shippedAt: 'secret-date',
      supportEmail: 'Ada Lovelace <ada@private.example>',
      trackingUrl: 'secret-url',
    })
    expect(messages.join(' ')).not.toMatch(/secret|Lovelace|private/)
  })

  test('counts send-time variables as provided and does not check their type', () => {
    const schema: TemplateSchema = { variables: { token: { type: 'url', required: true } } }
    expect(checkTemplateVariables(schema, { token: '~~placeholder~~' }, { sendTimeNames: ['token'] })).toEqual([])
    expect(checkTemplateVariables(schema, {}, { sendTimeNames: ['token'] })).toEqual([])
  })

})

describe('inherited object members', () => {
  test('are not values: an omitted optional variable named like one passes, a required one is missing', () => {
    // Built from entries: TypeScript reads a `constructor` key in an object
    // literal as Object's own constructor.
    const schema: TemplateSchema = {
      variables: Object.fromEntries([
        ['constructor', { type: 'string' }],
        ['meta.toString', { type: 'string' }],
        ['valueOf', { type: 'string', required: true }],
      ]) as TemplateSchema['variables'],
    }
    expect(checkTemplateVariables(schema, { meta: {} })).toEqual(['valueOf is required (string) but missing'])
  })
})

describe('validateTemplateVariables', () => {
  test('throws a TemplateVariablesError naming the template and every problem', () => {
    let thrown: unknown
    try {
      validateTemplateVariables('order-shipped', orderShipped, { customer: { name: 'Ada' }, orderNumber: 3 })
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(TemplateVariablesError)
    const error = thrown as TemplateVariablesError
    expect(error.templateSlug).toBe('order-shipped')
    expect(error.problems).toEqual(['orderNumber must be a string, got number'])
    expect(error.message).toBe(
      'Template "order-shipped" was given invalid variables: orderNumber must be a string, got number',
    )
  })

  test('does nothing for valid variables', () => {
    expect(() => validateTemplateVariables('order-shipped', orderShipped, valid)).not.toThrow()
  })
})

describe('findSchemaWarnings', () => {
  const used = (...paths: string[]) =>
    paths.map((path) => path.split('.').map((segment) => (/^\d+$/.test(segment) ? Number(segment) : segment)))

  test('no warnings when the template uses what the schema provides', () => {
    expect(
      findSchemaWarnings(orderShipped, used('orderNumber', 'customer.name', 'customer.vip', 'items', 'trackingUrl')),
    ).toEqual([])
  })

  test('warns about a variable the schema does not provide, at any depth', () => {
    expect(findSchemaWarnings(orderShipped, used('orderNumber', 'customer.name', 'ordrNumber', 'customer.nmae'))).toEqual([
      {
        kind: 'unknown',
        message: '"ordrNumber" is used in the template, but the code does not provide it. Check for a typo.',
        path: 'ordrNumber',
      },
      {
        kind: 'unknown',
        message: '"customer.nmae" is used in the template, but the code does not provide it. Check for a typo.',
        path: 'customer.nmae',
      },
    ])
  })

  test('accepts array indexes, loop variables and size/first/last', () => {
    expect(
      findSchemaWarnings(orderShipped, [
        ['orderNumber'],
        ['customer', 'name'],
        ['items', 0, 'title'],
        ['items', '*', 'quantity'],
        ['items', 'size'],
        ['items', 'first', 'title'],
        ['orderNumber', 'size'],
      ]),
    ).toEqual([])
    expect(findSchemaWarnings(orderShipped, [['orderNumber'], ['customer', 'name'], ['items', 0, 'price']])).toEqual([
      expect.objectContaining({ kind: 'unknown', path: 'items[0].price' }),
    ])
  })

  test('warns about a required variable the template never uses', () => {
    expect(findSchemaWarnings(orderShipped, used('customer.name'))).toEqual([
      {
        kind: 'unused',
        message: '"orderNumber" is required by the code, but the template never uses it.',
        path: 'orderNumber',
      },
    ])
  })

  test('a whole object in the template counts as using its required fields', () => {
    expect(findSchemaWarnings(orderShipped, used('orderNumber', 'customer'))).toEqual([])
  })

  test('a required field of an optional object is not reported as unused', () => {
    const schema: TemplateSchema = {
      variables: { address: { type: 'object', fields: { city: { type: 'string', required: true } } } },
    }
    expect(findSchemaWarnings(schema, [])).toEqual([])
  })

  test('works with dotted schema names', () => {
    const schema: TemplateSchema = { variables: { 'user.name': { type: 'string', required: true } } }
    expect(findSchemaWarnings(schema, used('user.name'))).toEqual([])
    expect(findSchemaWarnings(schema, used('user.email'))).toEqual([
      expect.objectContaining({ kind: 'unknown', path: 'user.email' }),
      expect.objectContaining({ kind: 'unused', path: 'user.name' }),
    ])
  })
})
