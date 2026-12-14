import type { CollectionConfig, Field, RichTextField } from 'payload'

import { lexicalEditor } from '@payloadcms/richtext-lexical'

import type { TemplateSchemas } from '../utils/variableSchema.js'

import { schemaForSlug } from '../utils/variableSchema.js'
import { denyAllAccess } from './access.js'

/**
 * The slug as it is stored: lowercased, with every run of other characters
 * than letters and digits turned into one dash, and no dash at either end.
 */
export const normalizeTemplateSlug = (value: string): string =>
  value.toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '')

/** What the collection needs to know about the plugin's code schemas. */
export interface TemplateSchemaFieldOptions {
  /** How the editor checks a template against its schema (see `TemplateVariableSchema`). */
  checks: 'liquidjs' | 'skipped'
  /** The engine name the panel shows when checks are skipped. */
  engine: string
  mode: 'block' | 'warn'
  schemas: TemplateSchemas
  /** Whether the panel's client component may be used (it needs the import map). */
  showPanel: boolean
}

/** The stored slug a create or update ends up with, read from the data or the saved document. */
const slugOf = (data: unknown, doc: unknown): string | undefined => {
  const raw = (data as { slug?: unknown } | undefined)?.slug ?? (doc as { slug?: unknown } | undefined)?.slug
  return typeof raw === 'string' ? normalizeTemplateSlug(raw) : undefined
}

/**
 * Field access for the declared Variables: they can only be written for a
 * slug without a code schema. For a slug with one, the schema is what
 * `sendEmail` checks, so the list is shown read-only and writes to it are
 * dropped, as Payload does for any field the user may not update.
 */
const variablesAccess = (schemas: TemplateSchemas) => {
  const writable = ({ data, doc }: { data?: unknown; doc?: unknown }) => !schemaForSlug(schemas, slugOf(data, doc))
  return { create: writable, update: writable }
}

/**
 * The `ui` field with the panel that lists the variables of the template's
 * slug and the warnings of the schema check. Its props are plain data, so
 * they reach the client component as they are.
 */
const createSchemaPanelField = (options: TemplateSchemaFieldOptions): Field => ({
  name: 'variableSchema',
  type: 'ui',
  admin: {
    components: {
      Field: {
        clientProps: {
          checks: options.checks,
          engine: options.engine,
          mode: options.mode,
          schemas: options.schemas,
        },
        path: '@xtr-dev/payload-mailing/client#TemplateVariableSchema',
      },
    },
  },
})

/**
 * Builds the optional `layout` select field. Its options are derived from the
 * layout names configured in plugin options, plus an explicit "None" option so
 * a template can opt out of the plugin's `defaultLayout`. The field is omitted
 * entirely when no layouts are configured, keeping the collection schema
 * unchanged for projects that do not use layouts.
 */
const createLayoutField = (layoutNames: string[]): Field | null => {
  if (layoutNames.length === 0) {
    return null
  }

  return {
    name: 'layout',
    type: 'select',
    admin: {
      description:
        'Reusable layout to wrap this template body in. The rendered content is injected into the layout\'s {{ content }} slot. Choose "None" to send the body without a layout. When left at "Use default", the plugin\'s defaultLayout (if configured) is applied.',
    },
    defaultValue: 'default',
    options: [
      { label: 'Use default', value: 'default' },
      { label: 'None', value: 'none' },
      ...layoutNames.map((name) => ({ label: name, value: name })),
    ],
  }
}

/**
 * Builds the in-admin render-preview fields: a `sampleVariables` JSON input that
 * seeds the preview, and a `preview` UI field that renders the live HTML and
 * plain-text output via the plugin's client component. Returns an empty array
 * when the preview is disabled, leaving the collection schema unchanged.
 *
 * The component is referenced by its package client-export path so the host app
 * resolves it through its generated importMap.
 */
