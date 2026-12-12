import type { CollectionConfig, Payload, PayloadRequest, SendEmailOptions } from 'payload'

import { afterAll, beforeAll, describe, expect, test } from 'vitest'

import type { BaseEmailDocument, ResolveSendTimeVariablesArgs } from '../src/index.js'
import type { TestApp } from './helpers.js'

import { ImmediateProcessingError, processAllEmails, processEmails, sendEmail } from '../src/index.js'
import { jobsOfEmail, startApp } from './helpers.js'

// The use case: an order confirmation with a link that opens the order without
// signing in. The token in that link must reach the customer and nobody who
// can read the emails or payload-jobs collections.

/** Part of every token, so one search finds any of them in what the database holds. */
const SECRET_MARK = 'S3CR3T'
/** A token with every character that HTML escaping changes. */
const tokenOf = (orderNumber: string) => `${SECRET_MARK}&<"'>-${orderNumber}`
const escapedTokenOf = (orderNumber: string) => `${SECRET_MARK}&amp;&lt;&quot;&#39;&gt;-${orderNumber}`

const Orders: CollectionConfig = {
  slug: 'orders',
  fields: [
    { name: 'orderNumber', type: 'text', required: true },
    { name: 'customerEmail', type: 'text', required: true },
    { name: 'accessToken', type: 'text', required: true },
  ],
}

/** The emails collection with the host's link to the order an email is about. */
const emailsWithOrder = async () => {
  const { Emails } = await import('../src/index.js')
  return {
    fields: [...Emails.fields, { name: 'order', type: 'relationship' as const, relationTo: 'orders' }],
  }
}

const template = {
  name: 'Order confirmation',
  slug: 'order-confirmation',
  content: {
    root: {
      type: 'root',
      children: [
        {
          type: 'paragraph',
          children: [{ type: 'text', text: 'Hi {{ firstName }}, open {{ siteUrl }}/orders/{{ orderNumber }}?t={{ orderToken }} to follow your order.', version: 1 }],
          direction: 'ltr',
          format: '',
          indent: 0,
          version: 1,
        },
      ],
      direction: 'ltr',
      format: '',
      indent: 0,
      version: 1,
    },
  },
  subject: 'Order {{ orderNumber }} [{{ orderToken }}]',
  variables: [{ name: 'orderToken', required: true }],
}

interface Host {
  /** Every call of the resolver in this instance. */
  calls: ResolveSendTimeVariablesArgs[]
  /** Every call of beforeSend in this instance. */
  hookCalls: { context: { payload?: Payload; req?: PayloadRequest }; email: BaseEmailDocument; options: SendEmailOptions }[]
  /** Makes the resolver throw this until it is set back to `undefined`. */
  resolverError?: Error
}

/**
 * One "process" of the host app: a Payload instance whose resolver reads the
 * token from the order the email is related to. All instances started with the
 * same `name` share a database and nothing else.
 */
const startHost = async (name: string, plugin: Record<string, unknown> = {}): Promise<{ app: TestApp; host: Host }> => {
  const host: Host = { calls: [], hookCalls: [] }
  const app = await startApp({
    name,
    collections: [Orders],
    plugin: {
      beforeSend: (options, email, context) => {
        host.hookCalls.push({ context, email, options })
        return { ...options, headers: { 'X-Hook': 'ran' } }
      },
      collections: { emails: await emailsWithOrder() },
      resolveSendTimeVariables: (args) => {
        host.calls.push(args)
        if (host.resolverError) {
          throw host.resolverError
        }
        // From here on, the resolver of the README's order-link example.
        const { email } = args
        const order = (email as { order?: { accessToken: string; customerEmail: string } | null }).order
        if (!order || typeof order !== 'object') {
          throw new Error('The order this email is about no longer exists')
        }
        const recipients = [...email.to, ...(email.cc ?? []), ...(email.bcc ?? [])]
        if (recipients.some((address) => address !== order.customerEmail)) {
          throw new Error('An order link is only sent to the address on its order')
        }
        return { orderToken: order.accessToken }
      },
      retryAttempts: 3,
      retryDelay: 0,
      ...plugin,
    },
  })
  return { app, host }
}

const seedTemplate = (payload: Payload) => payload.create({ collection: 'email-templates', data: template })

let orderCount = 0
const sendOrderEmail = async (payload: Payload, options: { processImmediately?: boolean } = {}) => {
  const orderNumber = `K${++orderCount}`
  const order = await payload.create({
    collection: 'orders',
    data: { accessToken: tokenOf(orderNumber), customerEmail: 'customer@example.com', orderNumber },
  })
  const send = () =>
    sendEmail(payload, {
      data: { order: order.id, to: 'customer@example.com' } as never,
      ...options,
      template: {
        sendTimeVariables: ['orderToken'],
        slug: template.slug,
        variables: { firstName: 'Ada & Co', orderNumber, siteUrl: 'https://shop.test' },
      },
    })
  return { order, orderNumber, send }
}

