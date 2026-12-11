import { describe, expect, test } from 'vitest'

import { perPart } from '../utils/perPart.js'
import { MailingService } from './MailingService.js'
import { MustacheEngineAdapter, SimpleEngineAdapter, TemplateRenderError } from './templateEngines.js'

// A stub Payload that satisfies the service's initialization checks. The render
// tests call `renderTemplateDocument` with a pre-built template document, so no
// database access or email adapter behaviour is exercised.
const stubPayload = () => ({ db: {}, email: {} }) as any

const makeService = (config: Record<string, any> = {}) =>
  new MailingService(stubPayload(), config as any)

// Builds a template document with a single-paragraph rich-text body.
const template = (bodyText: string, subject: string) =>
  ({
    content: { root: { children: [{ type: 'paragraph', children: [{ type: 'text', text: bodyText }] }] } },
    subject,
  }) as any

const XSS = '<img src=x onerror=alert(1)>'

describe('renderTemplateDocument — variable escaping (LiquidJS, default engine)', () => {
  test('HTML body escapes a variable containing markup', async () => {
    const svc = makeService()
    const { html } = await svc.renderTemplateDocument(
      template('Hello, {{ name }}!', 'hi'),
      { name: XSS },
    )
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html).not.toContain('<img src=x')
  })

  test('subject does NOT HTML-escape (keeps & and markup verbatim)', async () => {
    const svc = makeService()
    const { subject } = await svc.renderTemplateDocument(
      template('body', '{{ name }} & Co'),
      { name: XSS },
    )
    expect(subject).toBe('<img src=x onerror=alert(1)> & Co')
    expect(subject).not.toContain('&amp;')
    expect(subject).not.toContain('&lt;')
  })

  test('plain-text body does NOT HTML-escape', async () => {
    const svc = makeService()
    const { text } = await svc.renderTemplateDocument(
      template('Hello, {{ name }}!', 'hi'),
      { name: 'Tom & Jerry' },
    )
    expect(text).toContain('Tom & Jerry')
    expect(text).not.toContain('&amp;')
  })

  test('the `| raw` filter opts a variable back into unescaped HTML output', async () => {
    const svc = makeService()
    const { html } = await svc.renderTemplateDocument(
      template('Hi {{ name | raw }}', 'hi'),
      { name: XSS },
    )
    expect(html).toContain('<img src=x onerror=alert(1)>')
  })
})

describe('renderTemplateDocument — variable escaping (simple engine)', () => {
  // The simple engine matches `{{name}}` without surrounding spaces.
  test('HTML body escapes substituted values; subject does not', async () => {
    const svc = makeService({ templateEngine: 'simple' })
    const { html, subject } = await svc.renderTemplateDocument(
      template('Hello, {{name}}!', '{{name}}'),
      { name: '<b>bad</b>' },
    )
    expect(html).toContain('Hello, &lt;b&gt;bad&lt;/b&gt;!')
    expect(html).not.toContain('<b>bad</b>')
    expect(subject).toBe('<b>bad</b>')
  })
})

// Mustache HTML-escapes `{{ }}` by default; MustacheEngineAdapter.render must
// override that (via NO_ESCAPE) to satisfy the TemplateEngineAdapter contract
// that subject and plain-text output are verbatim, same as the other engines.
describe('renderTemplateDocument — variable escaping (mustache engine)', () => {
  test('HTML body escapes a variable containing markup', async () => {
    const svc = makeService({ templateEngine: 'mustache' })
    const { html } = await svc.renderTemplateDocument(
      template('Hello, {{ name }}!', 'hi'),
      { name: XSS },
    )
    // Mustache's native escaping also encodes `=` (as `&#x3D;`), unlike the
    // other engines' escapeHtml — assert only on the part every engine agrees
    // on: the raw tag must not survive.
    expect(html).toContain('&lt;img')
    expect(html).not.toContain('<img src=x')
  })

  test('subject does NOT HTML-escape (keeps & and markup verbatim)', async () => {
    const svc = makeService({ templateEngine: 'mustache' })
    const { subject } = await svc.renderTemplateDocument(
      template('body', '{{ name }} & Co'),
      { name: XSS },
    )
    expect(subject).toBe('<img src=x onerror=alert(1)> & Co')
    expect(subject).not.toContain('&amp;')
    expect(subject).not.toContain('&lt;')
  })

  test('plain-text body does NOT HTML-escape', async () => {
    const svc = makeService({ templateEngine: 'mustache' })
    const { text } = await svc.renderTemplateDocument(
      template('Hello, {{ name }}!', 'hi'),
      { name: 'Tom & Jerry' },
    )
    expect(text).toContain('Tom & Jerry')
    expect(text).not.toContain('&amp;')
  })
})

