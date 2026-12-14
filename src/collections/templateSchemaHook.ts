import type { CollectionBeforeChangeHook } from 'payload'

import { ValidationError } from 'payload'

import type { MailingPluginConfig } from '../types/index.js'

import { createContextLogger } from '../utils/logger.js'
import { checkTemplateAgainstSchema } from '../utils/templateUsage.js'
import { schemaForSlug } from '../utils/variableSchema.js'
import { normalizeTemplateSlug } from './EmailTemplates.js'

/**
 * Checks a template that is saved against the code schema of its slug. With
 * `templateSchemaWarnings: 'block'` a warning refuses the save with a
 * validation error on the field each warning is about (the subject or
 * the content). Otherwise
 * the warnings are logged and the template is saved; the editor shows them
 * in its variables panel.
 *
 * A template that does not parse is not refused here: that is
 * `strictTemplates`'s job, and the preview shows the error.
 */
export const createTemplateSchemaHook =
  (config: MailingPluginConfig): CollectionBeforeChangeHook =>
  async ({ collection, data, originalDoc, req }) => {
    const merged = { ...(originalDoc ?? {}), ...(data ?? {}) } as Record<string, unknown>
    const slug = typeof merged.slug === 'string' ? normalizeTemplateSlug(merged.slug) : undefined
    const schema = schemaForSlug(config.templates, slug)
    if (!schema) {
      return data
    }

    const result = await checkTemplateAgainstSchema(
      {
        content: merged.content,
        layout: typeof merged.layout === 'string' ? merged.layout : undefined,
        subject: typeof merged.subject === 'string' ? merged.subject : undefined,
      },
      schema,
      config,
    )
    if (result.status !== 'checked' || result.warnings.length === 0) {
      return data
    }

    if (config.templateSchemaWarnings === 'block') {
      throw new ValidationError({
        collection: collection.slug,
        errors: result.warnings.map((warning) => ({ message: warning.message, path: warning.field ?? 'content' })),
        req,
      })
    }

    createContextLogger(req.payload, 'SCHEMA').warn(
      `Template "${slug}" saved with variable warnings: ${result.warnings.map((warning) => warning.message).join(' ')}`,
    )
    return data
  }