/**
 * Everything the database holds about emails and jobs, read below the Local
 * API (no hooks, no access control, no field selection), as one string.
 */
const storedEmailsAndJobs = async (payload: Payload): Promise<string> => {
  const emails = await payload.db.find({ collection: 'emails', limit: 0, pagination: false })
  const jobs = await payload.db.find({ collection: 'payload-jobs', limit: 0, pagination: false })
  return JSON.stringify({ emails: emails.docs, jobs: jobs.docs })
}

const sentTo = (app: TestApp, orderNumber: string) =>
  app.sent.filter((message) => String(message.subject).startsWith(`Order ${orderNumber} `))

describe('send-time variables', () => {
  let app: TestApp
  let host: Host
  let payload: Payload

  beforeAll(async () => {
    ;({ app, host } = await startHost('send-time'))
    payload = app.payload
    await seedTemplate(payload)
  })

  afterAll(async () => {
    await payload.destroy()
  })

  test('the stored email and its job hold a placeholder, the delivered message the value', async () => {
    const { order, orderNumber, send } = await sendOrderEmail(payload)
    const email = await send()

    // What an admin, the REST API or a "view email" screen reads.
    const stored = await payload.findByID({ id: email.id, collection: 'emails', depth: 0 })
    const placeholder = (stored.variables as Record<string, string>).orderToken
    expect(placeholder).toMatch(/^~~send-time\.orderToken\.[0-9a-f]{32}~~$/)
    expect(stored.html).toContain(`https://shop.test/orders/${orderNumber}?t=${placeholder} `)
    expect(stored.text).toContain(`?t=${placeholder} `)
    expect(stored.subject).toBe(`Order ${orderNumber} [${placeholder}]`)
    expect(stored.variables).toEqual({ firstName: 'Ada & Co', orderNumber, orderToken: placeholder, siteUrl: 'https://shop.test' })
    expect(await storedEmailsAndJobs(payload)).not.toContain(SECRET_MARK)
    expect((await jobsOfEmail(payload, email.id))[0].input).toEqual({ attempts: 0, emailId: String(email.id) })

    await payload.jobs.run({ limit: 10 })

    const [message] = sentTo(app, orderNumber)
    // Escaped in the HTML body like the ordinary variable next to it, and as
    // it is in the text body and the subject.
    expect(message.html).toContain(`Hi Ada &amp; Co, open https://shop.test/orders/${orderNumber}?t=${escapedTokenOf(orderNumber)} to`)
    expect(message.text).toContain(`Hi Ada & Co, open https://shop.test/orders/${orderNumber}?t=${tokenOf(orderNumber)} to`)
    expect(message.subject).toBe(`Order ${orderNumber} [${tokenOf(orderNumber)}]`)
    expect(JSON.stringify(message)).not.toContain('~~send-time')

    // After the send the database still has the placeholder and no token.
    const after = await payload.findByID({ id: email.id, collection: 'emails', depth: 0 })
    expect(after).toMatchObject({ html: stored.html, status: 'sent', subject: stored.subject, text: stored.text, variables: stored.variables })
    expect(await storedEmailsAndJobs(payload)).not.toContain(SECRET_MARK)

    // The resolver got what it needs to find the value again.
    const call = host.calls[host.calls.length - 1]
    expect(call.names).toEqual(['orderToken'])
    expect(call.payload).toBe(payload)
    expect(String(call.email.id)).toBe(String(email.id))
    expect((call.email as { order?: { id: unknown } }).order?.id).toBe(order.id)
    // A job run has a request, and the resolver and beforeSend get that one.
    expect(call.req?.payload).toBe(payload)
    const hookCall = host.hookCalls[host.hookCalls.length - 1]
    expect(hookCall.context.payload).toBe(payload)
    expect(hookCall.context.req).toBe(call.req)
    // beforeSend saw the final message, and what it returned was sent, not stored.
    expect(hookCall.options.text).toContain(tokenOf(orderNumber))
    expect(hookCall.email.html).toBe(stored.html)
    expect(message.headers).toEqual({ 'X-Hook': 'ran' })
    expect(JSON.stringify(after)).not.toContain('X-Hook')
  })

  test('a failed delivery is retried with values resolved again, and the token is not stored in between', async () => {
    const { order, orderNumber, send } = await sendOrderEmail(payload)
    const email = await send()
    const callsBefore = host.calls.length

    app.setSendError(new Error('smtp down'))
    await payload.jobs.run({ limit: 10 })
    app.setSendError(undefined)

    expect(host.calls.length).toBe(callsBefore + 1)
    expect(await payload.findByID({ id: email.id, collection: 'emails' })).toMatchObject({ attempts: 1, error: 'smtp down', status: 'pending' })
    expect(await storedEmailsAndJobs(payload)).not.toContain(SECRET_MARK)

    // The token changes between the attempts; the retry must use the new one.
    const rotated = `${SECRET_MARK}-rotated-${orderNumber}`
    await payload.update({ id: order.id, collection: 'orders', data: { accessToken: rotated } })
    await payload.jobs.run({ limit: 10 })

    expect(host.calls.length).toBe(callsBefore + 2)
    const messages = sentTo(app, orderNumber)
    expect(messages).toHaveLength(1)
    expect(messages[0].text).toContain(`?t=${rotated} `)
    expect(await payload.findByID({ id: email.id, collection: 'emails' })).toMatchObject({ attempts: 1, status: 'sent' })
    expect(await storedEmailsAndJobs(payload)).not.toContain(SECRET_MARK)
  })

  test('a resolver that throws fails the attempt like a failed delivery: nothing is sent, and the retry sends', async () => {
    const { orderNumber, send } = await sendOrderEmail(payload)
    const email = await send()

    host.resolverError = new Error('orders service is down')
    await payload.jobs.run({ limit: 10 })
    host.resolverError = undefined

    expect(sentTo(app, orderNumber)).toHaveLength(0)
    expect(await payload.findByID({ id: email.id, collection: 'emails' })).toMatchObject({
      attempts: 1,
      error: 'resolveSendTimeVariables failed: orders service is down',
      status: 'pending',
    })
    // The retry job carries the same input as any other: ids and a count.
    const jobs = await jobsOfEmail(payload, email.id)
    expect(jobs.map((job) => job.input)).toContainEqual({ attempts: 1, emailId: String(email.id) })

    await payload.jobs.run({ limit: 10 })

    expect(sentTo(app, orderNumber)).toHaveLength(1)
    expect(sentTo(app, orderNumber)[0].text).toContain(tokenOf(orderNumber))
    expect(await payload.findByID({ id: email.id, collection: 'emails' })).toMatchObject({ status: 'sent' })
  })

  test('without a value the email is never sent and ends up failed once its attempts are used', async () => {
    const { order, orderNumber, send } = await sendOrderEmail(payload)
    const email = await send()
    // The order is gone, so the resolver has no token to return.
    await payload.delete({ id: order.id, collection: 'orders' })

    for (let attempt = 0; attempt < 4; attempt++) {
      await payload.jobs.run({ limit: 10 })
    }

    expect(sentTo(app, orderNumber)).toHaveLength(0)
    expect(app.sent.some((message) => JSON.stringify(message).includes('~~send-time'))).toBe(false)
    expect(await payload.findByID({ id: email.id, collection: 'emails' })).toMatchObject({
      attempts: 3,
      error: 'resolveSendTimeVariables failed: The order this email is about no longer exists',
      status: 'failed',
    })
  })

  test('a copied placeholder in an email to someone else does not get that person the token', async () => {
    const { order, orderNumber, send } = await sendOrderEmail(payload)
    const original = await send()
    await payload.jobs.run({ limit: 10 })
    expect(sentTo(app, orderNumber)).toHaveLength(1)

    // What staff with create access on emails could do: copy the stored body,
    // placeholder included, into an email to themselves for the same order.
    const copy = await payload.create({
      collection: 'emails',
      data: {
        html: original.html,
        order: order.id,
        subject: `Order ${orderNumber} copied`,
        text: original.text,
        to: ['staff@example.com'],
      } as never,
    })
    await payload.jobs.run({ limit: 10 })

    expect(app.sent.filter((message) => JSON.stringify(message.to).includes('staff@example.com'))).toHaveLength(0)
    expect(await payload.findByID({ id: copy.id, collection: 'emails' })).toMatchObject({
      error: 'resolveSendTimeVariables failed: An order link is only sent to the address on its order',
      status: 'pending',
    })
    // Take it out of the queue so later tests do not retry it.
    await payload.delete({ id: copy.id, collection: 'emails' })
  })

  test('processEmails and processAllEmails resolve the values too, without a request', async () => {
    const first = await sendOrderEmail(payload)
    await first.send()
    await processEmails(payload)
    expect(sentTo(app, first.orderNumber)[0].text).toContain(tokenOf(first.orderNumber))
    expect(host.calls[host.calls.length - 1].req).toBeUndefined()
    expect(host.hookCalls[host.hookCalls.length - 1].context.req).toBeUndefined()

    const second = await sendOrderEmail(payload)
    await second.send()
    await processAllEmails(payload)
    expect(sentTo(app, second.orderNumber)[0].text).toContain(tokenOf(second.orderNumber))
    expect(await storedEmailsAndJobs(payload)).not.toContain(SECRET_MARK)
  })

  test('processImmediately sends the value and returns the stored email with the placeholder', async () => {
    const { orderNumber, send } = await sendOrderEmail(payload, { processImmediately: true })

    const email = await send()

    expect(email.status).toBe('sent')
    expect(JSON.stringify([email.subject, email.html, email.text, email.variables])).not.toContain(SECRET_MARK)
    expect(email.html).toContain('~~send-time.orderToken.')
    expect(sentTo(app, orderNumber)[0].html).toContain(escapedTokenOf(orderNumber))
  })

  test('a failed immediate send reports the error without the token', async () => {
    const { orderNumber, send } = await sendOrderEmail(payload, { processImmediately: true })

    // A transport that quotes the message it refused.
    app.setSendError(new Error(`554 refused: ${tokenOf(orderNumber)} / ${escapedTokenOf(orderNumber)}`))
    const error = await send().catch((caught: unknown) => caught)
    app.setSendError(undefined)

    expect(error).toBeInstanceOf(ImmediateProcessingError)
    const failed = error as ImmediateProcessingError
    expect(failed.email.error).toBe('554 refused: [send-time variable orderToken] / [send-time variable orderToken]')
    const { error: storedError, html, subject, text, variables } = failed.email
    expect(JSON.stringify([failed.message, storedError, subject, html, text, variables])).not.toContain(SECRET_MARK)
    expect(await storedEmailsAndJobs(payload)).not.toContain(SECRET_MARK)
  })

  test('an email stored without send-time variables is sent as it is and the resolver is not asked', async () => {
    // Stored the way a version before this feature stored it, including text
    // that only resembles a placeholder.
    const lookalike = `~~send-time.orderToken.${'0'.repeat(32)}~~`
    const email = await payload.create({
      collection: 'emails',
      data: { html: `<p>Old ${lookalike}</p>`, subject: 'Order OLD stored earlier', text: `Old ${lookalike}`, to: ['customer@example.com'] },
    })

    await payload.jobs.run({ limit: 10 })

    expect(host.calls.filter((call) => String(call.email.id) === String(email.id))).toHaveLength(0)
    expect(sentTo(app, 'OLD')[0]).toMatchObject({ html: `<p>Old ${lookalike}</p>`, text: `Old ${lookalike}` })
    expect(await payload.findByID({ id: email.id, collection: 'emails' })).toMatchObject({ status: 'sent' })
  })
})

