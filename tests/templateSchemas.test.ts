import type { Payload } from 'payload'

import { createLocalReq, ValidationError } from 'payload'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

import { templateSchemaCheckHandler } from '../src/endpoints/templateSchemaCheck.js'
import { createMailer, defineTemplates, sendEmail, TemplateVariablesError } from '../src/index.js'
import { startApp } from './helpers.js'

/**
 * Variable schemas from code (the `templates` option) on a real database:
 * what a send is refused for, that nothing is created then, how the schema
 * and the Variables declared on a template document interact, and the save
 * check in both modes.
 */

const lexical = (...texts: string[]) => ({
  root: {
    type: 'root',
    children: texts.map((text) => ({
      type: 'paragraph',
      children: [{ type: 'text', detail: 0, format: 0, mode: 'normal', style: '', text, version: 1 }],
      direction: 'ltr',
      format: '',
      indent: 0,
      version: 1,
    })),
    direction: 'ltr',
    format: '',
    indent: 0,
    version: 1,
  },
})

const templates = defineTemplates({
  'order-shipped': {
    variables: {
      customer: {
        type: 'object',
        description: 'The person the order is for',
        fields: { name: { type: 'string', required: true } },
        required: true,
      },
      items: { type: 'array', items: { type: 'object', fields: { title: { type: 'string' } } } },
      orderNumber: { type: 'string', description: 'Shown in the subject', required: true },
      trackingUrl: { type: 'url' },
    },
  },
})

const orderShipped = {
  name: 'Order shipped',
  slug: 'order-shipped',
  content: lexical(
    'Hi {{ customer.name }},',
    '{% for item in items %}{{ item.title }}{% endfor %}',
    '{% if trackingUrl %}Track it at {{ trackingUrl }}{% endif %}',
  ),
  subject: 'Order {{ orderNumber }} is on its way',
  // Declared in the admin panel before the code schema existed. The schema
  // replaces it, so this Required flag is not enforced for the slug.
  variables: [{ name: 'legacyRequired', required: true }],
}

// No code schema: behaves as before the option existed.
const welcome = {
  name: 'Welcome',
  slug: 'welcome',
  content: lexical('Hello {{ firstName }}'),
  subject: 'Welcome {{ firstName }}',
  variables: [{ name: 'firstName', required: true }],
}

const openAccess = { create: () => true, delete: () => true, read: () => true, update: () => true }

const countEmails = async (payload: Payload) => (await payload.count({ collection: 'emails' })).totalDocs