// This is the exact render path the in-admin preview endpoint invokes
// (renderTemplateDocument with draft content + selected layout + sample
// variables), so these also cover the layout composition added in Part 1.
describe('renderTemplateDocument — layout composition', () => {
  const layoutsConfig = {
    layouts: {
      branded: {
        html: '<header>ACME</header><main>{{ content }}</main>',
        text: '== ACME ==\n{{ content }}',
      },
    },
  }

  test('wraps the HTML and text body in the configured defaultLayout', async () => {
    const svc = makeService({ ...layoutsConfig, defaultLayout: 'branded' })
    const { html, text } = await svc.renderTemplateDocument(
      template('Hello, {{ name }}!', 'hi'),
      { name: 'Ada' },
    )
    expect(html).toContain('<header>ACME</header>')
    expect(html).toContain('<main>')
    expect(html).toContain('Hello, Ada!')
    expect(text).toContain('== ACME ==')
    expect(text).toContain('Hello, Ada!')
  })

  test('the template body is injected verbatim (escaped once, not double-escaped)', async () => {
    const svc = makeService({ ...layoutsConfig, defaultLayout: 'branded' })
    const { html } = await svc.renderTemplateDocument(
      template('Hi {{ name }}', 'hi'),
      { name: XSS },
    )
    // Escaped exactly once by the body render; the layout wrap must not re-escape.
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html).not.toContain('&amp;lt;')
  })

  test('a template layout of "none" opts out of the defaultLayout', async () => {
    const svc = makeService({ ...layoutsConfig, defaultLayout: 'branded' })
    const tpl = { ...template('Body', 'hi'), layout: 'none' }
    const { html } = await svc.renderTemplateDocument(tpl, {})
    expect(html).not.toContain('ACME')
    expect(html).toContain('Body')
  })

  test('no layouts configured renders the body unwrapped (back-compat)', async () => {
    const svc = makeService()
    const { html, text } = await svc.renderTemplateDocument(template('Plain', 'hi'), {})
    expect(html).toContain('Plain')
    expect(html).not.toContain('ACME')
    expect(text).toContain('Plain')
  })

  test('non-content layout variables are HTML-escaped (no XSS via layout vars)', async () => {
    const svc = makeService({
      defaultLayout: 'branded',
      layouts: { branded: { html: '<header>{{ siteName }}</header><main>{{ content }}</main>' } },
    })
    const { html } = await svc.renderTemplateDocument(
      template('Body', 'hi'),
      { siteName: '<script>evil()</script>' },
    )
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toContain('<script>')
  })
})

// Mustache always HTML-escapes `{{ }}` output and has no per-render escape
// toggle, so layout composition uses a sentinel-splice strategy instead of the
// pre-escape strategy the mode-based engines use.
describe('renderTemplateDocument — Mustache layout composition', () => {
  const mustacheConfig = (layoutHtml: string) => ({
    defaultLayout: 'branded',
    layouts: { branded: { html: layoutHtml } },
    templateEngine: 'mustache',
  })

  test('content slot is injected raw with triple-brace {{{ content }}} (no double-escape)', async () => {
    const svc = makeService(mustacheConfig('<main>{{{ content }}}</main>'))
    const { html } = await svc.renderTemplateDocument(template('Hi {{ name }}', 'hi'), { name: XSS })
    expect(html).toContain('<main>')
    // The body was escaped once by its own render pass; the layout wrap must not
    // re-escape it (which would produce `&amp;lt;`).
    expect(html).toContain('&lt;img')
    expect(html).not.toContain('&amp;lt;')
  })

  test('content slot also works with double-brace {{ content }}', async () => {
    const svc = makeService(mustacheConfig('<main>{{ content }}</main>'))
    const { html } = await svc.renderTemplateDocument(template('Hi {{ name }}', 'hi'), { name: XSS })
    expect(html).toContain('&lt;img')
    expect(html).not.toContain('&amp;lt;')
  })

  test('non-content layout variables are escaped by Mustache', async () => {
    const svc = makeService(mustacheConfig('<header>{{ siteName }}</header><main>{{{ content }}}</main>'))
    const { html } = await svc.renderTemplateDocument(
      template('Body', 'hi'),
      { siteName: '<script>x</script>' },
    )
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toContain('<script>')
  })

  test('triple-brace {{{ siteName }}} is NOT a raw opt-out for layout variables', async () => {
    // Layout variables are escaped before Mustache runs and rendered with native
    // escaping disabled, so {{{ }}} cannot resurrect raw HTML — matching the
    // mode-based engines, where layout variables have no opt-out either.
    const svc = makeService(mustacheConfig('<header>{{{ siteName }}}</header><main>{{{ content }}}</main>'))
    const { html } = await svc.renderTemplateDocument(
      template('Body', 'hi'),
      { siteName: '<script>x</script>' },
    )
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toContain('<script>')
  })

  test('a variable cannot forge the internal content sentinel (injection guard)', async () => {
    const svc = makeService(mustacheConfig('<header>{{ siteName }}</header><main>{{{ content }}}</main>'))
    // A value crafted to look like the internal slot marker must be neutralised,
    // never treated as a second content slot that the body gets spliced into.
    const { html } = await svc.renderTemplateDocument(
      template('REAL_BODY', 'hi'),
      { siteName: '\x01LAYOUT_CONTENT\x01' },
    )
    // The body appears exactly once, at the genuine content slot.
    expect(html.split('REAL_BODY').length - 1).toBe(1)
    // The sentinel marker character never leaks into the rendered output.
    expect(html).not.toContain('\x01')
  })
})