describe('send-time variables across processes', () => {
  test('an email queued by one instance is sent, with its value, by an instance started afterwards', async () => {
    const first = await startHost('send-time-restart')
    await seedTemplate(first.app.payload)
    const { orderNumber, send } = await sendOrderEmail(first.app.payload)
    const email = await send()
    expect(await storedEmailsAndJobs(first.app.payload)).not.toContain(SECRET_MARK)
    await first.app.payload.destroy()

    // A new instance on the same database: its own plugin config, resolver,
    // mailing service and email adapter. All it has of the send is the rows.
    const second = await startHost('send-time-restart')
    try {
      expect(second.app.payload).not.toBe(first.app.payload)
      await second.app.payload.jobs.run({ limit: 10 })

      expect(first.host.calls).toHaveLength(0)
      expect(first.app.sent).toHaveLength(0)
      expect(second.host.calls).toHaveLength(1)
      const [message] = sentTo(second.app, orderNumber)
      expect(message.text).toContain(`?t=${tokenOf(orderNumber)} `)
      expect(message.html).toContain(`?t=${escapedTokenOf(orderNumber)} `)
      expect(await second.app.payload.findByID({ id: email.id, collection: 'emails' })).toMatchObject({ status: 'sent' })
      expect(await storedEmailsAndJobs(second.app.payload)).not.toContain(SECRET_MARK)
    } finally {
      await second.app.payload.destroy()
    }
  })

  test('an instance without a resolver does not send the placeholder', async () => {
    const first = await startHost('send-time-no-resolver')
    await seedTemplate(first.app.payload)
    const { send } = await sendOrderEmail(first.app.payload)
    const email = await send()
    await first.app.payload.destroy()

    const second = await startHost('send-time-no-resolver', { resolveSendTimeVariables: undefined, retryAttempts: 1 })
    try {
      await second.app.payload.jobs.run({ limit: 10 })

      expect(second.app.sent).toHaveLength(0)
      const stored = await second.app.payload.findByID({ id: email.id, collection: 'emails' })
      expect(stored.status).toBe('failed')
      expect(stored.error).toMatch(/uses send-time variables \(orderToken\) but the mailing plugin has no resolveSendTimeVariables option/)
    } finally {
      await second.app.payload.destroy()
    }
  })
})
