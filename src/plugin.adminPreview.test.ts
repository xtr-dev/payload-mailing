import type { Config } from 'payload'

import { describe, expect, it } from 'vitest'

import Emails from './collections/Emails.js'
import { previewTemplateHandler } from './endpoints/previewTemplate.js'
import { emailPreviewField } from './index.js'
import { mailingPlugin } from './plugin.js'

/**
 * Locks in the documented asymmetry of the `adminPreview` flag:
 *
 *   - `adminPreview: false` omits the preview UI fields (sampleVariables, preview)
 *     from the email-templates collection, BUT the POST /mailing/preview-template
 *     endpoint is still registered unconditionally.
 *
 *   - `adminPreview: true` (or omitted, which defaults to true) includes the
 *     preview UI fields in the collection.
 *
 * The endpoint must always be present because external tooling may call it
 * directly even when the in-admin component is disabled.
 *
 * The same flag covers the stored-email preview on the emails collection (the
 * `htmlPreview` UI field), which the second half of this file tests: `false`
 * removes both previews, and `{ templates, emails }` turns them off one at a
 * time.
 */

const buildResult = (pluginConfig: Record<string, unknown> = {}) => {
  return mailingPlugin(pluginConfig as never)({ collections: [] } as unknown as Config)
}

const getTemplatesFields = (result: ReturnType<typeof buildResult>) => {
  const collections = result.collections || []
  const templates = collections.find((c) => c.slug === 'email-templates')!
  return templates.fields
}

const hasField = (fields: unknown[], name: string) =>
  fields.some(
    (f) => typeof f === 'object' && f !== null && 'name' in f && (f as { name: string }).name === name,
  )

const getPreviewEndpoint = (result: ReturnType<typeof buildResult>) => {
  const endpoints = result.endpoints || []
  return endpoints.find(
    (e) =>
      typeof e === 'object' &&
      e !== null &&
      'path' in e &&
      (e as { path: string }).path === '/mailing/preview-template' &&
      'method' in e &&
      (e as { method: string }).method === 'post',
  )
}

describe('adminPreview flag', () => {
  describe('adminPreview: false', () => {
    it('omits sampleVariables and preview UI fields from the templates collection', () => {
      const result = buildResult({ adminPreview: false })
      const fields = getTemplatesFields(result)

      expect(hasField(fields, 'sampleVariables')).toBe(false)
      expect(hasField(fields, 'preview')).toBe(false)
    })

    it('still registers the POST /mailing/preview-template endpoint', () => {
      const result = buildResult({ adminPreview: false })
      const endpoint = getPreviewEndpoint(result)

      expect(endpoint).toBeDefined()
      expect((endpoint as { handler: unknown }).handler).toBe(previewTemplateHandler)
    })
  })

  describe('adminPreview: true', () => {
    it('includes sampleVariables and preview UI fields in the templates collection', () => {
      const result = buildResult({ adminPreview: true })
      const fields = getTemplatesFields(result)

      expect(hasField(fields, 'sampleVariables')).toBe(true)
      expect(hasField(fields, 'preview')).toBe(true)
    })
  })

  describe('adminPreview omitted (default)', () => {
    it('includes preview UI fields — default is enabled', () => {
      const result = buildResult()
      const fields = getTemplatesFields(result)

      expect(hasField(fields, 'sampleVariables')).toBe(true)
      expect(hasField(fields, 'preview')).toBe(true)
    })

    it('still registers the preview endpoint', () => {
      const result = buildResult()
      const endpoint = getPreviewEndpoint(result)

      expect(endpoint).toBeDefined()
    })
  })
})

const EMAIL_PREVIEW_COMPONENT = '@xtr-dev/payload-mailing/client#EmailPreview'

const getEmailsFields = (result: ReturnType<typeof buildResult>, slug = 'emails') =>
  (result.collections || []).find((c) => c.slug === slug)!.fields

const fieldNames = (fields: unknown[]) =>
  fields.map((f) => (typeof f === 'object' && f !== null && 'name' in f ? (f as { name: string }).name : undefined))

