import type { PayloadHandler, PayloadRequest } from 'payload'

import { addDataAndFileToRequest } from 'payload'

import type { BaseEmailTemplateDocument } from '../types/index.js'

import { createContextLogger } from '../utils/logger.js'

interface PreviewRequestBody {
  /** Draft rich-text editor state to render (Lexical state object). */
  content?: unknown
  /**
   * ID of the template that is open in the form. Only used for a user without
   * edit access, to render the saved template instead of the draft.
   */
  id?: unknown
  /** Selected layout name, or the 'default'/'none' sentinels. */
  layout?: string
  /** Draft subject line (may contain template variables). */
  subject?: string
  /** Sample variables used to render the template and subject. */
  variables?: Record<string, unknown>
}

type AccessFn = (args: { req: PayloadRequest }) => unknown

/** The slug of the templates collection, which a host can rename. */
const templatesSlugOf = (req: PayloadRequest): string => {
  const mailing = (req.payload as unknown as { mailing?: { collections?: { templates?: string } } }).mailing
  return mailing?.collections?.templates || 'email-templates'
}

/**
 * Returns true when the request passes the templates collection's `update` or
 * `create` access — the operations an editor needs to work on a template, and
 * therefore to preview one. A query-constraint result (a `Where` object) counts
 * as allowed: the user may edit at least some templates, and the preview only
 * renders the draft they send, not a stored document. The collection's slug is
 * read from the mailing context so renamed collections are respected.
 */
async function canEditTemplates(req: PayloadRequest): Promise<boolean> {
  const slug = templatesSlugOf(req)
  const collection = (req.payload.collections as Record<string, { config?: { access?: Record<string, unknown> } } | undefined>)[slug]
  const access = collection?.config?.access

  if (!access) {
    return false
  }

  for (const operation of ['update', 'create']) {
    const fn = access[operation]
    if (typeof fn === 'function' && (await (fn as AccessFn)({ req }))) {
      return true
    }
  }
  return false
}

/**
 * Reads the saved template `id` the way the REST API would for this user:
 * with access control, so a template the user may not read is not found, and
 * a field the user may not read is missing. Resolves with `null` when there is
 * nothing this user can preview.
 */
async function findReadableTemplate(req: PayloadRequest, id: unknown): Promise<BaseEmailTemplateDocument | null> {
  if ((typeof id !== 'string' && typeof id !== 'number') || id === '') {
    return null
  }
  try {
    const template = await req.payload.findByID({
      id,
      collection: templatesSlugOf(req),
      depth: 0,
      overrideAccess: false,
      req,
    })
    return template && (template as { content?: unknown }).content
      ? (template as unknown as BaseEmailTemplateDocument)
      : null
  } catch {
    // Not found, not allowed, or an access function that throws: all mean
    // there is no template to show this user.
    return null
  }
}

/** The saved `sampleVariables` of a template as an object, `{}` when it has none. */
const sampleVariablesOf = (template: BaseEmailTemplateDocument): Record<string, unknown> => {
  const sample = (template as { sampleVariables?: unknown }).sampleVariables
  return sample && typeof sample === 'object' && !Array.isArray(sample) ? (sample as Record<string, unknown>) : {}
}

type RenderTemplateDocument = (
  template: BaseEmailTemplateDocument,
  variables: Record<string, unknown>,
) => Promise<{ html: string; subject: string; text: string }>

/**
 * Renders a template for the in-admin preview component and answers with
 * `{ html, subject, text }`. The render goes through the same
 * `MailingService.renderTemplateDocument` pipeline used to send real emails,
 * so the preview honors the configured template engine and the selected
 * layout rather than reimplementing serialization in the browser.
 *
 * What is rendered depends on what the user may do with templates:
 *
 * - With `update` or `create` access: the draft in the request body (the
 *   unsaved editor content, subject, layout and sample variables).
 * - With `read` access only: the saved template named by `id` in the body,
 *   with its saved sample variables. Everything else in the body is ignored,
 *   and the answer has `saved: true`. Rendering source of the caller's choice
 *   stays with editors, because a template can output a variable unescaped
 *   with `| raw` and runs through the host's template engine. A reader gets
 *   the render of a document they can already read, which an editor wrote.
 * - Otherwise: 403.
 *
 * Registered as a POST endpoint at `<apiRoute>/mailing/preview-template`.
 */
export const previewTemplateHandler: PayloadHandler = async (
  req: PayloadRequest,
): Promise<Response> => {
  if (!req.user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // A host access function that throws is treated as a denial, so the endpoint
  // always answers with JSON instead of an unhandled error.
  let canEdit = false
  try {
    canEdit = await canEditTemplates(req)
  } catch (error) {
    createContextLogger(req.payload, 'PREVIEW').error('Template access check failed:', error)
  }

  // Populate req.data from the JSON request body.
  await addDataAndFileToRequest(req)
  const body = (req.data || {}) as PreviewRequestBody

  const savedTemplate = canEdit ? null : await findReadableTemplate(req, body.id)
  if (!canEdit && !savedTemplate) {
    return Response.json({ error: 'Forbidden' }, { status: 403 })
  }

  const service = (req.payload as unknown as { mailing?: { service?: {
    renderTemplateDocument: RenderTemplateDocument
  } } }).mailing?.service

  if (!service) {
    return Response.json(
      { error: 'Mailing service not available' },
      { status: 503 },
    )
  }

  try {
    if (savedTemplate) {
      const result = await service.renderTemplateDocument(savedTemplate, sampleVariablesOf(savedTemplate))
      return Response.json({ ...result, saved: true })
    }

    // Only `content`, `subject` and `layout` participate in rendering; the other
    // BaseEmailTemplateDocument fields are irrelevant for a preview, so we supply
    // placeholders and cast to the expected shape.
    const draftTemplate = {
      id: 'preview',
      name: 'preview',
      slug: 'preview',
      content: body.content,
      layout: body.layout,
      subject: body.subject || '',
    } as unknown as BaseEmailTemplateDocument

    const result = await service.renderTemplateDocument(draftTemplate, body.variables || {})
    return Response.json(result)
  } catch (error) {
    const logger = createContextLogger(req.payload, 'PREVIEW')
    logger.error('Template preview render failed:', error)
    return Response.json(
      { error: error instanceof Error ? error.message : 'Failed to render preview' },
      { status: 422 },
    )
  }
}

export default previewTemplateHandler