describe('templates option (warn mode)', () => {
  let payload: Payload

  beforeAll(async () => {
    ;({ payload } = await startApp({
      name: 'template_schemas',
      plugin: { collections: { templates: { access: openAccess } }, templates },
    }))
    await payload.create({ collection: 'email-templates', data: orderShipped })
    await payload.create({ collection: 'email-templates', data: welcome })
  })

  afterAll(async () => {
    await payload?.destroy()
  })

  test('a send that matches the schema is created, extra variables included', async () => {
    const email = await sendEmail(payload, {
      data: { to: 'ada@example.com' },
      template: {
        slug: 'order-shipped',
        variables: {
          customer: { name: 'Ada' },
          extra: 'allowed',
          items: [{ title: 'Pen' }],
          orderNumber: 'A-1',
          trackingUrl: 'https://track.example.com/A-1',
        },
      },
    })
    expect(email.subject).toBe('Order A-1 is on its way')
    expect(email.html).toContain('Track it at https://track.example.com/A-1')
  })

  test('a missing required variable or a wrong type refuses the send before an email exists', async () => {
    const before = await countEmails(payload)
    const attempt = sendEmail(payload, {
      data: { to: 'ada@example.com' },
      template: {
        slug: 'order-shipped',
        variables: { customer: { name: 7 }, items: 'Pen', trackingUrl: 'not a url' },
      },
    })
    await expect(attempt).rejects.toBeInstanceOf(TemplateVariablesError)
    await expect(attempt).rejects.toMatchObject({
      problems: [
        'customer.name must be a string, got number',
        'items must be an array, got string',
        'orderNumber is required (string) but missing',
        'trackingUrl must be an absolute http or https URL, got string',
      ],
      templateSlug: 'order-shipped',
    })
    expect(await countEmails(payload)).toBe(before)
  })

  test('the Required flags declared on the document are not enforced for a slug with a schema', async () => {
    // `legacyRequired` is not passed and the send goes through.
    await expect(
      sendEmail(payload, {
        data: { to: 'ada@example.com' },
        template: { slug: 'order-shipped', variables: { customer: { name: 'Ada' }, orderNumber: 'A-2' } },
      }),
    ).resolves.toMatchObject({ subject: 'Order A-2 is on its way' })
  })

  test('a template without a schema behaves as before: its declared Required variables are enforced', async () => {
    const before = await countEmails(payload)
    await expect(
      sendEmail(payload, { data: { to: 'ada@example.com' }, template: { slug: 'welcome', variables: { firstName: 3 } } }),
    ).resolves.toMatchObject({ subject: 'Welcome 3' })
    await expect(
      sendEmail(payload, { data: { to: 'ada@example.com' }, template: { slug: 'welcome', variables: {} } }),
    ).rejects.toThrow('Missing required template variable(s) for template "welcome": firstName')
    expect(await countEmails(payload)).toBe(before + 1)
  })

  test('a flat dotted key is refused, because the template would render it as empty', async () => {
    const before = await countEmails(payload)
    await expect(
      sendEmail(payload, {
        data: { to: 'ada@example.com' },
        template: { slug: 'order-shipped', variables: { 'customer.name': 'Ada', customer: {}, orderNumber: 'A-9' } },
      }),
    ).rejects.toMatchObject({ problems: ['customer.name is required (string) but missing'] })
    expect(await countEmails(payload)).toBe(before)
  })

  test('createMailer sends through the same checks', async () => {
    const mailer = createMailer(templates)
    await expect(
      mailer.sendEmail(payload, {
        data: { to: 'ada@example.com' },
        template: { slug: 'order-shipped', variables: { customer: { name: 'Ada' }, orderNumber: 'A-3' } },
      }),
    ).resolves.toMatchObject({ subject: 'Order A-3 is on its way' })
  })

  test('the declared Variables are read-only for a slug with a schema, and writable otherwise', async () => {
    const update = async (slug: string) => {
      const { docs } = await payload.find({ collection: 'email-templates', where: { slug: { equals: slug } } })
      return payload.update({
        id: docs[0].id,
        collection: 'email-templates',
        data: { variables: [{ name: 'changed', required: false }] },
        overrideAccess: false,
      })
    }
    expect((await update('order-shipped')).variables).toMatchObject([{ name: 'legacyRequired', required: true }])
    expect((await update('welcome')).variables).toMatchObject([{ name: 'changed', required: false }])

    // Put welcome's Required variable back for the other tests.
    const { docs } = await payload.find({ collection: 'email-templates', where: { slug: { equals: 'welcome' } } })
    await payload.update({ id: docs[0].id, collection: 'email-templates', data: { variables: welcome.variables } })
  })

  test('the check endpoint reports typos and unused required variables, and nothing for other slugs', async () => {
    const check = async (data: Record<string, unknown>) => {
      const req = await createLocalReq({ user: { id: 1, collection: 'users' } as never }, payload)
      req.data = data
      const response = await templateSchemaCheckHandler(req)
      return { body: (await response.json()) as Record<string, unknown>, status: response.status }
    }

    expect(
      await check({ slug: 'Order Shipped', content: orderShipped.content, subject: 'Order {{ ordrNumber }}' }),
    ).toEqual({
      body: {
        status: 'checked',
        warnings: [
          {
            field: 'subject',
            kind: 'unknown',
            message: '"ordrNumber" is used in the template, but the code does not provide it. Check for a typo.',
            path: 'ordrNumber',
          },
          {
            field: 'content',
            kind: 'unused',
            message: '"orderNumber" is required by the code, but the template never uses it.',
            path: 'orderNumber',
          },
        ],
      },
      status: 200,
    })
    expect(await check({ slug: 'order-shipped', content: orderShipped.content, subject: orderShipped.subject })).toEqual({
      body: { status: 'checked', warnings: [] },
      status: 200,
    })
    expect(await check({ slug: 'welcome', content: welcome.content, subject: '{{ anything }}' })).toEqual({
      body: { status: 'none', warnings: [] },
      status: 200,
    })
  })

  test('a template with warnings is saved in warn mode', async () => {
    const { docs } = await payload.find({ collection: 'email-templates', where: { slug: { equals: 'order-shipped' } } })
    const saved = await payload.update({
      id: docs[0].id,
      collection: 'email-templates',
      data: { subject: 'Order {{ ordrNumber }}' },
    })
    expect(saved.subject).toBe('Order {{ ordrNumber }}')
    await payload.update({ id: docs[0].id, collection: 'email-templates', data: { subject: orderShipped.subject } })
  })
})

describe('templates option (block mode)', () => {
  let payload: Payload

  beforeAll(async () => {
    ;({ payload } = await startApp({
      name: 'template_schemas_block',
      plugin: { templates, templateSchemaWarnings: 'block' },
    }))
  })

  afterAll(async () => {
    await payload?.destroy()
  })

  test('a template with a typo or an unused required variable cannot be saved', async () => {
    const attempt = payload.create({
      collection: 'email-templates',
      data: { ...orderShipped, subject: 'Order {{ ordrNumber }}' },
    })
    await expect(attempt).rejects.toBeInstanceOf(ValidationError)
    await expect(attempt).rejects.toMatchObject({
      data: {
        errors: [
          {
            message: '"ordrNumber" is used in the template, but the code does not provide it. Check for a typo.',
            path: 'subject',
          },
          { message: '"orderNumber" is required by the code, but the template never uses it.', path: 'content' },
        ],
      },
    })
    expect((await payload.count({ collection: 'email-templates' })).totalDocs).toBe(0)
  })

  test('a template that matches its schema is saved, and so is a template without one', async () => {
    await expect(payload.create({ collection: 'email-templates', data: orderShipped })).resolves.toMatchObject({
      slug: 'order-shipped',
    })
    await expect(
      payload.create({ collection: 'email-templates', data: { ...welcome, subject: '{{ whatever }}' } }),
    ).resolves.toMatchObject({ slug: 'welcome' })
  })

  test('an update that introduces a typo is refused', async () => {
    const { docs } = await payload.find({ collection: 'email-templates', where: { slug: { equals: 'order-shipped' } } })
    await expect(
      payload.update({ id: docs[0].id, collection: 'email-templates', data: { content: lexical('{{ customer.nmae }}') } }),
    ).rejects.toBeInstanceOf(ValidationError)
  })
})