describe('stored-email preview on the emails collection', () => {
  it('is a ui field with the client component, right above the html field, by default', () => {
    const fields = getEmailsFields(buildResult())
    const names = fieldNames(fields)

    expect(names.indexOf('htmlPreview')).toBe(names.indexOf('html') - 1)
    expect(fields[names.indexOf('htmlPreview')]).toMatchObject({
      name: 'htmlPreview',
      type: 'ui',
      admin: { components: { Field: EMAIL_PREVIEW_COMPONENT } },
    })
  })

  it('does not change the exported Emails collection', () => {
    buildResult()
    expect(hasField(Emails.fields, 'htmlPreview')).toBe(false)
  })

  it('is left out with adminPreview: false', () => {
    expect(hasField(getEmailsFields(buildResult({ adminPreview: false })), 'htmlPreview')).toBe(false)
  })

  it('is left out with adminPreview: { emails: false }, which keeps the template preview', () => {
    const result = buildResult({ adminPreview: { emails: false } })

    expect(hasField(getEmailsFields(result), 'htmlPreview')).toBe(false)
    expect(hasField(getTemplatesFields(result), 'preview')).toBe(true)
    expect(hasField(getTemplatesFields(result), 'sampleVariables')).toBe(true)
  })

  it('stays with adminPreview: { templates: false }, which removes the template preview', () => {
    const result = buildResult({ adminPreview: { templates: false } })

    expect(hasField(getEmailsFields(result), 'htmlPreview')).toBe(true)
    expect(hasField(getTemplatesFields(result), 'preview')).toBe(false)
    expect(hasField(getTemplatesFields(result), 'sampleVariables')).toBe(false)
  })

  it('is added to a renamed collection', () => {
    expect(hasField(getEmailsFields(buildResult({ collections: { emails: 'outbox' } }), 'outbox'), 'htmlPreview')).toBe(true)
  })

  it('is added to host fields that extend the plugin\'s, also when html is replaced by another field type', () => {
    const fields = Emails.fields.map((field) =>
      'name' in field && field.name === 'html' ? { name: 'html', type: 'code' as const, localized: true } : field,
    )
    const result = buildResult({
      collections: { emails: { fields: [...fields, { name: 'order', type: 'text' }] } },
    })
    const names = fieldNames(getEmailsFields(result))

    expect(names.indexOf('htmlPreview')).toBe(names.indexOf('html') - 1)
    expect(names).toContain('order')
  })

  it('is not added to host fields without a top-level html field', () => {
    const result = buildResult({
      collections: { emails: { fields: [{ name: 'subject', type: 'text' }, { name: 'body', type: 'textarea' }] } },
    })

    expect(fieldNames(getEmailsFields(result))).toEqual(['subject', 'body'])
  })

  it('is not added a second time when the host fields already have a field of that name', () => {
    const own = emailPreviewField({ htmlField: 'html', textField: 'plain' })
    const result = buildResult({
      collections: { emails: { fields: [{ name: 'html', type: 'textarea' }, own] } },
    })
    const fields = getEmailsFields(result)

    expect(fieldNames(fields)).toEqual(['html', 'htmlPreview'])
    expect(fields[1]).toBe(own)
  })
})

describe('emailPreviewField', () => {
  it('uses the plain import-map path when no field names are given', () => {
    expect(emailPreviewField()).toEqual({
      name: 'htmlPreview',
      type: 'ui',
      admin: { components: { Field: EMAIL_PREVIEW_COMPONENT }, disableListColumn: true },
    })
  })

  it('passes other field names and its own name to the component', () => {
    expect(emailPreviewField({ name: 'rendered', htmlField: 'body', textField: 'plain' })).toMatchObject({
      name: 'rendered',
      admin: {
        components: {
          Field: { clientProps: { htmlField: 'body', textField: 'plain' }, path: EMAIL_PREVIEW_COMPONENT },
        },
      },
    })
  })
})

const ADDRESS_LIST_CELL = '@xtr-dev/payload-mailing/client#AddressListCell'

const cellOf = (fields: unknown[], name: string) =>
  (fields.find((f) => (f as { name?: string }).name === name) as { admin?: { components?: { Cell?: unknown } } })
    ?.admin?.components?.Cell

describe('list cell of the address fields', () => {
  // Payload's own cell prints a text field with several values as JSON,
  // `["ada@example.com"]`, so these fields need a cell of the plugin.
  it.each(['to', 'cc', 'bcc'])('is set on %s by default', (name) => {
    expect(cellOf(getEmailsFields(buildResult()), name)).toBe(ADDRESS_LIST_CELL)
  })

  it('stays with adminPreview: { emails: false }, which only turns the preview off', () => {
    expect(cellOf(getEmailsFields(buildResult({ adminPreview: { emails: false } })), 'to')).toBe(ADDRESS_LIST_CELL)
  })

  it('is left out with adminPreview: false, for an app without a regenerated import map', () => {
    const fields = getEmailsFields(buildResult({ adminPreview: false }))
    for (const name of ['to', 'cc', 'bcc']) {
      expect(cellOf(fields, name)).toBeUndefined()
    }
  })

  it('does not change the exported Emails collection', () => {
    buildResult()
    expect(cellOf(Emails.fields, 'to')).toBeUndefined()
  })

  it('goes on a host field list that keeps the address fields, and leaves a cell of the host alone', () => {
    const fields = getEmailsFields(
      buildResult({
        collections: {
          emails: {
            fields: [
              { name: 'to', type: 'text', hasMany: true },
              { name: 'cc', type: 'text', admin: { components: { Cell: './HostCell' } }, hasMany: true },
              // One address in a plain text field: Payload's cell shows it as it is.
              { name: 'bcc', type: 'text' },
            ],
          },
        },
      }),
    )
    expect(cellOf(fields, 'to')).toBe(ADDRESS_LIST_CELL)
    expect(cellOf(fields, 'cc')).toBe('./HostCell')
    expect(cellOf(fields, 'bcc')).toBeUndefined()
  })
})

