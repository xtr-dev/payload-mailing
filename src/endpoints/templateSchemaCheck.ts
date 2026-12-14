import type { PayloadHandler, PayloadRequest } from 'payload'

import { addDataAndFileToRequest } from 'payload'

import type { MailingPluginConfig } from '../types/index.js'

import { normalizeTemplateSlug } from '../collections/EmailTemplates.js'
import { createContextLogger } from '../utils/logger.js'
import { checkTemplateAgainstSchema } from '../utils/templateUsage.js'
import { schemaForSlug } from '../utils/variableSchema.js'
import { canEditTemplates } from './previewTemplate.js'

/** The largest request body, in characters of JSON, that the endpoint checks. */
const MAX_BODY_LENGTH = 1_000_000

interface CheckRequestBody {
  content?: unknown
  layout?: null | string
  slug?: unknown
  subject?: null | string
}

/**
 * Checks the template in the editor against the code schema of its slug and
 * answers with `{ status, warnings }` (see `checkTemplateAgainstSchema`), or
 * `{ status: 'none' }` when the slug has no schema. The template editor's
 * variables panel calls it as the template is edited, so the warnings are
 * there before the save.
 *
 * Only for users who may create or update templates, like the preview: the
 * request carries template source of the caller's choice.
 *
 * Registered as a POST endpoint at `<apiRoute>/mailing/check-template-variables`.
 */
export const templateSchemaCheckHandler: PayloadHandler = async (req: PayloadRequest): Promise<Response> => {
  if (!req.user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }
  let canEdit = false
  try {
    canEdit = await canEditTemplates(req)
  } catch (error) {
    createContextLogger(req.payload, 'SCHEMA').error('Template access check failed:', error)
  }
  if (!canEdit) {
    return Response.json({ error: 'Forbidden' }, { status: 403 })
  }

  const config = (req.payload as unknown as { mailing?: { config?: MailingPluginConfig } }).mailing?.config
  if (!config) {
    return Response.json({ error: 'Mailing plugin not available' }, { status: 503 })
  }

  await addDataAndFileToRequest(req)
  const body = (req.data || {}) as CheckRequestBody
  // Static analysis is cheap per character but not free; a template body this
  // large is not something an editor typed.
  if (JSON.stringify(body).length > MAX_BODY_LENGTH) {
    return Response.json({ error: 'Template too large to check' }, { status: 413 })
  }
  const slug = typeof body.slug === 'string' ? normalizeTemplateSlug(body.slug) : undefined
  const schema = schemaForSlug(config.templates, slug)
  if (!schema) {
    return Response.json({ status: 'none', warnings: [] })
  }

  const result = await checkTemplateAgainstSchema(
    { content: body.content, layout: body.layout, subject: body.subject },
    schema,
    config,
  )
  return Response.json(result)
}