describe('renderTemplateDocument — perPart() variables', () => {
  const button = perPart({
    html: '<a href="https://example.com">Log in</a>',
    text: 'Log in: https://example.com',
  })

  test('HTML body gets the html value, text body and subject get the text value', async () => {
    const svc = makeService()
    const { html, subject, text } = await svc.renderTemplateDocument(
      template('Hi! {{ button | raw }}', 'Re: {{ button }}'),
      { button },
    )
    expect(html).toBe('<p>Hi! <a href="https://example.com">Log in</a></p>')
    expect(text).toContain('Hi! Log in: https://example.com')
    expect(text).not.toContain('<a')
    expect(subject).toBe('Re: Log in: https://example.com')
  })

  test('the html value is still escaped without | raw', async () => {
    const svc = makeService()
    const { html } = await svc.renderTemplateDocument(template('{{ button }}', 's'), { button })
    expect(html).toContain('&lt;a href=')
  })

  test('layouts receive the per-part value for their own part', async () => {
    const svc = makeService({
      defaultLayout: 'base',
      layouts: { base: { html: '<div>{{ footer }}{{ content }}</div>', text: '{{ footer }}\n{{ content }}' } },
    })
    const footer = perPart({ html: 'HTML-FOOTER', text: 'TEXT-FOOTER' })
    const { html, text } = await svc.renderTemplateDocument(template('body', 's'), { footer })
    expect(html).toContain('HTML-FOOTER')
    expect(html).not.toContain('TEXT-FOOTER')
    expect(text).toContain('TEXT-FOOTER')
    expect(text).not.toContain('HTML-FOOTER')
  })

  test('works with the simple engine too', async () => {
    const svc = makeService({ templateEngine: 'simple' })
    const { text } = await svc.renderTemplateDocument(template('{{button}}', 's'), { button })
    expect(text).toContain('Log in: https://example.com')
  })
})

describe('renderTemplateDocument — formatDate / formatCurrency locale options', () => {
  // Noon UTC so the calendar date is the same in every common time zone.
  const date = '2026-03-05T12:00:00.000Z'

  test('without options the output is unchanged (en-US long date, USD)', async () => {
    const svc = makeService()
    const { text } = await svc.renderTemplateDocument(
      template('{{ d | formatDate: "long" }} | {{ n | formatCurrency }}', 's'),
      { d: date, n: 12.5 },
    )
    expect(text).toContain('March 5, 2026 | $12.50')
  })

  test('locale and currency options apply to both filters', async () => {
    const svc = makeService({ currency: 'EUR', locale: 'nl-NL' })
    const { text } = await svc.renderTemplateDocument(
      template('{{ d | formatDate: "long" }} | {{ n | formatCurrency }}', 's'),
      { d: date, n: 12.5 },
    )
    const expectedMoney = new Intl.NumberFormat('nl-NL', { currency: 'EUR', style: 'currency' }).format(12.5)
    expect(text).toContain(`5 maart 2026 | ${expectedMoney}`)
  })

  test('a filter argument overrides the configured locale and currency', async () => {
    const svc = makeService({ currency: 'EUR', locale: 'nl-NL' })
    const { text } = await svc.renderTemplateDocument(
      template('{{ d | formatDate: "long", "en-GB" }} | {{ n | formatCurrency: "USD", "en-US" }}', 's'),
      { d: date, n: 12.5 },
    )
    expect(text).toContain('5 March 2026 | $12.50')
  })

  test('timeZone shifts the rendered date', async () => {
    const lateUtc = '2026-03-05T23:30:00.000Z'
    const svc = makeService({ locale: 'en-US', timeZone: 'Asia/Tokyo' })
    const { text } = await svc.renderTemplateDocument(
      template('{{ d | formatDate: "long" }}', 's'),
      { d: lateUtc },
    )
    expect(text).toContain('March 6, 2026')
  })
})

describe('formatDate / formatCurrency with a bad filter argument', () => {
  test('an invalid locale or currency argument falls back to the configured defaults', async () => {
    const svc = makeService({ currency: 'EUR', locale: 'nl-NL' })
    const { text } = await svc.renderTemplateDocument(
      template(
        '{% if true %}ok{% endif %} {{ d | formatDate: "long", "en_US" }} | {{ n | formatCurrency: "EURO", "xx_YY" }}',
        's',
      ),
      { d: '2026-03-05T12:00:00.000Z', n: 12.5 },
    )
    const expectedMoney = new Intl.NumberFormat('nl-NL', { currency: 'EUR', style: 'currency' }).format(12.5)
    // The block tag rendered, so the template did not fall back to the simple replacer.
    expect(text).toContain(`ok 5 maart 2026 | ${expectedMoney}`)
    expect(text).not.toContain('{%')
  })
})

