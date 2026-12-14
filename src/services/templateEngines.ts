import type { Liquid, LiquidOptions } from 'liquidjs'

import type { TemplateTagSyntax } from '../utils/richTextSerializer.js'

import { escapeHtml } from '../utils/richTextSerializer.js'

/**
 * Abstraction over the supported template engines.
 *
 * Engines disagree on *how* HTML escaping is controlled, and that difference is
 * exactly what makes layout composition tricky:
 *
 * - LiquidJS and the simple replacer choose escaping by *render mode* — a flag
 *   selected per render — so a layout can be rendered with escaping turned off
 *   while the caller pre-escapes the variables it wants escaped.
 * - Mustache chooses escaping by *syntax* (`{{ }}` always escapes, `{{{ }}}` is
 *   raw) with no per-render toggle, so the same trick double-escapes.
 *
 * Each adapter encapsulates its engine's escaping model so the caller can treat
 * "render verbatim", "render as HTML", and "wrap a body in a layout" uniformly.
 */
export interface TemplateEngineAdapter {
  /**
   * Wraps an already-rendered body in a layout. `content` is the rendered body
   * and is injected raw — it was escaped (when appropriate) during its own
   * render pass and must not be escaped again. The layout's own variables are
   * HTML-escaped when `escapeVariables` is true (HTML layouts) and emitted
   * verbatim when false (plain-text layouts).
   */
  composeLayout(
    layout: string,
    content: string,
    variables: Record<string, any>,
    escapeVariables: boolean,
  ): Promise<string>
  /** Renders a template, emitting substituted values verbatim (no escaping). */
  render(template: string, variables: Record<string, any>): Promise<string>
  /**
   * Renders a template into HTML, HTML-escaping substituted values. When the
   * template fails to render and the adapter falls back to the simple
   * replacer, `fallbackTemplate` (if given) is used instead of `template` —
   * the rich-text body passes a fully escaped serialization here so template
   * tags that failed to parse are never sent with their contents unescaped.
   */
  renderHtml(template: string, variables: Record<string, any>, fallbackTemplate?: string): Promise<string>
  /**
   * Which template tags the rich-text serializer may leave unescaped for this
   * engine. Defaults to `'none'` (escape everything).
   */
  readonly templateSyntax?: TemplateTagSyntax
}

/** Liquid tags that load another template by name, which an email template must not do. */
const FILE_TAGS = ['include', 'layout', 'render'] as const

/**
 * Creates a LiquidJS engine that cannot read files. A template is written by
 * an editor in the admin panel, and LiquidJS's default file system is rooted
 * at the process's working directory, so `{% render 'README.md' %}`,
 * `{% include %}` or `{% layout %}` would put any file there (`.env`
 * included) into a preview or a sent email.
 *
 * Two layers: the in-memory `templates` map is empty, so LiquidJS never looks
 * at the file system, and the three tags are replaced by tags that fail to
 * parse with a message that names the tag and nothing about files.
 */
export const createSandboxedLiquid = (
  LiquidClass: new (options?: LiquidOptions) => Liquid,
  options: LiquidOptions = {},
): Liquid => {
  const engine = new LiquidClass({ ...options, templates: {} })
  for (const name of FILE_TAGS) {
    engine.registerTag(name, {
      parse() {
        throw new Error(`The {% ${name} %} tag is not available in email templates`)
      },
      render() {
        return ''
      },
    })
  }
  return engine
}

export type RenderErrorLogger = (message: string, error: unknown) => void

/**
 * Thrown instead of falling back to the simple replacer when the plugin runs
 * with `strictTemplates: true` and a template fails to parse or render. The
 * original engine error is kept as `cause`.
 */
export class TemplateRenderError extends Error {
  constructor(engine: string, cause: unknown) {
    const detail = cause instanceof Error ? cause.message : String(cause)
    super(`${engine} template rendering failed: ${detail}`, { cause })
    this.name = 'TemplateRenderError'
  }
}

/** The slice of the `mustache` package this module depends on. */
export type MustacheModule = {
  render(
    template: string,
    variables: Record<string, any>,
    partials?: Record<string, string>,
    config?: { escape?: (value: string) => string },
  ): string
}

// Matches a `content` output tag in any supported engine syntax: Mustache raw
// `{{{ content }}}`, the double-brace `{{ content }}`, and the Liquid/Mustache
// whitespace-trim markers `{{- content -}}`. The triple-brace alternative is
// listed first so it matches before the double-brace alternative would.
const CONTENT_SLOT = /\{\{\{-?\s*content\s*-?\}\}\}|\{\{-?\s*content\s*-?\}\}/g

/** Recursively HTML-escapes every string in a variables structure. */
function deepEscape(value: any): any {
  if (typeof value === 'string') {
    return escapeHtml(value)
  }
  if (Array.isArray(value)) {
    return value.map(deepEscape)
  }
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {}
    for (const [key, val] of Object.entries(value)) {
      out[key] = deepEscape(val)
    }
    return out
  }
  return value
}

