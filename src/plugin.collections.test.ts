import type { Config, Field } from 'payload'

import { describe, expect, it } from 'vitest'

import { mailingPlugin } from './plugin.js'

const buildPlugin = (pluginConfig: Parameters<typeof mailingPlugin>[0]) =>
  mailingPlugin(pluginConfig)({ collections: [] } as unknown as Config)

const findField = (fields: Field[], name: string) =>
  fields.find((field) => 'name' in field && field.name === name)

describe('collection slug configuration', () => {
  it('points the default email template relationship at a renamed templates collection', () => {
    const config = buildPlugin({
      collections: {
        templates: 'custom-templates',
      },
    })

    const templates = config.collections?.find(({ slug }) => slug === 'custom-templates')
    const emails = config.collections?.find(({ slug }) => slug === 'emails')
    const templateField = findField(emails?.fields || [], 'template')

    expect(templates?.slug).toBe('custom-templates')
    expect(templateField).toMatchObject({
      name: 'template',
      type: 'relationship',
      relationTo: 'custom-templates',
    })
  })

  it('remaps a caller-supplied email template relationship field', () => {
    const customTemplateField = {
      name: 'template',
      type: 'relationship',
      relationTo: 'legacy-templates',
    } as const satisfies Field

    const config = buildPlugin({
      collections: {
        emails: {
          fields: [customTemplateField],
        },
        templates: 'custom-templates',
      },
    })

    const emails = config.collections?.find(({ slug }) => slug === 'emails')
    const templateField = findField(emails?.fields || [], 'template')

    expect(templateField).toMatchObject({
      name: 'template',
      type: 'relationship',
      relationTo: 'custom-templates',
    })
  })

  it('registers the collections under the slug of an override object, and tells the service the same slug', async () => {
    const config = buildPlugin({
      collections: {
        emails: { slug: 'outbox' },
        templates: { slug: 'mail-templates' },
      },
    })

    expect(config.collections?.map(({ slug }) => slug)).toEqual(['mail-templates', 'outbox'])
    const emails = config.collections?.find(({ slug }) => slug === 'outbox')
    expect(findField(emails?.fields || [], 'template')).toMatchObject({ relationTo: 'mail-templates' })

    const payload = { db: {}, email: {} } as any
    await config.onInit!(payload)
    expect(payload.mailing.collections).toEqual({ emails: 'outbox', templates: 'mail-templates' })
  })
})

describe('drafts on the emails collection', () => {
  it.each([
    ['versions: { drafts: true }', { drafts: true }],
    ['versions: { drafts: { autosave: true } }', { drafts: { autosave: true } }],
  ])('refuses %s when the plugin is applied', (_label, versions) => {
    expect(() => buildPlugin({ collections: { emails: { versions } } })).toThrow(
      /emails collection "emails" has drafts enabled \(versions\.drafts\)/,
    )
  })

  it('names the collection by its configured slug and says what to change', () => {
    expect(() => buildPlugin({ collections: { emails: { slug: 'outbox', versions: { drafts: true } } } })).toThrow(
      /@xtr-dev\/payload-mailing: the emails collection "outbox" has drafts enabled.*sent more than once.*Remove `versions\.drafts`/s,
    )
  })

  it.each([
    ['versions: true', true],
    ['versions: { drafts: false }', { drafts: false }],
    ['versions: { maxPerDoc: 5 }', { maxPerDoc: 5 }],
  ])('accepts %s, which keeps versions without drafts', (_label, versions) => {
    const config = buildPlugin({ collections: { emails: { versions } } })

    expect(config.collections?.find(({ slug }) => slug === 'emails')?.versions).toEqual(versions)
  })

  it('accepts drafts on the templates collection', () => {
    expect(() => buildPlugin({ collections: { templates: { versions: { drafts: true } } } })).not.toThrow()
  })

  it('refuses at startup when drafts were added after the plugin was applied, before the host onInit runs', async () => {
    let hostOnInitRan = false
    const config = mailingPlugin({})({
      collections: [],
      onInit: () => {
        hostOnInitRan = true
      },
    } as unknown as Config)
    // What Payload hands to onInit when another plugin, listed after this one,
    // turned drafts on: the collection's final config has `versions.drafts`.
    const payload = {
      collections: { emails: { config: { versions: { drafts: { autosave: false }, maxPerDoc: 100 } } } },
      db: {},
      email: {},
    } as any

    await expect(config.onInit!(payload)).rejects.toThrow(/emails collection "emails" has drafts enabled/)
    expect(hostOnInitRan).toBe(false)
    expect(payload.mailing).toBeUndefined()
  })
})

describe('fields of the default emails collection', () => {
  const emailFields = () => buildPlugin({}).collections?.find(({ slug }) => slug === 'emails')?.fields || []

  it('describes attempts as what the plugin counts: the sends that failed', () => {
    // The count goes up when a send fails and stays 0 on an email that was
    // delivered at the first try, so "send attempts made" would be wrong.
    expect(findField(emailFields(), 'attempts')).toMatchObject({
      admin: { description: 'Number of failed send attempts' },
    })
  })

  it('stores nothing for jobs: the field is virtual and filled when an email is read', () => {
    const jobs = findField(emailFields(), 'jobs') as { hooks?: { afterRead?: unknown[] } } & Field
    expect(jobs).toMatchObject({
      type: 'relationship',
      admin: { readOnly: true },
      hasMany: true,
      relationTo: 'payload-jobs',
      virtual: true,
    })
    expect(jobs.hooks?.afterRead).toHaveLength(1)
  })

  it('does not look the jobs up for an email that another document refers to', () => {
    const emails = buildPlugin({}).collections?.find(({ slug }) => slug === 'emails')
    expect(emails?.defaultPopulate).not.toHaveProperty('jobs')
  })

  it.each(['to', 'cc', 'bcc', 'from', 'replyTo'])('validates %s', (name) => {
    expect(findField(emailFields(), name)).toHaveProperty('validate', expect.any(Function))
  })
})

describe('templates option slugs', () => {
  it('refuses a slug that is not stored that way, naming the stored form', async () => {
    const { mailingPlugin } = await import('./plugin.js')
    expect(() =>
      mailingPlugin({ templates: { 'Order Shipped': { variables: {} } } } as never)({ collections: [] } as never),
    ).toThrow('has "Order Shipped", which is not a template slug as it is stored. Use "order-shipped"')
  })
})
