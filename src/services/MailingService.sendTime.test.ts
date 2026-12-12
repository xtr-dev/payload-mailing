import { afterEach, describe, expect, test, vi } from 'vitest'

import { collectionsOfUnsupportedAdapter } from '../../tests/unsupportedAdapter.js'
import { sendTimePlaceholder } from '../utils/sendTimeVariables.js'
import { MailingService } from './MailingService.js'

const SECRET = 'unit-secret'
const TOKEN = 'tok&en<SECRET>"1"'
const TOKEN_ESCAPED = 'tok&amp;en&lt;SECRET&gt;&quot;1&quot;'
const placeholder = sendTimePlaceholder(SECRET, 'orderToken')

// The same stub as MailingService.send.test.ts, with the secret that signs the
// placeholders. `update` answers the claim and records the outcome writes.
const stubPayload = () =>
  ({
    collections: collectionsOfUnsupportedAdapter,
    db: {},
    email: { sendEmail: vi.fn().mockResolvedValue(undefined) },
    find: vi.fn().mockResolvedValue({ docs: [] }),
    findByID: vi.fn(),
    jobs: undefined,
    secret: SECRET,
    update: vi.fn().mockResolvedValue({ docs: [{ id: '1' }] }),
  }) as any

const storedEmail = (overrides: Record<string, any> = {}) => ({
  id: '1',
  attempts: 0,
  from: 'sender@example.com',
  html: `<p><a href="https://shop.test/orders/K1?t=${placeholder}">Your order</a></p>`,
  subject: `Order K1 (${placeholder})`,
  text: `Your order: https://shop.test/orders/K1?t=${placeholder}`,
  to: ['customer@example.com'],
  ...overrides,
})

const setup = (config: Record<string, any>, email = storedEmail()) => {
  const payload = stubPayload()
  payload.findByID.mockResolvedValue(email)
  return { payload, service: new MailingService(payload, config as any) }
}

/** The `data` of the last outcome write (status, error) on the stub. */
const lastOutcome = (payload: any) => payload.update.mock.calls[payload.update.mock.calls.length - 1][0].data

