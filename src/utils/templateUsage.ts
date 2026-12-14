import type { Liquid } from 'liquidjs'

import type { MailingPluginConfig } from '../types/index.js'
import type { TemplateSchema, TemplateSchemaWarning, UsedPathSegment } from './variableSchema.js'

import { createSandboxedLiquid } from '../services/templateEngines.js'
import { serializeRichTextToHTML, serializeRichTextToText } from './richTextSerializer.js'
import { findSchemaWarnings } from './variableSchema.js'

/** The parts of a template (saved or still in the editor) that use variables. */
export interface TemplateSource {
  content?: unknown
  /** The template's layout choice: a layout name, `'default'`, `'none'` or unset. */
  layout?: null | string
  subject?: null | string
}

type EngineConfig = Pick<MailingPluginConfig, 'defaultLayout' | 'layouts' | 'templateEngine' | 'templateRenderer'>

/**
 * Whether the editor's schema checks can run: they read the template with
 * LiquidJS's own analysis, so they apply to the default engine only. Mustache,
 * the simple engine and a custom `templateRenderer` have other syntax.
 */
export const schemaChecksApply = (config: EngineConfig): boolean =>
  !config.templateRenderer && (config.templateEngine ?? 'liquidjs') === 'liquidjs'

let liquidPromise: null | Promise<Liquid> = null

// Parsing needs no filters or options: an unknown filter is only an error
// with `strictFilters`, which this engine leaves off. Like the rendering
// engines it cannot read files, so the check does not reveal which exist.
const getLiquid = (): Promise<Liquid> => {
  liquidPromise ??= import('liquidjs').then(({ Liquid }) => createSandboxedLiquid(Liquid))
  liquidPromise.catch(() => {
    liquidPromise = null
  })
  return liquidPromise
}

/** The layout source a template is wrapped in, as the mailing service picks it. */
const layoutSources = (template: TemplateSource, config: EngineConfig): string[] => {
  if (!config.layouts || template.layout === 'none') {return []}
  const name = template.layout && template.layout !== 'default' ? template.layout : config.defaultLayout
  const layout = name ? config.layouts[name] : undefined
  return layout ? [layout.html, ...(layout.text ? [layout.text] : [])] : []
}

const toSegments = (segments: readonly unknown[]): UsedPathSegment[] =>
  segments.map((segment) => (typeof segment === 'string' || typeof segment === 'number' ? segment : '*'))

/** Adds the global variable paths of each source to `into`, each path once. */
const collect = (
  liquid: Liquid,
  sources: readonly string[],
  into: UsedPathSegment[][],
  seen: Set<string>,
  skipFirst?: string,
): void => {
  for (const source of sources) {
    if (!source) {continue}
    for (const segments of liquid.globalVariableSegmentsSync(source)) {
      const path = toSegments(segments)
      if (path[0] === skipFirst) {continue}
      const key = JSON.stringify(path)
      if (seen.has(key)) {continue}
      seen.add(key)
      into.push(path)
    }
  }
}

/**
 * The variable paths a template uses, found by LiquidJS's static analysis of
 * the subject and of the content as the mailing service renders it (the HTML
 * body, with link URLs, and the plain-text body). Variables inside
 * conditions and loops are included. Loop variables, `forloop` and variables
 * the template assigns itself are not, because they do not come from the send.
 *
 * `withLayout` adds the variables of the layout the template is wrapped in.
 *
 * Exported for the unit tests only; `checkTemplateAgainstSchema` calls it.
 * @internal
 */
export const usedVariablePaths = async (
  template: TemplateSource,
  config: EngineConfig,
): Promise<
  | { error: string; ok: false }
  | { ok: true; subject: UsedPathSegment[][]; template: UsedPathSegment[][]; withLayout: UsedPathSegment[][] }
> => {
  let liquid: Liquid
  try {
    liquid = await getLiquid()
  } catch {
    return { error: 'The liquidjs package is not installed.', ok: false }
  }
  const sources = [template.subject ?? '']
  if (template.content) {
    const content = template.content as Parameters<typeof serializeRichTextToText>[0]
    sources.push(serializeRichTextToHTML(content, { templateSyntax: 'liquid' }), serializeRichTextToText(content))
  }
  try {
    const seen = new Set<string>()
    const used: UsedPathSegment[][] = []
    collect(liquid, sources, used, seen)
    const subject: UsedPathSegment[][] = []
    collect(liquid, [template.subject ?? ''], subject, new Set())
    const withLayout = [...used]
    // A layout's `{{ content }}` is the rendered template body, not a variable.
    collect(liquid, layoutSources(template, config), withLayout, new Set(seen), 'content')
    return { ok: true, subject, template: used, withLayout }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error), ok: false }
  }
}

export type TemplateSchemaCheck =
  | { error: string; status: 'error'; warnings: [] }
  | { status: 'checked'; warnings: TemplateSchemaWarning[] }
  | { status: 'skipped'; warnings: [] }

/**
 * Compares a template with the code schema of its slug (see
 * `findSchemaWarnings`). A variable the layout uses counts as used, but only
 * the template itself is checked for variables the schema does not provide:
 * a layout serves many templates. `skipped` for engines other than LiquidJS,
 * `error` when the template does not parse.
 */
export const checkTemplateAgainstSchema = async (
  template: TemplateSource,
  schema: TemplateSchema,
  config: EngineConfig,
): Promise<TemplateSchemaCheck> => {
  if (!schemaChecksApply(config)) {
    return { status: 'skipped', warnings: [] }
  }
  const used = await usedVariablePaths(template, config)
  if (!used.ok) {
    return { error: used.error, status: 'error', warnings: [] }
  }
  const inSubject = new Set(
    findSchemaWarnings(schema, used.subject)
      .filter((warning) => warning.kind === 'unknown')
      .map((warning) => warning.path),
  )
  const unknown = findSchemaWarnings(schema, used.template)
    .filter((warning) => warning.kind === 'unknown')
    .map((warning) => ({ ...warning, field: inSubject.has(warning.path) ? ('subject' as const) : ('content' as const) }))
  const unused = findSchemaWarnings(schema, used.withLayout)
    .filter((warning) => warning.kind === 'unused')
    .map((warning) => ({ ...warning, field: 'content' as const }))
  return { status: 'checked', warnings: [...unknown, ...unused] }
}