/**
 * Base strategy for engines whose escaping is mode-based (LiquidJS, the simple
 * replacer). The layout renders with escaping turned OFF and the non-`content`
 * variables pre-escaped in JS, so `content` flows through verbatim while every
 * other variable is escaped exactly once.
 */
abstract class ModeBasedAdapter implements TemplateEngineAdapter {
  async composeLayout(
    layout: string,
    content: string,
    variables: Record<string, any>,
    escapeVariables: boolean,
  ): Promise<string> {
    const vars = escapeVariables ? deepEscape(variables) : variables
    // `content` is added last so it always wins over a same-named variable and
    // is never run through deepEscape — it must reach the engine raw.
    return this.render(layout, { ...vars, content })
  }

  abstract render(template: string, variables: Record<string, any>): Promise<string>
  abstract renderHtml(template: string, variables: Record<string, any>, fallbackTemplate?: string): Promise<string>
}

/**
 * Last-resort engine: substitutes `{{ name }}` tokens with no template-language
 * features. It has no escaping syntax, so escaping is applied directly to the
 * substituted value when rendering HTML.
 */
export class SimpleEngineAdapter extends ModeBasedAdapter {
  private replace(template: string, variables: Record<string, any>, escape: boolean): string {
    return template.replace(/\{\{(\w+)\}\}/g, (match, key) => {
      const value = variables[key]
      if (value === undefined) {
        return match
      }
      const str = String(value)
      return escape ? escapeHtml(str) : str
    })
  }

  render(template: string, variables: Record<string, any>): Promise<string> {
    return Promise.resolve(this.replace(template, variables, false))
  }

  renderHtml(template: string, variables: Record<string, any>): Promise<string> {
    return Promise.resolve(this.replace(template, variables, true))
  }
}

/**
 * LiquidJS adapter. Two pre-built engine instances back it: `liquid` emits
 * output verbatim (subjects, plain text, and — with pre-escaped variables —
 * layouts), while `liquidEscaped` HTML-escapes every `{{ output }}` for the
 * HTML body. A parse or render failure falls back to the simple replacer,
 * matching the behaviour from before engines were adapter-based — unless
 * `strict` is set, in which case it throws a {@link TemplateRenderError}.
 */
export class LiquidEngineAdapter extends ModeBasedAdapter {
  readonly templateSyntax: TemplateTagSyntax = 'liquid'

  constructor(
    private liquid: Liquid,
    private liquidEscaped: Liquid,
    private fallback: TemplateEngineAdapter,
    private onError: RenderErrorLogger,
    private strict = false,
  ) {
    super()
  }

  async render(template: string, variables: Record<string, any>): Promise<string> {
    try {
      return await this.liquid.parseAndRender(template, variables)
    } catch (error) {
      if (this.strict) {throw new TemplateRenderError('LiquidJS', error)}
      this.onError('LiquidJS template rendering error:', error)
      return this.fallback.render(template, variables)
    }
  }

  async renderHtml(template: string, variables: Record<string, any>, fallbackTemplate?: string): Promise<string> {
    try {
      return await this.liquidEscaped.parseAndRender(template, variables)
    } catch (error) {
      if (this.strict) {throw new TemplateRenderError('LiquidJS', error)}
      this.onError('LiquidJS template rendering error:', error)
      return this.fallback.renderHtml(fallbackTemplate ?? template, variables)
    }
  }
}

// The control character that marks the content slot in the Mustache strategy.
// SOH (U+0001) cannot appear in legitimate template source, HTML, or email
// text, which lets us strip it from every input to guarantee the only
// occurrences in the rendered layout are the ones we inserted.
const SENTINEL_CHAR = '\x01'
const CONTENT_SENTINEL = `${SENTINEL_CHAR}LAYOUT_CONTENT${SENTINEL_CHAR}`

// Identity escape function used to turn Mustache's built-in `{{ }}` HTML escaping
// OFF for a single render. Layout variables are pre-escaped in JS instead, so the
// escaping behaviour matches the mode-based engines exactly and `{{{ }}}` is not a
// raw opt-out for layout variables.
const NO_ESCAPE = (value: string): string => value

/** Removes every sentinel marker character from a variables structure. */
function stripSentinel(value: any): any {
  if (typeof value === 'string') {
    return value.split(SENTINEL_CHAR).join('')
  }
  if (Array.isArray(value)) {
    return value.map(stripSentinel)
  }
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {}
    for (const [key, val] of Object.entries(value)) {
      out[key] = stripSentinel(val)
    }
    return out
  }
  return value
}

