import { afterEach, describe, expect, test, vi } from 'vitest'

import { sendEmail } from './sendEmail.js'
import { sendTimePlaceholder } from './utils/sendTimeVariables.js'

const SECRET = 'unit-secret'
const placeholder = sendTimePlaceholder(SECRET, 'orderToken')

// A payload stub for sendEmail whose renderer shows which variables it was
// given, so the tests can tell what reached the template engine and the
// database (`create`).
const makeStubPayload = (config: Record<string, any> = { resolveSendTimeVariables: () => ({}) }) => {
  const renderTemplateDocument = vi.fn((_template: unknown, variables: Record<string, any>) =>
    Promise.resolve({
      html: `<p>${variables.orderNumber} ${variables.orderToken}</p>`,
      subject: `Order ${variables.orderNumber}`,
      text: `${variables.orderNumber} ${variables.orderToken}`,
    }),
  )
  const create = vi.fn().mockResolvedValue({ id: 'email-1' })
  const payload: any = {
    collections: { 'email-templates': {} },
    create,
    find: vi.fn().mockResolvedValue({ docs: [{ id: 'tpl-1', name: 'Order', slug: 'order', variables: [{ name: 'orderToken', required: true }] }] }),
    mailing: {
      collections: { emails: 'emails', templates: 'email-templates' },
      config,
      service: { renderTemplateDocument },
    },
    secret: SECRET,
  }
  return { create, payload, renderTemplateDocument }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('sendEmail with template.sendTimeVariables', () => {
  test('the template is rendered, and the email stored, with the placeholder', async () => {
    const { create, payload, renderTemplateDocument } = makeStubPayload()

    await sendEmail(payload, {
      data: { to: 'customer@example.com' },
      template: { slug: 'order', sendTimeVariables: ['orderToken'], variables: { orderNumber: 'K1' } },
    })

    expect(renderTemplateDocument.mock.calls[0][1]).toEqual({ orderNumber: 'K1', orderToken: placeholder })
    expect(create.mock.calls[0][0].data).toMatchObject({
      html: `<p>K1 ${placeholder}</p>`,
      text: `K1 ${placeholder}`,
      variables: { orderNumber: 'K1', orderToken: placeholder },
    })
  })

  test('a value passed for a send-time variable is dropped and the caller\'s object is not changed', async () => {
    const { create, payload, renderTemplateDocument } = makeStubPayload()
    const variables = { orderNumber: 'K1', orderToken: 'REAL-SECRET' }

    await sendEmail(payload, {
      data: { to: 'customer@example.com' },
      template: { slug: 'order', sendTimeVariables: ['orderToken', 'orderToken'], variables },
    })

    expect(JSON.stringify(renderTemplateDocument.mock.calls)).not.toContain('REAL-SECRET')
    expect(JSON.stringify(create.mock.calls)).not.toContain('REAL-SECRET')
    expect(variables.orderToken).toBe('REAL-SECRET')
  })

  test('is refused when the plugin has no resolveSendTimeVariables, before anything is stored', async () => {
    const { create, payload } = makeStubPayload({})

    await expect(
      sendEmail(payload, { data: { to: 'a@example.com' }, template: { slug: 'order', sendTimeVariables: ['orderToken'] } }),
    ).rejects.toThrow(/no resolveSendTimeVariables option/)
    expect(create).not.toHaveBeenCalled()
  })

  test.each([['order.token'], ['1st'], ['']])('refuses the name %j', async (name) => {
    const { create, payload } = makeStubPayload()

    await expect(
      sendEmail(payload, { data: { to: 'a@example.com' }, template: { slug: 'order', sendTimeVariables: [name] } }),
    ).rejects.toThrow(/Invalid send-time variable name/)
    expect(create).not.toHaveBeenCalled()
  })

  test('warns, by name only, when a listed variable is not in the rendered template', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const { payload } = makeStubPayload()

    await sendEmail(payload, {
      data: { to: 'a@example.com' },
      template: { slug: 'order', sendTimeVariables: ['orderToken', 'unused'], variables: { orderNumber: 'K1' } },
    })

    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0].join(' '))).toMatch(/Send-time variable\(s\) unused do not appear/)
  })

  test('an empty list changes nothing and needs no resolver', async () => {
    const { create, payload } = makeStubPayload({})

    await sendEmail(payload, {
      data: { to: 'a@example.com' },
      template: { slug: 'order', sendTimeVariables: [], variables: { orderNumber: 'K1', orderToken: 'plain' } },
    })

    expect(create.mock.calls[0][0].data.variables).toEqual({ orderNumber: 'K1', orderToken: 'plain' })
  })
})
