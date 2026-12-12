import type { Field, Payload, PayloadRequest } from 'payload'

import { createLocalReq } from 'payload'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

import { previewTemplateHandler } from '../src/endpoints/previewTemplate.js'
import { Emails } from '../src/index.js'
import { sendTimePlaceholder } from '../src/utils/sendTimeVariables.js'
import { startApp } from './helpers.js'

/**
 * The two admin previews on a real database, in a host that differs from the
 * defaults in the ways that could break them: both collections are renamed,
 * the app is localized with a localized `html` field on the emails
 * collection, and there is a role that can read but not edit.
 *
 * The stored-email preview has no server side. What is tested for it is that
 * the app starts with the `ui` field on each database, and that a user with
 * read access gets the stored body, placeholders included, which is what the
 * component shows. The template preview is tested through its endpoint.
 */

type Role = 'editor' | 'viewer'
const roleOf = (req: PayloadRequest): Role | undefined => (req.user as { role?: Role } | null)?.role

const lexical = (text: string) => ({
  root: {
    type: 'root',
    children: [
      {
        type: 'paragraph',
        children: [{ type: 'text', detail: 0, format: 0, mode: 'normal', style: '', text, version: 1 }],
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
})

let payload: Payload
let editor: { id: number | string }
let viewer: { id: number | string }
let welcome: { id: number | string }
let internal: { id: number | string }

/** Calls the preview endpoint as `user` with `data` as the parsed JSON body. */
const preview = async (user: unknown, data: Record<string, unknown>) => {
  const req = await createLocalReq({ user: user as never }, payload)
  req.data = data
  const response = await previewTemplateHandler(req)
  return { body: (await response.json()) as Record<string, unknown>, status: response.status }
}

beforeAll(async () => {
  const app = await startApp({
    name: 'admin-preview',
    collections: [
      {
        slug: 'users',
        auth: true,
        fields: [{ name: 'role', type: 'select', options: ['editor', 'viewer'] }],
      },
    ],
    localization: { defaultLocale: 'en', fallback: true, locales: ['en', 'nl'] },
    plugin: {
      collections: {
        emails: {
          slug: 'outbox',
          access: { read: ({ req }) => Boolean(req.user) },
          fields: Emails.fields.map((field): Field =>
            field.type === 'textarea' && field.name === 'html' ? { ...field, localized: true } : field,
          ),
        },
        templates: {
          slug: 'mail-templates',
          access: {
            create: ({ req }) => roleOf(req) === 'editor',
            // A viewer reads every template except the one named `internal`.
            read: ({ req }) =>
              roleOf(req) === 'editor' ? true : roleOf(req) === 'viewer' ? { slug: { not_equals: 'internal' } } : false,
            update: ({ req }) => roleOf(req) === 'editor',
          },
        },
      },
    },
  })
  payload = app.payload

  const user = (role: Role) =>
    payload.create({ collection: 'users', data: { email: `${role}@example.com`, password: 'a-test-password', role } })
  editor = { ...(await user('editor')), collection: 'users' } as never
  viewer = { ...(await user('viewer')), collection: 'users' } as never

  welcome = await payload.create({
    collection: 'mail-templates',
    data: {
      name: 'Welcome',
      slug: 'welcome',
      content: lexical('Hello {{ firstName }}'),
      sampleVariables: { firstName: 'Ada' },
      subject: 'Welcome, {{ firstName }}',
    },
  })
  internal = await payload.create({
    collection: 'mail-templates',
    data: { name: 'Internal', slug: 'internal', content: lexical('Staff only'), subject: 'Internal' },
  })
})

afterAll(async () => {
  await payload.destroy()
})

describe('stored-email preview', () => {
  test('the renamed emails collection has the preview field above its localized html field', () => {
    const names = payload.collections.outbox.config.fields.map((field) => ('name' in field ? field.name : undefined))

    expect(names.indexOf('htmlPreview')).toBeGreaterThan(-1)
    expect(names.indexOf('htmlPreview')).toBe(names.indexOf('html') - 1)
  })

  test('a user with read access gets the stored body of each locale, placeholders included', async () => {
    const placeholder = sendTimePlaceholder('test-secret', 'orderToken')
    const email = await payload.create({
      collection: 'outbox',
      data: {
        html: `<p>Order link: https://shop.example.com/o?t=${placeholder}</p>`,
        // Not `pending`, so that no send job is queued for it.
        status: 'sent',
        subject: 'Order',
        text: 'Order link',
        to: ['customer@example.com'],
      },
      locale: 'en',
    })
    await payload.update({
      id: email.id,
      collection: 'outbox',
      data: { html: '<p>Bestellink</p>' },
      locale: 'nl',
    })

    const read = (locale: string) =>
      payload.findByID({ id: email.id, collection: 'outbox', locale, overrideAccess: false, user: viewer })

    expect((await read('en')).html).toBe(`<p>Order link: https://shop.example.com/o?t=${placeholder}</p>`)
    expect((await read('nl')).html).toBe('<p>Bestellink</p>')
  })
})

describe('template preview by role', () => {
  // What a reader could send to have source of their own rendered.
  const injected = { content: lexical('INJECTED {{ x | raw }}'), subject: 'INJECTED', variables: { firstName: 'Mallory', x: '<b>' } }

  test('an editor gets the draft in the request rendered', async () => {
    const { body, status } = await preview(editor, {
      content: lexical('Draft for {{ firstName }}'),
      subject: 'Draft',
      variables: { firstName: 'Grace' },
    })

    expect(status).toBe(200)
    expect(body.saved).toBeUndefined()
    expect(body.subject).toBe('Draft')
    expect(body.html).toContain('Draft for Grace')
  })

  test('a viewer gets the saved template with its saved sample variables, whatever else the request holds', async () => {
    const { body, status } = await preview(viewer, { id: welcome.id, ...injected })

    expect(status).toBe(200)
    expect(body.saved).toBe(true)
    expect(body.subject).toBe('Welcome, Ada')
    expect(body.html).toContain('Hello Ada')
    expect(JSON.stringify(body)).not.toMatch(/INJECTED|Mallory/)
  })

  test('a viewer without an id is refused, so a draft is never rendered for them', async () => {
    expect((await preview(viewer, injected)).status).toBe(403)
  })

  test('a viewer is refused a template their read access leaves out, and an id that does not exist', async () => {
    expect((await preview(viewer, { id: internal.id })).status).toBe(403)
    // An ID of the right type for the database that no template has.
    const missing = typeof welcome.id === 'number' ? 999_999 : '000000000000000000000000'
    expect((await preview(viewer, { id: missing })).status).toBe(403)
  })

  test('a logged-in user without a role is refused', async () => {
    const { id: _id, ...rest } = viewer as Record<string, unknown>
    expect((await preview({ ...rest, id: viewer.id, role: undefined }, { id: welcome.id })).status).toBe(403)
  })
})