describe('renderTemplateDocument — template errors and strictTemplates', () => {
  // An unclosed block tag is a Liquid parse error.
  const BROKEN = 'Hi {{name}} {% if vip %}VIP'

  test('default (non-strict) falls back to simple substitution, as before', async () => {
    const svc = makeService()
    const { html } = await svc.renderTemplateDocument(template(BROKEN, 'hi'), { name: 'Ann' })
    expect(html).toContain('Hi Ann')
    expect(html).toContain('{% if vip %}')
  })

  test('strictTemplates throws a TemplateRenderError on a Liquid parse error', async () => {
    const svc = makeService({ strictTemplates: true })
    const render = svc.renderTemplateDocument(template(BROKEN, 'hi'), { name: 'Ann' })
    await expect(render).rejects.toBeInstanceOf(TemplateRenderError)
    await expect(render).rejects.toThrow(/LiquidJS template rendering failed/)
  })

  test('strictTemplates also throws for a broken subject', async () => {
    const svc = makeService({ strictTemplates: true })
    await expect(
      svc.renderTemplateDocument(template('body', '{% if x %}open'), {}),
    ).rejects.toBeInstanceOf(TemplateRenderError)
  })

  test('strictTemplates leaves valid templates unaffected', async () => {
    const svc = makeService({ strictTemplates: true })
    const { html, subject } = await svc.renderTemplateDocument(
      template('{% if vip %}VIP {% endif %}{{ name }}', 'Hi {{ name }}'),
      { name: 'Ann', vip: true },
    )
    expect(html).toBe('<p>VIP Ann</p>')
    expect(subject).toBe('Hi Ann')
  })

  test('strictTemplates throws when a custom templateRenderer throws', async () => {
    const svc = makeService({
      strictTemplates: true,
      templateRenderer: () => {
        throw new Error('boom')
      },
    })
    await expect(svc.renderTemplateDocument(template('x', 'y'), {})).rejects.toThrow(
      /Custom template rendering failed: boom/,
    )
  })

  test('strictTemplates makes an unknown Liquid filter an error', async () => {
    const svc = makeService({ strictTemplates: true })
    await expect(
      svc.renderTemplateDocument(template('{{ name | noSuchFilter }}', 's'), { name: 'Ann' }),
    ).rejects.toBeInstanceOf(TemplateRenderError)
  })

  test('without strictTemplates an unknown Liquid filter is still ignored', async () => {
    const svc = makeService()
    const { html } = await svc.renderTemplateDocument(template('{{ name | noSuchFilter }}', 's'), { name: 'Ann' })
    expect(html).toBe('<p>Ann</p>')
  })
})

describe('renderTemplateDocument — quoted Liquid arguments in a rich-text HTML body', () => {
  test('single- and double-quoted arguments render in the HTML body (no fallback)', async () => {
    const svc = makeService()
    const { html, text } = await svc.renderTemplateDocument(
      template(
        `{% if s == 'paid' %}PAID{% endif %} {{ n | default: 'x' }} {{ d | date: "%Y" }}`,
        's',
      ),
      { d: '2026-03-05T12:00:00.000Z', s: 'paid' },
    )
    expect(html).toBe('<p>PAID x 2026</p>')
    expect(text).toContain('PAID x 2026')
  })

  test('substituted values are still HTML-escaped, including quotes', async () => {
    const svc = makeService()
    const { html } = await svc.renderTemplateDocument(
      template(`{{ v | default: 'x' }}`, 's'),
      { v: `<b>"it's"</b>` },
    )
    expect(html).not.toContain('<b>')
    expect(html).toContain('&lt;b&gt;')
    expect(html).not.toContain(`"it's"`)
  })
})


describe('renderTemplateDocument — Liquid comparisons in a rich-text HTML body', () => {
  test.each([
    ['{% if n > 5 %}big{% endif %}', 'big'],
    ['{% if n < 5 %}small{% else %}not small{% endif %}', 'not small'],
    ['{% if n >= 7 %}ge{% endif %}', 'ge'],
    ['{% if n <= 7 %}le{% endif %}', 'le'],
    ['{% if n == 7 %}eq{% endif %}', 'eq'],
    ['{%- if n > 5 -%}trim{%- endif -%}', 'trim'],
    ['{{- n | plus: 1 -}}', '8'],
  ])('%s renders in the HTML body', async (source, expected) => {
    const svc = makeService()
    const { html } = await svc.renderTemplateDocument(template(source, 's'), { n: 7 })
    expect(html).toBe(`<p>${expected}</p>`)
  })

  test('literal <b> typed outside a tag is still escaped', async () => {
    const svc = makeService()
    const { html } = await svc.renderTemplateDocument(
      template('Use <b>bold</b> {% if n > 5 %}now{% endif %} & go', 's'),
      { n: 7 },
    )
    expect(html).toBe('<p>Use &lt;b&gt;bold&lt;/b&gt; now &amp; go</p>')
  })

  test('an injection attempt in text around tags stays escaped', async () => {
    const svc = makeService()
    const { html } = await svc.renderTemplateDocument(
      template('<img src=x onerror=alert(1)>{% if n > 5 %}ok{% endif %}<script>x</script>', 's'),
      { n: 7 },
    )
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;ok&lt;script&gt;')
  })

  test('output values are still escaped', async () => {
    const svc = makeService()
    const { html } = await svc.renderTemplateDocument(
      template('{% if n > 5 %}{{ v }}{% endif %}', 's'),
      { n: 7, v: '<img src=x onerror=alert(1)>' },
    )
    expect(html).toBe('<p>&lt;img src=x onerror=alert(1)&gt;</p>')
  })

  // liquidjs applies `outputEscape` to `{% echo %}` from 10.30.1 on (10.30.0
  // and older wrote its value raw), so `echo` behaves like `{{ }}`. These tests pin that for
  // the liquidjs range in package.json: a liquidjs or passthrough change that
  // makes `echo` emit raw HTML again must be noticed.
  test('{% echo %} HTML-escapes a literal in the HTML body, like {{ }}', async () => {
    const svc = makeService()
    const { html } = await svc.renderTemplateDocument(template('{% echo "<b>x</b>" %}', 's'), {})
    expect(html).toBe('<p>&lt;b&gt;x&lt;/b&gt;</p>')
  })

  test('{% echo %} HTML-escapes a variable in the HTML body', async () => {
    const svc = makeService()
    const { html } = await svc.renderTemplateDocument(
      template('{% echo v %}', 's'),
      { v: '<img src=x onerror=alert(1)>' },
    )
    expect(html).toBe('<p>&lt;img src=x onerror=alert(1)&gt;</p>')
  })

  test('{% echo %} with | raw outputs intentional HTML unescaped', async () => {
    const svc = makeService()
    const literal = await svc.renderTemplateDocument(template('{% echo "<b>x</b>" | raw %}', 's'), {})
    expect(literal.html).toBe('<p><b>x</b></p>')
    const variable = await svc.renderTemplateDocument(template('{% echo v | raw %}', 's'), { v: '<b>x</b>' })
    expect(variable.html).toBe('<p><b>x</b></p>')
  })

  test('{{ }} with | raw outputs intentional HTML unescaped', async () => {
    const svc = makeService()
    const { html } = await svc.renderTemplateDocument(template('{{ v | raw }}', 's'), { v: '<b>x</b>' })
    expect(html).toBe('<p><b>x</b></p>')
  })

  test('{% echo %} is written verbatim to the text body and subject', async () => {
    const svc = makeService()
    const { subject, text } = await svc.renderTemplateDocument(template('{% echo v %}', '{% echo v %}'), { v: 'Tom & <Jerry>' })
    expect(text.trim()).toBe('Tom & <Jerry>')
    expect(subject).toBe('Tom & <Jerry>')
  })
})

