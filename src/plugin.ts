import type {CollectionConfig, Config, Field, Payload} from 'payload'

import { warnIfNoTransactions } from '@xtr-dev/payload-tx'

import type { MailingContext, MailingPluginConfig } from './types/index.js'

import { EMAIL_PREVIEW_FIELD_NAME, emailPreviewField } from './collections/emailPreviewField.js'
import Emails from './collections/Emails.js'
import { createEmailTemplatesCollection, normalizeTemplateSlug } from './collections/EmailTemplates.js'
import { createTemplateSchemaHook } from './collections/templateSchemaHook.js'
import { previewTemplateHandler } from './endpoints/previewTemplate.js'
import { templateSchemaCheckHandler } from './endpoints/templateSchemaCheck.js'
import { mailingJobs } from './jobs/index.js'
import { MailingService } from './services/MailingService.js'
import { validateFormattingOptions } from './utils/formatOptions.js'
import { resolveCollectionSlug } from './utils/helpers.js'
import { createContextLogger } from './utils/logger.js'
import { schemaChecksApply } from './utils/templateUsage.js'

/**
 * Logs the slugs of the `templates` option that no template document has yet.
 * Templates are content that editors create, so a missing one is not an
 * error at startup; a send to it fails with "Template not found" as before.
 */
const logSchemasWithoutTemplate = async (payload: Payload, templatesSlug: string, slugs: string[]): Promise<void> => {
  if (slugs.length === 0) {
    return
  }
  const logger = createContextLogger(payload, 'INIT')
  try {
    const { docs } = await payload.find({
      collection: templatesSlug,
      depth: 0,
      limit: slugs.length,
      overrideAccess: true,
      pagination: false,
      where: { slug: { in: slugs } },
    })
    const found = new Set(docs.map((doc) => (doc as { slug?: unknown }).slug))
    const missing = slugs.filter((slug) => !found.has(slug))
    if (missing.length > 0) {
      logger.warn(
        `The templates option has variables for ${missing.map((slug) => `"${slug}"`).join(', ')}, but no template with that slug exists yet.`,
      )
    }
  } catch (error) {
    logger.debug(`Could not look for the templates of the templates option: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * Throws when the emails collection has drafts (`versions.drafts`), which the
 * plugin cannot work with.
 *
 * An email is claimed for a send attempt by a conditional write straight to
 * the collection's table (`claimUpdate`), which is what lets one of several
 * concurrent runs send it. With drafts, Payload reads a document at the start
 * of every update from its latest version, which that write does not change,
 * so the next update would put the old status back and a second run could
 * claim and send the same email. `claimUpdate` refuses such a collection for
 * that reason, but only when it is called, which is at the first send. This
 * check reports the same problem when the app starts, where the host sees it
 * before any email is queued.
 *
 * Versions without drafts are accepted: Payload then reads the collection's
 * own table, and the claim is seen by every later read and update.
 *
 * `versions` is taken as it appears in a collection config before or after
 * Payload sanitized it: `true` or an object without `drafts` means versions
 * only, and `drafts` is `true` or an object of draft options when enabled.
 */
const assertEmailsCollectionHasNoDrafts = (slug: string, versions: unknown): void => {
  const hasDrafts =
    typeof versions === 'object' && versions !== null && Boolean((versions as { drafts?: unknown }).drafts)
  if (!hasDrafts) {
    return
  }
  throw new Error(
    `@xtr-dev/payload-mailing: the emails collection "${slug}" has drafts enabled (versions.drafts), which is not supported. ` +
      'The plugin claims an email for sending by writing its status straight to the database, and with drafts Payload ' +
      'updates a document from its latest version, which that write does not change: the next update would undo the ' +
      'claim and the email could be sent more than once. Remove `versions.drafts` from the emails collection ' +
      '(the `collections.emails` option, or the plugin that adds it). Versions without drafts are supported.',
  )
}

/**
 * Returns the fields of the emails collection with the stored-email preview
 * placed right above the `html` field, so the rendered email comes before its
 * source in the document view.
 *
 * The fields can be the host's own (`collections.emails.fields`), so the
 * preview is only added where it has something to show and cannot clash: the
 * list must have a top-level field named `html`, of whatever type, and no
 * field that already uses the preview's name. A host whose HTML body lives
 * elsewhere adds `emailPreviewField({ htmlField })` itself.
 */
const withEmailPreview = (fields: Field[], enabled: boolean): Field[] => {
  if (!enabled) {
    return fields
  }
  const nameOf = (field: Field): string | undefined =>
    field && typeof field === 'object' && 'name' in field ? field.name : undefined
  const htmlIndex = fields.findIndex((field) => nameOf(field) === 'html')
  if (htmlIndex === -1 || fields.some((field) => nameOf(field) === EMAIL_PREVIEW_FIELD_NAME)) {
    return fields
  }
  return [...fields.slice(0, htmlIndex), emailPreviewField(), ...fields.slice(htmlIndex)]
}

/**
 * Import-map path of the list cell for the address fields. A host has this
 * entry in its import map after `payload generate:importmap`.
 */
const ADDRESS_LIST_CELL = '@xtr-dev/payload-mailing/client#AddressListCell'

/**
 * Returns the fields of the emails collection with the plugin's list cell on
 * `to`, `cc` and `bcc`, so the list view shows addresses instead of the JSON
 * that Payload prints for a text field with several values.
 *
 * Like the stored-email preview, the fields can be the host's own, so the
 * cell only goes on a top-level text field with `hasMany` under one of those
 * names, and never replaces a cell the host set.
 */
const withAddressListCells = (fields: Field[], enabled: boolean): Field[] => {
  if (!enabled) {
    return fields
  }
  return fields.map((field) => {
    if (
      field.type !== 'text' ||
      !field.hasMany ||
      !['bcc', 'cc', 'to'].includes(field.name) ||
      field.admin?.components?.Cell
    ) {
      return field
    }
    return {
      ...field,
      admin: { ...field.admin, components: { ...field.admin?.components, Cell: ADDRESS_LIST_CELL } },
    } as typeof field
  })
}

/**
 * Import-map paths of the list cell and the form field of an email's `jobs`.
 * A host has these entries in its import map after `payload generate:importmap`.
 */
const EMAIL_JOBS_CELL = '@xtr-dev/payload-mailing/client#EmailJobsCell'
const EMAIL_JOBS_FIELD = '@xtr-dev/payload-mailing/client#EmailJobsField'

/**
 * Whether a field is the plugin's `jobs` field: a top-level virtual
 * relationship of that name to Payload's jobs collection. The fields can be
 * the host's own, where a field named `jobs` may be something else.
 */
const isEmailJobsField = (field: Field): field is Extract<Field, { type: 'relationship' }> =>
  field.type === 'relationship' &&
  field.name === 'jobs' &&
  field.relationTo === 'payload-jobs' &&
  field.virtual === true

/**
 * Returns the fields of the emails collection with the `jobs` field made
 * safe to show to a user who cannot read `payload-jobs`.
 *
 * Payload's own cell and form field for a relationship fetch the related
 * documents through the REST API. Payload's jobs collection denies read to
 * everyone by default, so on a host that left it so each of those requests
 * is answered with 403. The plugin's components (see
 * src/components/EmailJobs.tsx) show the job ids without a request for such
 * a user and hand over to Payload's components for a user who can read the
 * jobs.
 *
 * With `enabled` false, for an app that does not regenerate its import map,
 * the components cannot be used. The field is then left out of the admin
 * panel (`admin.disabled`), because showing it with Payload's components
 * would bring the refused requests back. The API still returns it.
 *
 * What the host set on its own copy of the field stays: a `Cell` or `Field`
 * component, and an `admin.disabled` of either value.
 */
const withEmailJobsComponents = (fields: Field[], enabled: boolean): Field[] =>
  fields.map((field) => {
    if (!isEmailJobsField(field)) {
      return field
    }
    if (!enabled) {
      return { ...field, admin: { ...field.admin, disabled: field.admin?.disabled ?? true } } as typeof field
    }
    return {
      ...field,
      admin: {
        ...field.admin,
        components: {
          ...field.admin?.components,
          Cell: field.admin?.components?.Cell ?? EMAIL_JOBS_CELL,
          Field: field.admin?.components?.Field ?? EMAIL_JOBS_FIELD,
        },
      },
    } as typeof field
  })

export const mailingPlugin = (pluginConfig: MailingPluginConfig) => (config: Config): Config => {
  const queueName = pluginConfig.queue || 'default'

  // Fail fast on an invalid locale/currency/timeZone instead of breaking every
  // email that uses the formatDate / formatCurrency filters.
  validateFormattingOptions(pluginConfig)

  // Handle templates collection configuration
  const templatesConfig = pluginConfig.collections?.templates
  const templatesSlug = resolveCollectionSlug(templatesConfig, 'email-templates')
  const templatesOverrides = typeof templatesConfig === 'object' ? templatesConfig : {}

  // Create base templates collection with custom editor if provided. The
  // configured layout names drive the template's `layout` select options so
  // editors can only pick layouts that actually exist.
  const layoutNames = Object.keys(pluginConfig.layouts || {})
  // Both previews ship a client component that must be present in the host
  // app's importMap. They are on by default, and `adminPreview` turns them off
  // together (`false`, e.g. for apps that don't regenerate their importMap) or
  // one at a time (`{ templates: false }`, `{ emails: false }`).
  const adminPreview = pluginConfig.adminPreview
  const enablePreview =
    typeof adminPreview === 'object' && adminPreview !== null ? adminPreview.templates !== false : adminPreview !== false
  const enableEmailPreview =
    typeof adminPreview === 'object' && adminPreview !== null ? adminPreview.emails !== false : adminPreview !== false
  // The list cell of the address fields and the cell and form field of `jobs`
  // are three more components from the import map. Only `adminPreview: false`,
  // the setting for an app that does not regenerate its import map, leaves
  // them out: turning off one of the two previews says nothing about the
  // import map.
  const enableListComponents = adminPreview !== false
  const templateSchemas = pluginConfig.templates
  // A schema key is compared with stored slugs, which the slug field
  // normalises on save. A key in another form would never match a template.
  for (const slug of Object.keys(templateSchemas ?? {})) {
    const stored = normalizeTemplateSlug(slug)
    if (stored !== slug) {
      throw new Error(
        `@xtr-dev/payload-mailing: the templates option has "${slug}", which is not a template slug as it is stored. Use "${stored}"`,
      )
    }
  }
  const hasTemplateSchemas = Boolean(templateSchemas && Object.keys(templateSchemas).length > 0)
  const baseTemplatesCollection = createEmailTemplatesCollection(
    pluginConfig.richTextEditor,
    layoutNames,
    enablePreview,
    hasTemplateSchemas && templateSchemas
      ? {
          checks: schemaChecksApply(pluginConfig) ? 'liquidjs' : 'skipped',
          engine: pluginConfig.templateRenderer ? 'a custom templateRenderer' : (pluginConfig.templateEngine ?? 'liquidjs'),
          mode: pluginConfig.templateSchemaWarnings === 'block' ? 'block' : 'warn',
          schemas: templateSchemas,
          // The panel is a client component from the import map, like the
          // previews, so `adminPreview: false` leaves it out too.
          showPanel: adminPreview !== false,
        }
      : undefined,
  )

  const templatesCollection = {
    ...baseTemplatesCollection,
    slug: templatesSlug,
    ...templatesOverrides,
    // Ensure admin config is properly merged
    admin: {
      ...baseTemplatesCollection.admin,
      ...templatesOverrides.admin,
    },
    // Ensure access config is properly merged
    access: {
      ...baseTemplatesCollection.access,
      ...templatesOverrides.access,
    },
    // The schema check runs next to the host's own hooks.
    hooks: hasTemplateSchemas
      ? {
          ...templatesOverrides.hooks,
          beforeChange: [...(templatesOverrides.hooks?.beforeChange ?? []), createTemplateSchemaHook(pluginConfig)],
        }
      : templatesOverrides.hooks,
  } satisfies CollectionConfig

  // Handle emails collection configuration
  const emailsConfig = pluginConfig.collections?.emails
  const emailsSlug = resolveCollectionSlug(emailsConfig, 'emails')
  const emailsOverrides = typeof emailsConfig === 'object' ? emailsConfig : {}

  const emailsCollection = {
    ...Emails,
    slug: emailsSlug,
    ...emailsOverrides,
    // Ensure admin config is properly merged
    admin: {
      ...Emails.admin,
      // Without its components the `jobs` field is not in the admin panel
      // (see withEmailJobsComponents), so it cannot be a column either.
      defaultColumns: enableListComponents
        ? Emails.admin?.defaultColumns
        : Emails.admin?.defaultColumns?.filter((column) => column !== 'jobs'),
      ...emailsOverrides.admin,
    },
    // Ensure access config is properly merged
    access: {
      ...Emails.access,
      ...emailsOverrides.access,
    },
    fields: withEmailPreview(
      // Update relationship fields to point to correct templates collection
      withEmailJobsComponents(
        withAddressListCells(emailsOverrides.fields || Emails.fields, enableListComponents),
        enableListComponents,
      ).map((field: Field) => {
        if (field &&
            typeof field === 'object' &&
            'name' in field &&
            field.name === 'template' &&
            field.type === 'relationship') {
          return {
            ...field,
            relationTo: templatesSlug,
          } as typeof field
        }
        return field
      }),
      enableEmailPreview,
    ),
  } satisfies CollectionConfig

  // Reported while the config is built, so that every way of starting the app
  // (the server, a migration, `payload generate:types`) fails with the reason.
  assertEmailsCollectionHasNoDrafts(emailsSlug, emailsCollection.versions)

  // Filter out any existing collections with the same slugs to prevent duplicates
  const existingCollections = (config.collections || []).filter(
    (collection) => collection.slug !== templatesSlug && collection.slug !== emailsSlug
  )

  return {
    ...config,
    collections: [
      ...existingCollections,
      templatesCollection,
      emailsCollection,
    ],
    endpoints: [
      ...(config.endpoints || []),
      {
        handler: previewTemplateHandler,
        method: 'post',
        path: '/mailing/preview-template',
      },
      ...(hasTemplateSchemas
        ? [{ handler: templateSchemaCheckHandler, method: 'post' as const, path: '/mailing/check-template-variables' }]
        : []),
    ],
    jobs: {
      ...(config.jobs || {}),
      tasks: [
        ...(config.jobs?.tasks || []),
        ...mailingJobs,
      ],
    },
    onInit: async (payload: any) => {
      // A plugin listed after this one can still turn drafts on, which the
      // check made while the config was built cannot see. Payload's final
      // config for the collection can, and it is checked before anything else
      // so that neither the host's onInit nor a send runs on such a collection.
      assertEmailsCollectionHasNoDrafts(emailsSlug, payload.collections?.[emailsSlug]?.config?.versions)

      if (pluginConfig.initOrder === 'after' && config.onInit) {
        await config.onInit(payload)
      }

      // Initialize mailing service with proper payload instance
      const mailingService = new MailingService(payload, pluginConfig)

      // Add mailing context to payload for developer access
      ;(payload).mailing = {
        collections: {
          emails: emailsSlug,
          templates: templatesSlug,
        },
        config: pluginConfig,
        payload,
        service: mailingService,
      } as MailingContext

      if (pluginConfig.initOrder !== 'after' && config.onInit) {
        await config.onInit(payload)
      }

      // An email and its send job are two documents, and `sendEmail` with a
      // `req` relies on the caller's transaction to undo both. Payload's
      // adapters run without transactions silently (SQLite by default, MongoDB
      // without a replica set), so the host is told once at startup. The check
      // is only advice: when it cannot be made, the plugin starts as it would
      // have without it.
      await logSchemasWithoutTemplate(payload, templatesSlug, Object.keys(templateSchemas ?? {}))

      try {
        await warnIfNoTransactions(payload, { plugin: '@xtr-dev/payload-mailing' })
      } catch (error) {
        createContextLogger(payload, 'INIT').debug(
          `Could not check whether the database has transactions: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
    },
  }
}