const EMAIL_JOBS_CELL = '@xtr-dev/payload-mailing/client#EmailJobsCell'
const EMAIL_JOBS_FIELD = '@xtr-dev/payload-mailing/client#EmailJobsField'

interface JobsFieldAdmin {
  components?: { Cell?: unknown; Field?: unknown }
  disabled?: boolean
}

const jobsAdminOf = (fields: unknown[]) =>
  (fields.find((f) => (f as { name?: string }).name === 'jobs') as { admin?: JobsFieldAdmin } | undefined)?.admin

const defaultColumnsOf = (result: ReturnType<typeof buildResult>, slug = 'emails') =>
  (result.collections || []).find((c) => c.slug === slug)!.admin?.defaultColumns

describe('admin components of the jobs field', () => {
  // Payload's own cell and field for a relationship fetch the related
  // documents, and `payload-jobs` refuses that request to every user by
  // default. The plugin's components show the ids without a request.
  it('are the plugin\'s cell and field by default, with jobs as a list column', () => {
    const result = buildResult()

    expect(jobsAdminOf(getEmailsFields(result))).toMatchObject({
      components: { Cell: EMAIL_JOBS_CELL, Field: EMAIL_JOBS_FIELD },
      readOnly: true,
    })
    expect(jobsAdminOf(getEmailsFields(result))?.disabled).toBeUndefined()
    expect(defaultColumnsOf(result)).toContain('jobs')
  })

  it('stay with adminPreview: { emails: false }, which only turns the preview off', () => {
    const admin = jobsAdminOf(getEmailsFields(buildResult({ adminPreview: { emails: false } })))

    expect(admin?.components).toEqual({ Cell: EMAIL_JOBS_CELL, Field: EMAIL_JOBS_FIELD })
  })

  it('are left out with adminPreview: false, which takes the field out of the admin panel instead', () => {
    const result = buildResult({ adminPreview: false })
    const admin = jobsAdminOf(getEmailsFields(result))

    expect(admin?.components).toBeUndefined()
    expect(admin?.disabled).toBe(true)
    expect(defaultColumnsOf(result)).toEqual(['subject', 'to', 'status', 'scheduledAt', 'sentAt'])
  })

  it('keep the field in the API with adminPreview: false', () => {
    const jobs = getEmailsFields(buildResult({ adminPreview: false })).find(
      (f) => (f as { name?: string }).name === 'jobs',
    )

    expect(jobs).toMatchObject({ type: 'relationship', hasMany: true, relationTo: 'payload-jobs', virtual: true })
    expect((jobs as { hidden?: boolean }).hidden).toBeUndefined()
  })

  it('do not change the exported Emails collection', () => {
    buildResult()
    buildResult({ adminPreview: false })

    expect(jobsAdminOf(Emails.fields)?.components).toBeUndefined()
    expect(jobsAdminOf(Emails.fields)?.disabled).toBeUndefined()
    expect(Emails.admin?.defaultColumns).toContain('jobs')
  })

  it('go on a renamed collection', () => {
    const fields = getEmailsFields(buildResult({ collections: { emails: 'outbox' } }), 'outbox')

    expect(jobsAdminOf(fields)?.components).toEqual({ Cell: EMAIL_JOBS_CELL, Field: EMAIL_JOBS_FIELD })
  })

  it('leave a component of the host alone and fill in the other one', () => {
    const fields = Emails.fields.map((field) =>
      'name' in field && field.name === 'jobs'
        ? { ...field, admin: { ...field.admin, components: { Cell: './HostJobsCell' } } }
        : field,
    )
    const admin = jobsAdminOf(getEmailsFields(buildResult({ collections: { emails: { fields } } })))

    expect(admin?.components).toEqual({ Cell: './HostJobsCell', Field: EMAIL_JOBS_FIELD })
  })

  it('leave a host field named jobs alone when it is not the virtual relationship to payload-jobs', () => {
    const own = { name: 'jobs', type: 'relationship' as const, hasMany: true, relationTo: 'payload-jobs' }
    const withComponents = getEmailsFields(buildResult({ collections: { emails: { fields: [own] } } }))
    const withoutComponents = getEmailsFields(
      buildResult({ adminPreview: false, collections: { emails: { fields: [own] } } }),
    )

    expect(withComponents[0]).toBe(own)
    expect(withoutComponents[0]).toBe(own)
  })

  it('keep the field in the admin panel with adminPreview: false when the host set admin.disabled to false', () => {
    const fields = Emails.fields.map((field) =>
      'name' in field && field.name === 'jobs' ? { ...field, admin: { ...field.admin, disabled: false } } : field,
    )
    const admin = jobsAdminOf(
      getEmailsFields(buildResult({ adminPreview: false, collections: { emails: { fields } } })),
    )

    expect(admin?.disabled).toBe(false)
    expect(admin?.components).toBeUndefined()
  })

  it('leave the default columns of the host alone', () => {
    const result = buildResult({
      adminPreview: false,
      collections: { emails: { admin: { defaultColumns: ['subject', 'jobs'] } } },
    })

    expect(defaultColumnsOf(result)).toEqual(['subject', 'jobs'])
  })
})