describe('renderTemplateDocument — markup inside tags that do not parse is escaped', () => {
  const BROKEN = [
    '{{ <img src=x onerror=alert(1)> }}',
    '{% <script>alert(1)</script> %}',
    // An unclosed opener: the non-greedy match runs to the next closer.
    '{% if n > 5 <img src=x onerror=alert(1)> {{ n }}',
  ]

  test.each(BROKEN)('liquidjs: %s', async (source) => {
    const svc = makeService()
    const { html } = await svc.renderTemplateDocument(template(source, 's'), { n: 7 })
    expect(html).not.toMatch(/<img|<script/)
  })

  test.each(BROKEN)('simple engine: %s', async (source) => {
    const svc = makeService({ templateEngine: 'simple' })
    const { html } = await svc.renderTemplateDocument(template(source, 's'), { n: 7 })
    expect(html).not.toMatch(/<img|<script/)
    expect(html).toContain('&lt;')
  })

  test.each([
    ...BROKEN,
    // Unclosed Mustache section: Mustache throws, the adapter falls back.
    '{{#items}}<img src=x onerror=alert(1)>',
  ])('mustache: %s', async (source) => {
    const svc = makeService({ templateEngine: 'mustache' })
    const { html } = await svc.renderTemplateDocument(template(source, 's'), { n: 7 })
    expect(html).not.toMatch(/<img|<script/)
  })

  test('mustache still evaluates {{ }} and escapes {% %} as text', async () => {
    const svc = makeService({ templateEngine: 'mustache' })
    const { html } = await svc.renderTemplateDocument(template('{% x > 1 %} {{ n }}', 's'), { n: 7 })
    expect(html).toBe('<p>{% x &gt; 1 %} 7</p>')
  })
})

describe('renderTemplateDocument — strictTemplates with the engine-aware HTML body', () => {
  const MARKUP_IN_BROKEN_TAG = '{{ <img onerror=x> }}'

  test.each(['liquidjs', 'mustache'] as const)(
    '%s: strict mode throws on an unparseable tag containing markup (no fallback)',
    async (templateEngine) => {
      const source = templateEngine === 'mustache' ? '{{#items}}<img onerror=x>' : MARKUP_IN_BROKEN_TAG
      const svc = makeService({ strictTemplates: true, templateEngine })
      await expect(svc.renderTemplateDocument(template(source, 's'), {})).rejects.toBeInstanceOf(
        TemplateRenderError,
      )
    },
  )

  test('non-strict: the same input falls back to the fully escaped body', async () => {
    const svc = makeService()
    const { html } = await svc.renderTemplateDocument(template(MARKUP_IN_BROKEN_TAG, 's'), {})
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img onerror=x&gt;')
  })

  test.each([
    [`{% if s == 'paid' %}PAID{% endif %}`, 'PAID'],
    [`{{ m | default: "x" }}`, 'x'],
    ['{% if n > 5 %}big{% endif %}', 'big'],
    ['{% if n < 5 %}small{% else %}not small{% endif %}', 'not small'],
  ])('strict mode renders %s in the HTML body', async (source, expected) => {
    const svc = makeService({ strictTemplates: true })
    const { html } = await svc.renderTemplateDocument(template(source, 's'), { n: 7, s: 'paid' })
    expect(html).toBe(`<p>${expected}</p>`)
  })
})

describe('MustacheEngineAdapter.renderHtml — strict mode', () => {
  const throwingMustache = {
    render: () => {
      throw new Error('unclosed section')
    },
  }

  test('strict: throws instead of rendering the escaped fallback', async () => {
    const adapter = new MustacheEngineAdapter(throwingMustache, new SimpleEngineAdapter(), () => {}, true)
    await expect(adapter.renderHtml('{{#a}}<img>', {}, '{{#a}}&lt;img&gt;')).rejects.toBeInstanceOf(
      TemplateRenderError,
    )
  })

  test('non-strict: renders the escaped fallback', async () => {
    const adapter = new MustacheEngineAdapter(throwingMustache, new SimpleEngineAdapter(), () => {})
    await expect(adapter.renderHtml('{{#a}}<img>', {}, '{{#a}}&lt;img&gt;')).resolves.toBe('{{#a}}&lt;img&gt;')
  })
})