// Without `payload.logger` the plugin logs through the console, which lets the
// tests read everything it logged.
const captureConsole = () => {
  const spies = (['log', 'warn', 'error'] as const).map((method) => vi.spyOn(console, method).mockImplementation(() => {}))
  return () => JSON.stringify(spies.flatMap((spy) => spy.mock.calls.map((call) => call.map((arg) => (arg instanceof Error ? `${arg.message} ${arg.stack}` : arg)))))
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('processEmailItem with send-time variables', () => {
  test('the values go into the sent message: escaped in the HTML body, as they are in text and subject', async () => {
    const resolveSendTimeVariables = vi.fn().mockResolvedValue({ orderToken: TOKEN })
    const { payload, service } = setup({ resolveSendTimeVariables })

    await service.processEmailItem('1')

    const sent = payload.email.sendEmail.mock.calls[0][0]
    expect(sent.html).toBe(`<p><a href="https://shop.test/orders/K1?t=${TOKEN_ESCAPED}">Your order</a></p>`)
    expect(sent.text).toBe(`Your order: https://shop.test/orders/K1?t=${TOKEN}`)
    expect(sent.subject).toBe(`Order K1 (${TOKEN})`)
    expect(lastOutcome(payload)).toMatchObject({ error: null, status: 'sent' })
  })

  test('the resolver gets the stored email, the names, payload and the request of the run', async () => {
    const resolveSendTimeVariables = vi.fn().mockResolvedValue({ orderToken: TOKEN })
    const email = storedEmail()
    const { payload, service } = setup({ resolveSendTimeVariables }, email)
    const req = { marker: 'job request' } as any

    await service.processEmailItem('1', 'pending', undefined, { req })

    expect(resolveSendTimeVariables).toHaveBeenCalledTimes(1)
    const args = resolveSendTimeVariables.mock.calls[0][0]
    expect(args.email).toBe(email)
    expect(args.names).toEqual(['orderToken'])
    expect(args.payload).toBe(payload)
    expect(args.req).toBe(req)
  })

  test('a send without a request calls the resolver without one', async () => {
    const resolveSendTimeVariables = vi.fn().mockResolvedValue({ orderToken: TOKEN })
    const { service } = setup({ resolveSendTimeVariables })

    await service.processEmailItem('1')

    expect('req' in resolveSendTimeVariables.mock.calls[0][0]).toBe(false)
  })

  test('a subject value with line breaks cannot add a header', async () => {
    const { payload, service } = setup({ resolveSendTimeVariables: () => ({ orderToken: 'a\r\nBcc: evil@example.com' }) })

    await service.processEmailItem('1')

    expect(payload.email.sendEmail.mock.calls[0][0].subject).toBe('Order K1 (a Bcc: evil@example.com)')
  })

  test('numbers and booleans are accepted as values', async () => {
    const email = storedEmail({ subject: 's', text: `${placeholder}/${sendTimePlaceholder(SECRET, 'flag')}` })
    const { payload, service } = setup({ resolveSendTimeVariables: () => ({ flag: false, orderToken: 0 }) }, email)

    await service.processEmailItem('1')

    expect(payload.email.sendEmail.mock.calls[0][0].text).toBe('0/false')
  })

  test('beforeSend runs after the substitution and gets payload and req', async () => {
    const beforeSend = vi.fn((options: any) => ({ ...options, headers: { 'X-Seen': 'yes' } }))
    const email = storedEmail()
    const { payload, service } = setup({ beforeSend, resolveSendTimeVariables: () => ({ orderToken: TOKEN }) }, email)
    const req = { marker: 'job request' } as any

    await service.processEmailItem('1', 'pending', undefined, { req })

    const [options, hookEmail, context] = beforeSend.mock.calls[0] as any[]
    expect(options.html).toContain(TOKEN_ESCAPED)
    expect(options.text).toContain(TOKEN)
    expect(options.html).not.toContain('~~send-time')
    // The second argument is still the stored email, placeholder included.
    expect(hookEmail).toBe(email)
    expect(hookEmail.html).toContain(placeholder)
    expect(context).toEqual({ payload, req })
    expect(payload.email.sendEmail.mock.calls[0][0].headers).toEqual({ 'X-Seen': 'yes' })
  })

  test('beforeSend gets payload without send-time variables too, and no req key when there is none', async () => {
    const beforeSend = vi.fn((options: any) => options)
    const { payload, service } = setup({ beforeSend }, storedEmail({ html: '<p>plain</p>', subject: 'plain', text: 'plain' }))

    await service.processEmailItem('1')

    expect((beforeSend.mock.calls[0] as any[])[2]).toEqual({ payload })
  })

  test('nothing the attempt produced is written back: the only writes are the claim and the outcome', async () => {
    const beforeSend = (options: any) => ({ ...options, html: `${options.html}<p>added by hook</p>` })
    const { payload, service } = setup({ beforeSend, resolveSendTimeVariables: () => ({ orderToken: TOKEN }) })

    await service.processEmailItem('1')

    const written = JSON.stringify(payload.update.mock.calls)
    expect(written).not.toContain('SECRET')
    expect(written).not.toContain('added by hook')
    for (const [call] of payload.update.mock.calls) {
      expect(Object.keys(call.data)).not.toEqual(expect.arrayContaining(['html']))
      expect(call.data).not.toHaveProperty('text')
      expect(call.data).not.toHaveProperty('subject')
      expect(call.data).not.toHaveProperty('variables')
    }
  })

  describe('when the values cannot be had, the attempt fails and nothing is sent', () => {
    const failing: [string, Record<string, any>, RegExp][] = [
      ['the resolver throws', { resolveSendTimeVariables: () => { throw new Error('order 7 not found') } }, /^resolveSendTimeVariables failed: order 7 not found$/],
      ['the resolver rejects', { resolveSendTimeVariables: () => Promise.reject(new Error('db down')) }, /^resolveSendTimeVariables failed: db down$/],
      ['the resolver returns nothing', { resolveSendTimeVariables: () => undefined }, /no usable value for: orderToken$/],
      ['the resolver leaves the name out', { resolveSendTimeVariables: () => ({ other: 'x' }) }, /no usable value for: orderToken$/],
      ['the value is an empty string', { resolveSendTimeVariables: () => ({ orderToken: '' }) }, /no usable value for: orderToken$/],
      ['the value is null', { resolveSendTimeVariables: () => ({ orderToken: null }) }, /no usable value for: orderToken$/],
      ['the value is an object', { resolveSendTimeVariables: () => ({ orderToken: { secret: 'SECRET-IN-OBJECT' } }) }, /no usable value for: orderToken$/],
      ['the value is itself a placeholder', { resolveSendTimeVariables: () => ({ orderToken: placeholder }) }, /returned a send-time placeholder as a value$/],
      ['no resolver is configured', {}, /uses send-time variables \(orderToken\) but the mailing plugin has no resolveSendTimeVariables option/],
    ]

    test.each(failing)('%s', async (_name, config, expectedError) => {
      const logged = captureConsole()
      const beforeSend = vi.fn((options: any) => options)
      const { payload, service } = setup({ ...config, beforeSend, retryAttempts: 3 })
      // incrementAttempts reads the email again and writes the new count.
      await service.processEmailItem('1')

      expect(payload.email.sendEmail).not.toHaveBeenCalled()
      expect(beforeSend).not.toHaveBeenCalled()
      const outcome = lastOutcome(payload)
      // Like a failed delivery with attempts left: back to pending, error kept.
      expect(outcome.status).toBe('pending')
      expect(outcome.error).toMatch(expectedError)
      expect(payload.update.mock.calls.some(([call]: any[]) => call.data.attempts === 1)).toBe(true)
      expect(logged()).not.toContain('SECRET-IN-OBJECT')
    })

    test('the last allowed attempt leaves the email failed', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const { payload, service } = setup({ resolveSendTimeVariables: () => ({}), retryAttempts: 1 })

      await service.processEmailItem('1')

      expect(payload.email.sendEmail).not.toHaveBeenCalled()
      expect(lastOutcome(payload).status).toBe('failed')
    })
  })

  test('a second attempt asks the resolver again', async () => {
    const resolveSendTimeVariables = vi.fn()
      .mockRejectedValueOnce(new Error('not yet'))
      .mockResolvedValueOnce({ orderToken: 'second-value' })
    const { payload, service } = setup({ resolveSendTimeVariables })

    await service.processEmailItem('1')
    expect(payload.email.sendEmail).not.toHaveBeenCalled()
    await service.processEmailItem('1')

    expect(resolveSendTimeVariables).toHaveBeenCalledTimes(2)
    expect(payload.email.sendEmail.mock.calls[0][0].text).toContain('?t=second-value')
  })

  test('a transport error that quotes the message is stored and logged without the value', async () => {
    const logged = captureConsole()
    const { payload, service } = setup({ resolveSendTimeVariables: () => ({ orderToken: TOKEN }), retryAttempts: 1 })
    payload.email.sendEmail.mockImplementation((message: any) => {
      throw new Error(`550 rejected: ${message.text} / ${message.html}`)
    })

    await service.processEmailItem('1')

    const outcome = lastOutcome(payload)
    expect(outcome.status).toBe('failed')
    expect(outcome.error).toContain('?t=[send-time variable orderToken]')
    expect(JSON.stringify(payload.update.mock.calls)).not.toContain('SECRET')
    expect(logged()).not.toContain('SECRET')
  })

  test('a beforeSend error that quotes the message is stored and logged without the value', async () => {
    const logged = captureConsole()
    const beforeSend = (options: any) => {
      throw new Error(`cannot handle ${options.text}`)
    }
    const { payload, service } = setup({ beforeSend, resolveSendTimeVariables: () => ({ orderToken: TOKEN }), retryAttempts: 1 })

    await service.processEmailItem('1')

    expect(payload.email.sendEmail).not.toHaveBeenCalled()
    expect(lastOutcome(payload).error).toBe(
      'beforeSend hook failed: cannot handle Your order: https://shop.test/orders/K1?t=[send-time variable orderToken]',
    )
    expect(logged()).not.toContain('SECRET')
  })

  describe('emails without send-time variables are sent as before', () => {
    test('the resolver is not called for an email without placeholders', async () => {
      const resolveSendTimeVariables = vi.fn()
      const plain = storedEmail({ html: '<p>Hello ~~ there</p>', subject: 'Plain', text: 'Hello' })
      const { payload, service } = setup({ resolveSendTimeVariables }, plain)

      await service.processEmailItem('1')

      expect(resolveSendTimeVariables).not.toHaveBeenCalled()
      expect(payload.email.sendEmail.mock.calls[0][0]).toMatchObject({ html: plain.html, subject: 'Plain', text: 'Hello' })
    })

    test('text that only looks like a placeholder is sent as it is, with or without a resolver', async () => {
      const lookalike = `~~send-time.orderToken.${'a'.repeat(32)}~~`
      const email = storedEmail({ html: `<p>${lookalike}</p>`, subject: lookalike, text: lookalike })
      for (const config of [{}, { resolveSendTimeVariables: vi.fn() }]) {
        const { payload, service } = setup(config, email)

        await service.processEmailItem('1')

        expect(payload.email.sendEmail.mock.calls[0][0]).toMatchObject({ html: `<p>${lookalike}</p>`, subject: lookalike, text: lookalike })
        expect(lastOutcome(payload).status).toBe('sent')
        if (config.resolveSendTimeVariables) {
          expect(config.resolveSendTimeVariables).not.toHaveBeenCalled()
        }
      }
    })
  })
})