/**
 * Mustache adapter. Mustache's native `{{ }}` escaping matches what
 * `renderHtml` needs, but `render` must come out verbatim (subjects and plain
 * text — see MailingService), so it explicitly disables that native escaping
 * with `NO_ESCAPE` rather than relying on Mustache's default.
 *
 * Layout composition has the opposite problem: the content slot must be
 * injected raw while the layout's own variables must be escaped exactly once,
 * with no `{{{ }}}` raw opt-out (matching the mode-based engines). So
 * `composeLayout` replaces the content slot with a control-char sentinel
 * BEFORE Mustache runs, pre-escapes the remaining variables in JS, renders
 * with Mustache's native escaping turned OFF, and splices the already-rendered
 * body into the sentinel position afterward.
 *
 * Errors fall back to the simple replacer unless `strict` is set, in which case
 * a {@link TemplateRenderError} is thrown.
 */
export class MustacheEngineAdapter implements TemplateEngineAdapter {
  readonly templateSyntax: TemplateTagSyntax = 'mustache'

  constructor(
    private mustache: MustacheModule,
    private fallback: TemplateEngineAdapter,
    private onError: RenderErrorLogger,
    private strict = false,
  ) {}

  async composeLayout(
    layout: string,
    content: string,
    variables: Record<string, any>,
    escapeVariables: boolean,
  ): Promise<string> {
    try {
      // Strip the sentinel marker from the layout source first, then insert our
      // own slot marker — so the only sentinel in the post-render output is the
      // one we put there, never a stray copy from the developer-authored layout.
      const layoutWithSlot = layout.split(SENTINEL_CHAR).join('').replace(CONTENT_SLOT, CONTENT_SENTINEL)

      // Pre-escape the layout's own variables in JS (HTML layouts only; plain
      // text emits them verbatim) and strip the sentinel marker from every
      // value. Stripping is essential: HTML escaping leaves control characters
      // untouched, so a value containing the marker would otherwise survive and
      // forge a second content slot — splicing the body into an attacker-chosen
      // spot.
      const safeVariables = stripSentinel(escapeVariables ? deepEscape(variables) : variables)

      // Render with Mustache's `{{ }}` escaping disabled so the pre-escaped
      // values pass through exactly once, regardless of whether the layout uses
      // `{{ x }}` or `{{{ x }}}`. This mirrors the mode-based strategy and means
      // layout variables have no raw opt-out, which is correct for values that
      // may be user-controlled.
      const rendered = this.mustache.render(layoutWithSlot, safeVariables, undefined, { escape: NO_ESCAPE })
      // String#split/join (not String#replace) so a `$`-sequence in the body is
      // inserted literally rather than interpreted as a replacement pattern.
      return rendered.split(CONTENT_SENTINEL).join(content)
    } catch (error) {
      if (this.strict) {throw new TemplateRenderError('Mustache', error)}
      this.onError('Mustache template rendering error:', error)
      return this.fallback.composeLayout(layout, content, variables, escapeVariables)
    }
  }

  async render(template: string, variables: Record<string, any>): Promise<string> {
    try {
      // Disable Mustache's default `{{ }}` escaping: this method's contract
      // (TemplateEngineAdapter.render) is verbatim output, used for subjects
      // and plain-text bodies where an escaped `&` would show up as `&amp;`
      // in a recipient's inbox.
      return this.mustache.render(template, variables, undefined, { escape: NO_ESCAPE })
    } catch (error) {
      if (this.strict) {throw new TemplateRenderError('Mustache', error)}
      this.onError('Mustache template rendering error:', error)
      return this.fallback.render(template, variables)
    }
  }

  async renderHtml(template: string, variables: Record<string, any>, fallbackTemplate?: string): Promise<string> {
    // Unlike `render`, keep Mustache's native `{{ }}` escaping: it is exactly
    // what HTML output needs. The fallback must be the escaping one, on the
    // fully escaped body. In strict mode there is no fallback at all.
    try {
      return this.mustache.render(template, variables)
    } catch (error) {
      if (this.strict) {throw new TemplateRenderError('Mustache', error)}
      this.onError('Mustache template rendering error:', error)
      return this.fallback.renderHtml(fallbackTemplate ?? template, variables)
    }
  }
}

/**
 * Adapter for a user-supplied `templateRenderer` hook. Custom renderers are
 * responsible for their own output escaping, so no escaping is applied here and
 * the layout body is exposed through a `content` variable exactly as before.
 * A throwing renderer returns the unrendered template unless `strict` is set,
 * in which case a {@link TemplateRenderError} is thrown.
 */
export class CustomRendererAdapter implements TemplateEngineAdapter {
  constructor(
    private renderer: (template: string, variables: Record<string, any>) => Promise<string> | string,
    private onError: RenderErrorLogger,
    private strict = false,
  ) {}

  async composeLayout(
    layout: string,
    content: string,
    variables: Record<string, any>,
    _escapeVariables: boolean,
  ): Promise<string> {
    return this.render(layout, { ...variables, content })
  }

  async render(template: string, variables: Record<string, any>): Promise<string> {
    try {
      return await this.renderer(template, variables)
    } catch (error) {
      if (this.strict) {throw new TemplateRenderError('Custom', error)}
      this.onError('Custom template renderer error:', error)
      return template
    }
  }

  async renderHtml(template: string, variables: Record<string, any>): Promise<string> {
    return this.render(template, variables)
  }
}