describe('formatDate / formatCurrency under strictTemplates', () => {
  const date = '2026-03-05T12:00:00.000Z'

  test('registered filters are not unknown filters under strictFilters', async () => {
    const svc = makeService({ currency: 'EUR', locale: 'nl-NL', strictTemplates: true })
    const { html, text } = await svc.renderTemplateDocument(
      template('{{ d | formatDate: "long" }} | {{ n | formatCurrency }} | {{ w | capitalize }}', 's'),
      { d: date, n: 12.5, w: 'ann' },
    )
    const expectedMoney = new Intl.NumberFormat('nl-NL', { currency: 'EUR', style: 'currency' }).format(12.5)
    expect(text).toContain(`5 maart 2026 | ${expectedMoney} | Ann`)
    expect(html).toContain('5 maart 2026')
  })

  test('a bad filter argument still falls back to the defaults in strict mode', async () => {
    const svc = makeService({ currency: 'EUR', locale: 'nl-NL', strictTemplates: true })
    const { text } = await svc.renderTemplateDocument(
      template('{{ d | formatDate: "long", "en_US" }} | {{ n | formatCurrency: "EURO", "xx_YY" }}', 's'),
      { d: date, n: 12.5 },
    )
    const expectedMoney = new Intl.NumberFormat('nl-NL', { currency: 'EUR', style: 'currency' }).format(12.5)
    expect(text).toContain(`5 maart 2026 | ${expectedMoney}`)
  })

  // MailingService built directly skips the plugin-init validation, so an
  // invalid default currency makes the filter's own fallback throw a RangeError.
  test('a RangeError that escapes a filter is a TemplateRenderError in strict mode', async () => {
    const svc = makeService({ currency: 'EURO', strictTemplates: true })
    const render = svc.renderTemplateDocument(template('{{ n | formatCurrency }}', 's'), { n: 1 })
    await expect(render).rejects.toBeInstanceOf(TemplateRenderError)
    await expect(render).rejects.toMatchObject({ cause: expect.anything() })
  })

  test('without strictTemplates the same template still renders', async () => {
    const svc = makeService({ currency: 'EURO' })
    const { html } = await svc.renderTemplateDocument(template('Total: {{ n | formatCurrency }}', 's'), { n: 1 })
    expect(html).toContain('Total:')
  })
})

describe('renderTemplateDocument — Payload 3 links in the HTML body', () => {
  const linkTemplate = (text: string, fields: Record<string, unknown>) =>
    ({
      content: {
        root: { children: [{ type: 'paragraph', children: [{ type: 'link', children: [{ type: 'text', text }], fields }] }] },
      },
      subject: 's',
    }) as any

  test('a Liquid tag in the link text renders; the href uses fields.url', async () => {
    const svc = makeService()
    const { html } = await svc.renderTemplateDocument(
      linkTemplate('{% if n > 5 %}Hi {{ name }}{% endif %}', { url: 'https://x.test/?a="b"' }),
      { name: '<i>Ann</i>', n: 7 },
    )
    expect(html).toBe('<p><a href="https://x.test/?a=&quot;b&quot;">Hi &lt;i&gt;Ann&lt;/i&gt;</a></p>')
  })

  test('when the body does not parse, the escaped fallback keeps the link (fields.url)', async () => {
    const svc = makeService()
    const { html } = await svc.renderTemplateDocument(
      linkTemplate('{{ <img onerror=x> }}', { url: 'https://x.test' }),
      {},
    )
    expect(html).toBe('<p><a href="https://x.test">{{ &lt;img onerror=x&gt; }}</a></p>')
  })

  test('the escaped fallback also resolves internal links', async () => {
    const svc = makeService({ resolveInternalLink: () => '/pages/1' })
    const { html } = await svc.renderTemplateDocument(
      linkTemplate('{{ <img onerror=x> }}', { doc: { relationTo: 'pages', value: '1' }, linkType: 'internal' }),
      {},
    )
    expect(html).toBe('<p><a href="/pages/1">{{ &lt;img onerror=x&gt; }}</a></p>')
  })
})