// The placeholder has to come out of every engine the way it went in, in each
// part of the message, or the send could not find it again.
describe('rendering a template with a placeholder as the variable value', () => {
  const template = {
    slug: 'order',
    content: {
      root: {
        children: [
          {
            type: 'paragraph',
            children: [
              { type: 'text', text: 'Token {{orderToken}} ' },
              {
                type: 'link',
                children: [{ type: 'text', text: 'Your order' }],
                fields: { linkType: 'custom', url: 'https://shop.test/orders/{{orderNumber}}?t={{orderToken}}' },
              },
            ],
          },
        ],
      },
    },
    subject: 'Order {{orderNumber}} {{orderToken}}',
  } as any
  const variables = { orderNumber: 'K1', orderToken: placeholder }
  const layouts = { shell: { html: '<html><body>{{content}}<i>{{orderToken}}</i></body></html>', text: '{{content}}\n--\n{{orderToken}}' } }

  const engines: [string, Record<string, any>][] = [
    ['liquidjs', { templateEngine: 'liquidjs' }],
    ['liquidjs, strict', { strictTemplates: true, templateEngine: 'liquidjs' }],
    ['mustache', { templateEngine: 'mustache' }],
    ['simple', { templateEngine: 'simple' }],
    ['a custom templateRenderer', { templateRenderer: (source: string, vars: Record<string, any>) => source.replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, key) => String(vars[key] ?? '')) }],
  ]

  test.each(engines)('%s, with a layout', async (_name, config) => {
    const service = new MailingService(stubPayload(), { ...config, defaultLayout: 'shell', layouts } as any)

    const rendered = await service.renderTemplateDocument(template, variables)

    expect(rendered.subject).toBe(`Order K1 ${placeholder}`)
    expect(rendered.html).toContain(`Token ${placeholder} `)
    expect(rendered.html).toContain(`<a href="https://shop.test/orders/K1?t=${placeholder}">Your order</a>`)
    expect(rendered.html).toContain(`<i>${placeholder}</i>`)
    expect(rendered.text).toContain(`Token ${placeholder} `)
    expect(rendered.text).toContain(`\n--\n${placeholder}`)
  })

  test('liquid {% echo %} and the raw filter leave the placeholder intact, and the send still escapes the value', async () => {
    const payload = stubPayload()
    const service = new MailingService(payload, { resolveSendTimeVariables: () => ({ orderToken: TOKEN }) } as any)
    const echoTemplate = {
      slug: 'echo',
      content: { root: { children: [{ type: 'paragraph', children: [{ type: 'text', text: '{% echo orderToken %}|{{ orderToken | raw }}' }] }] } },
      subject: 's',
    } as any

    const rendered = await service.renderTemplateDocument(echoTemplate, variables)
    expect(rendered.html).toBe(`<p>${placeholder}|${placeholder}</p>`)

    payload.findByID.mockResolvedValue(storedEmail({ html: rendered.html, subject: 's', text: rendered.text }))
    await service.processEmailItem('1')

    const sent = payload.email.sendEmail.mock.calls[0][0]
    expect(sent.html).toBe(`<p>${TOKEN_ESCAPED}|${TOKEN_ESCAPED}</p>`)
    expect(sent.text.trim()).toBe(`${TOKEN}|${TOKEN}`)
  })
})
