import type { Payload } from 'payload'

import { describe, expect, expectTypeOf, test, vi } from 'vitest'

import type { TemplateVariablesOf } from './mailer.js'
import type { perPart } from './utils/perPart.js'

import { createMailer, defineTemplates } from './mailer.js'
import { sendEmail } from './sendEmail.js'

vi.mock('./sendEmail.js', () => ({ sendEmail: vi.fn(() => Promise.resolve({ id: 1 })) }))

const templates = defineTemplates({
  dotted: {
    variables: {
      'address.city': { type: 'string' },
      'user.first': { type: 'string', required: true },
      'user.last': { type: 'string' },
    },
  },
  'order-shipped': {
    variables: {
      customer: { type: 'object', fields: { name: { type: 'string', required: true } }, required: true },
      items: { type: 'array', items: { type: 'object', fields: { title: { type: 'string' } } } },
      orderNumber: { type: 'string', required: true },
      shippedAt: { type: 'date' },
      total: { type: 'number' },
      trackingUrl: { type: 'url' },
    },
  },
  welcome: { variables: { firstName: { type: 'string' } } },
})

const payload = {} as Payload
const mailer = createMailer(templates)

describe('createMailer', () => {
  test('derives the variables type from the schema', () => {
    expectTypeOf<TemplateVariablesOf<(typeof templates)['order-shipped']['variables']>>().toEqualTypeOf<{
      customer: { name: ReturnType<typeof perPart<string, string>> | string }
      items?: null | readonly { title?: null | ReturnType<typeof perPart<string, string>> | string }[]
      orderNumber: ReturnType<typeof perPart<string, string>> | string
      shippedAt?: Date | null | string
      total?: null | number
      trackingUrl?: null | ReturnType<typeof perPart<string, string>> | string
    }>()
  })

  test('accepts a send that matches the schema and passes it to sendEmail unchanged', async () => {
    const options = {
      data: { to: 'ada@example.com' },
      template: {
        slug: 'order-shipped' as const,
        variables: { customer: { name: 'Ada' }, orderNumber: 'A-1', shippedAt: new Date(), total: 3 },
      },
    }
    await mailer.sendEmail(payload, options)
    expect(sendEmail).toHaveBeenCalledWith(payload, options)

    // Every variable optional: `variables` may be left out.
    await mailer.sendEmail(payload, { data: { to: 'ada@example.com' }, template: { slug: 'welcome' } })
  })

  test('a send-time variable does not have to be passed', async () => {
    await mailer.sendEmail(payload, {
      data: { to: 'ada@example.com' },
      template: { slug: 'order-shipped', sendTimeVariables: ['orderNumber'], variables: { customer: { name: 'Ada' } } },
    })
  })

  test('rejects unknown slugs, missing and mistyped variables, and unknown names', () => {
    // These calls are type-checked only (pnpm typecheck), never run.
    const typeOnly = (): void => {
      // @ts-expect-error not a slug of the schemas
      void mailer.sendEmail(payload, { data: { to: 'a@example.com' }, template: { slug: 'nope' } })
      // @ts-expect-error orderNumber is required
      void mailer.sendEmail(payload, { data: { to: 'a@example.com' }, template: { slug: 'order-shipped', variables: { customer: { name: 'Ada' } } } })
      void mailer.sendEmail(payload, {
        data: { to: 'a@example.com' },
        // @ts-expect-error total is a number
        template: { slug: 'order-shipped', variables: { customer: { name: 'Ada' }, orderNumber: 'A-1', total: '3' } },
      })
      void mailer.sendEmail(payload, {
        data: { to: 'a@example.com' },
        // @ts-expect-error ordrNumber is not in the schema
        template: { slug: 'order-shipped', variables: { customer: { name: 'Ada' }, orderNumber: 'A-1', ordrNumber: 'A-1' } },
      })
    }
    expectTypeOf(typeOnly).toBeFunction()
  })

  test('dotted names are nested objects, the shape the template reads', () => {
    type Text = ReturnType<typeof perPart<string, string>> | string
    expectTypeOf<TemplateVariablesOf<(typeof templates)['dotted']['variables']>>().toEqualTypeOf<{
      address?: { city?: null | Text } | null
      user: { first: Text; last?: null | Text }
    }>()
    const typeOnly = (): void => {
      void mailer.sendEmail(payload, {
        data: { to: 'a@example.com' },
        template: { slug: 'dotted', variables: { user: { first: 'Ada' } } },
      })
      void mailer.sendEmail(payload, {
        data: { to: 'a@example.com' },
        // @ts-expect-error a flat dotted key is not read by the template
        template: { slug: 'dotted', variables: { 'user.first': 'Ada' } },
      })
    }
    expectTypeOf(typeOnly).toBeFunction()
  })

  test('schemas that did not go through defineTemplates are refused with a hint', () => {
    const plain = { x: { variables: { a: { type: 'string', required: true } } } }
    const typeOnly = (): void => {
      // @ts-expect-error the types of `plain` are widened to string
      createMailer(plain)
    }
    expectTypeOf(typeOnly).toBeFunction()
  })

  test('the plain sendEmail still takes any slug and variables', () => {
    expectTypeOf(sendEmail).parameter(1).toMatchTypeOf<{ template?: { slug: string; variables?: Record<string, any> } }>()
  })
})