describe('renderTemplateDocument — template variables in link URLs', () => {
  const linkTemplate = (url: string) =>
    ({
      content: {
        root: {
          children: [{ type: 'paragraph', children: [{ type: 'link', children: [{ type: 'text', text: 'Go' }], fields: { linkType: 'custom', url } }] }],
        },
      },
      subject: 's',
    }) as any

  // Lexical's link field stores any URL failing its validation as
  // encodeURIComponent(url), which is what these templates hold.
  test('renders a URL that Lexical percent-encoded ({{siteUrl}}/account)', async () => {
    const svc = makeService()
    const { html, text } = await svc.renderTemplateDocument(
      linkTemplate(encodeURIComponent('{{siteUrl}}/account?u={{userId}}')),
      { siteUrl: 'https://x.test', userId: 'a&b' },
    )
    expect(html).toBe('<p><a href="https://x.test/account?u=a&amp;b">Go</a></p>')
    expect(text.trim()).toBe('Go (https://x.test/account?u=a&b)')
  })

  test('renders a Liquid tag with a quoted filter argument in the URL', async () => {
    const svc = makeService()
    const { html } = await svc.renderTemplateDocument(
      linkTemplate(encodeURIComponent('{{siteUrl|append:"/reset"}}')),
      { siteUrl: 'https://x.test' },
    )
    expect(html).toBe('<p><a href="https://x.test/reset">Go</a></p>')
  })

  test('renders with the Mustache engine', async () => {
    const svc = makeService({ templateEngine: 'mustache' })
    const { html } = await svc.renderTemplateDocument(linkTemplate(encodeURIComponent('{{resetUrl}}')), {
      resetUrl: 'https://x.test/r?t=1',
    })
    // Mustache entity-encodes `/` and `=` in values, which is valid inside an attribute.
    expect(html).toBe('<p><a href="https:&#x2F;&#x2F;x.test&#x2F;r?t&#x3D;1">Go</a></p>')
  })

  test('the substituted value cannot break out of the href attribute', async () => {
    const svc = makeService()
    const { html } = await svc.renderTemplateDocument(linkTemplate(encodeURIComponent('{{u}}')), {
      u: '" onclick="x',
    })
    expect(html).toBe('<p><a href="&#34; onclick=&#34;x">Go</a></p>')
  })

  test('keeps ordinary percent-encoding in URLs without template tags', async () => {
    const svc = makeService()
    const { html } = await svc.renderTemplateDocument(linkTemplate('https://x.test/?q=a%20b%7D'), {})
    expect(html).toBe('<p><a href="https://x.test/?q=a%20b%7D">Go</a></p>')
  })
})

describe('renderTemplateDocument — script-capable schemes in link URLs', () => {
  const linkTemplate = (url: string) =>
    ({
      slug: 'share',
      content: {
        root: {
          children: [{ type: 'paragraph', children: [{ type: 'link', children: [{ type: 'text', text: 'Go' }], fields: { linkType: 'custom', url } }] }],
        },
      },
      subject: 's',
    }) as any
  const variableLink = linkTemplate(encodeURIComponent('{{link}}'))

  test.each([
    ['javascript:', 'javascript:alert(1)'],
    ['mixed case', 'JaVaScRiPt:alert(1)'],
    ['data:', 'data:text/html,<script>alert(1)</script>'],
    ['vbscript:', 'vbscript:msgbox(1)'],
    ['leading whitespace', '  \n javascript:alert(1)'],
    ['a leading control character', '\u0001javascript:alert(1)'],
    ['a tab inside the scheme', 'java\tscript:alert(1)'],
    ['a line break inside the scheme', 'java\r\nscript:alert(1)'],
  ])('a link variable with %s renders as href="#"', async (_name, link) => {
    const { html } = await makeService().renderTemplateDocument(variableLink, { link })
    expect(html).toBe('<p><a href="#">Go</a></p>')
  })

  test.each(['mustache', 'simple'])('the %s engine refuses a script scheme too', async (templateEngine) => {
    const { html } = await makeService({ templateEngine }).renderTemplateDocument(variableLink, {
      link: 'javascript:alert(1)',
    })
    expect(html).toBe('<p><a href="#">Go</a></p>')
  })

  test('a custom templateRenderer gets the same check', async () => {
    const svc = makeService({
      templateRenderer: (source: string, variables: Record<string, string>) =>
        source.replace('{{link}}', variables.link),
    })
    const { html } = await svc.renderTemplateDocument(variableLink, { link: 'javascript:alert(1)' })
    expect(html).toBe('<p><a href="#">Go</a></p>')
  })

  test('a scheme put together from a typed part and a variable is refused', async () => {
    const { html } = await makeService().renderTemplateDocument(
      linkTemplate(encodeURIComponent('{{scheme}}:alert(1)')),
      { scheme: 'javascript' },
    )
    expect(html).toBe('<p><a href="#">Go</a></p>')
  })

  test('a value inserted with `| raw` is read as the browser reads it, character references decoded', async () => {
    const { html } = await makeService().renderTemplateDocument(
      linkTemplate(encodeURIComponent('{{ link | raw }}')),
      { link: '&#106;avascript&colon;alert(1)' },
    )
    expect(html).toBe('<p><a href="#">Go</a></p>')
  })

  test('only the refused link changes; other links and the link text stay', async () => {
    const content = {
      root: {
        children: [
          {
            type: 'paragraph',
            children: [
              { type: 'link', children: [{ type: 'text', text: 'Bad' }], fields: { newTab: true, url: encodeURIComponent('{{bad}}') } },
              { type: 'link', children: [{ type: 'text', text: 'Good' }], fields: { url: encodeURIComponent('{{good}}') } },
            ],
          },
        ],
      },
    }
    const { html, text } = await makeService().renderTemplateDocument({ content, subject: 's' } as any, {
      bad: 'javascript:alert(1)',
      good: 'https://x.test',
    })
    expect(html).toBe(
      '<p><a href="#" target="_blank" rel="noopener noreferrer">Bad</a><a href="https://x.test">Good</a></p>',
    )
    // The text body has no links to follow, only the URL as text.
    expect(text.trim()).toBe('Bad (javascript:alert(1))Good (https://x.test)')
  })

  test.each([
    'https://x.test/a?b=1&c=2',
    'http://x.test',
    'mailto:ada@example.com',
    'tel:+31201234567',
    '/account/settings',
    'page.html#top',
    '?page=2',
    '#section',
    '//cdn.x.test/file',
    'javascript.html',
    '/redirect?to=javascript:alert(1)',
  ])('an ordinary link variable is kept: %s', async (link) => {
    const { html } = await makeService().renderTemplateDocument(variableLink, { link })
    expect(html).toBe(`<p><a href="${link.replace(/&/g, '&amp;')}">Go</a></p>`)
  })

  test('strictTemplates makes a script scheme in a link variable a TemplateRenderError', async () => {
    const svc = makeService({ strictTemplates: true })
    await expect(svc.renderTemplateDocument(variableLink, { link: 'javascript:alert(1)' })).rejects.toThrow(
      TemplateRenderError,
    )
    await expect(svc.renderTemplateDocument(variableLink, { link: 'javascript:alert(1)' })).rejects.toThrow(
      /template 'share'.*script-capable scheme/,
    )
  })

  test('strictTemplates leaves ordinary link variables alone', async () => {
    const svc = makeService({ strictTemplates: true })
    const { html } = await svc.renderTemplateDocument(variableLink, { link: 'tel:+31201234567' })
    expect(html).toBe('<p><a href="tel:+31201234567">Go</a></p>')
  })

  test('a script scheme typed in the editor behind a control character renders as href="#"', async () => {
    const { html } = await makeService().renderTemplateDocument(linkTemplate('\u0001javascript:alert(1)'), {})
    expect(html).toBe('<p><a href="#">Go</a></p>')
  })

  test('no link mark is left in the output, with or without a layout', async () => {
    const svc = makeService({ defaultLayout: 'base', layouts: { base: { html: '<main>{{ content }}</main>' } } })
    const { html } = await svc.renderTemplateDocument(variableLink, { link: 'https://x.test' })
    expect(html).toBe('<main><p><a href="https://x.test">Go</a></p></main>')
  })

  test('a link in the layout is the host\'s own markup and is not touched', async () => {
    const svc = makeService({
      defaultLayout: 'base',
      layouts: { base: { html: '<a href="data:text/plain,hi">x</a>{{ content }}' } },
    })
    const { html } = await svc.renderTemplateDocument(variableLink, { link: 'https://x.test' })
    expect(html).toBe('<a href="data:text/plain,hi">x</a><p><a href="https://x.test">Go</a></p>')
  })
})