const createPreviewFields = (enablePreview: boolean): Field[] => {
  if (!enablePreview) {
    return []
  }

  return [
    {
      name: 'sampleVariables',
      type: 'json',
      admin: {
        description:
          'Sample variables used to render the live preview below (e.g. {"firstName": "Ada"}). Only used for previewing — not stored on sent emails.',
      },
      defaultValue: {},
    },
    {
      name: 'preview',
      type: 'ui',
      admin: {
        components: {
          Field: '@xtr-dev/payload-mailing/client#TemplatePreview',
        },
      },
    },
  ]
}

export const createEmailTemplatesCollection = (
  editor?: RichTextField['editor'],
  layoutNames: string[] = [],
  enablePreview = false,
  schemaOptions?: TemplateSchemaFieldOptions,
): CollectionConfig => ({
  slug: 'email-templates',
  // Deny all access by default; grant explicitly via the plugin's
  // `collections.templates.access` override. See src/collections/access.ts.
  access: { ...denyAllAccess },
  admin: {
    defaultColumns: ['name', 'subject', 'updatedAt'],
    group: 'Mailing',
    useAsTitle: 'name',
  },
  fields: [
    {
      name: 'name',
      type: 'text',
      admin: {
        description: 'A descriptive name for this email template',
      },
      required: true,
    },
    {
      name: 'slug',
      type: 'text',
      admin: {
        description: 'Unique identifier for this template (e.g., "welcome-email", "password-reset")',
      },
      hooks: {
        beforeChange: [
          ({ value }) => {
            if (value) {
              return normalizeTemplateSlug(value)
            }
            return value
          },
        ],
      },
      required: true,
      unique: true,
    },
    {
      name: 'subject',
      type: 'text',
      admin: {
        description: 'Email subject line. You can use Liquid variables like {{ firstName }} or {{ siteName }}.',
      },
      required: true,
    },
    {
      name: 'content',
      type: 'richText',
      admin: {
        description: 'Email content with rich text formatting. Supports Liquid variables like {{ firstName }} and filters like {{ createdAt | formatDate: "long" }}. Content is converted to HTML and plain text automatically. Set templateEngine to "mustache" or "simple" in the plugin config for alternative syntaxes.',
      },
      editor: editor || lexicalEditor({
        features: ({ defaultFeatures }) => [
          ...defaultFeatures,
        ],
      }),
      required: true,
    },
    // The panel with the code schema of the slug, right above the declared
    // Variables it replaces. Only present when the plugin has `templates`.
    ...(schemaOptions?.showPanel ? [createSchemaPanelField(schemaOptions)] : []),
    {
      name: 'variables',
      type: 'array',
      ...(schemaOptions ? { access: variablesAccess(schemaOptions.schemas) } : {}),
      admin: {
        description: schemaOptions
          ? 'Declare the variables this template expects. Variables marked Required must be supplied with a non-empty value when sending, otherwise the send is rejected before any email is queued. Leave empty to accept any variables. For a slug that has variables from code, this list is read-only and not used.'
          : 'Declare the variables this template expects. Variables marked Required must be supplied with a non-empty value when sending, otherwise the send is rejected before any email is queued. Leave empty to accept any variables.',
      },
      fields: [
        {
          name: 'name',
          type: 'text',
          admin: {
            description: 'Variable name as referenced in the template, e.g. firstName or user.name (without the {{ }}).',
          },
          required: true,
        },
        {
          name: 'required',
          type: 'checkbox',
          admin: {
            description: 'Reject sends that omit this variable or pass an empty value.',
          },
          defaultValue: false,
        },
        {
          name: 'description',
          type: 'text',
          admin: {
            description: 'Optional note describing what this variable is for.',
          },
        },
      ],
      labels: {
        plural: 'Variables',
        singular: 'Variable',
      },
    },
    // Only present when layouts are configured; filtered out otherwise.
    ...([createLayoutField(layoutNames)].filter(Boolean) as Field[]),
    // In-admin render preview (sampleVariables + preview UI); empty when disabled.
    ...createPreviewFields(enablePreview),
  ],
  timestamps: true,
})

// Default export for backward compatibility
const EmailTemplates = createEmailTemplatesCollection()
export default EmailTemplates