describe('renderTemplateDocument — perPart() with strictTemplates, the escaped fallback and filters', () => {
  const button = perPart({
    html: '<a href="https://example.com">Log in</a>',
    text: 'Log in: https://example.com',
  })

  test('strictTemplates: each part, the layout and the subject get their own value', async () => {
    const svc = makeService({
      defaultLayout: 'base',
      layouts: { base: { html: '<div>{{ footer }}{{ content }}</div>', text: '{{ footer }}|{{ content }}' } },
      strictTemplates: true,
    })
    const footer = perPart({ html: 'HTML-FOOTER', text: 'TEXT-FOOTER' })
    const { html, subject, text } = await svc.renderTemplateDocument(
      template(`{% if s == 'x' %}{{ button | raw }}{% endif %}`, 'Re: {{ button }}'),
      { button, footer, s: 'x' },
    )
    expect(html).toBe('<div>HTML-FOOTER<p><a href="https://example.com">Log in</a></p></div>')
    expect(text).toContain('TEXT-FOOTER|Log in: https://example.com')
    expect(subject).toBe('Re: Log in: https://example.com')
  })

  test('strictTemplates: a broken body still throws with perPart variables', async () => {
    const svc = makeService({ strictTemplates: true })
    await expect(
      svc.renderTemplateDocument(template('{{ button }} {% if x %}', 's'), { button }),
    ).rejects.toBeInstanceOf(TemplateRenderError)
  })

  test('the escaped fallback body uses the html value (escaped), the text body the text value', async () => {
    const svc = makeService()
    const value = perPart({ html: '<b>H</b>', text: 'T' })
    // `{{ <img onerror=x> }}` does not parse, so the HTML part falls back to the
    // fully escaped serialization rendered by the simple replacer.
    const { html } = await svc.renderTemplateDocument(template('{{value}} {{ <img onerror=x> }}', 's'), { value })
    expect(html).toBe('<p>&lt;b&gt;H&lt;/b&gt; {{ &lt;img onerror=x&gt; }}</p>')
    expect(html).not.toContain('T ')
  })

  test('formatCurrency gets the per-part value', async () => {
    const svc = makeService({ currency: 'EUR', locale: 'nl-NL', strictTemplates: true })
    const amount = perPart({ html: 12.5, text: 99 })
    const { html, text } = await svc.renderTemplateDocument(
      template('{{ amount | formatCurrency }}', 'Total {{ amount | formatCurrency }}'),
      { amount },
    )
    const fmt = (n: number) => new Intl.NumberFormat('nl-NL', { currency: 'EUR', style: 'currency' }).format(n)
    expect(html).toBe(`<p>${fmt(12.5)}</p>`)
    expect(text).toContain(fmt(99))
    expect(text).not.toContain(fmt(12.5))
  })
})
