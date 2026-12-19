# Templates

A template has a **Name**, a unique **Slug** that your code refers to, a
**Subject**, rich-text **Content** that becomes an HTML body and a plain-text
body, and an optional list of declared **Variables**.

<p align="center"><img src="https://raw.githubusercontent.com/xtr-dev/payload-mailing/main/.github/assets/screenshots/template-editor.png" width="820" alt="A template in the admin panel: Name, Slug, a Subject containing {{siteName}} and {{firstName}}, and rich-text Content with a heading, a list and variables."></p>

This page covers how `@xtr-dev/payload-mailing` renders a template.

- [What the editor content becomes](#what-the-editor-content-becomes)
- [Variables](#variables)
- [Variables from code](#variables-from-code)
- [Escaping](#escaping)
- [Links](#links)
- [Filters](#filters)
- [Template engines](#template-engines)
- [When a template fails to render](#when-a-template-fails-to-render)
- [Layouts](#layouts)
- [Preview](#preview)

## What the editor content becomes

The rich-text content is converted to both parts of the email: HTML for the
`html` body and plain text for the `text` body. Paragraphs, headings, lists,
quotes, links, line breaks, horizontal rules and bold, italic, underline,
strikethrough and inline code are converted. Other editor nodes, such as
uploaded images, blocks and tables, are left out. For images, see
[Images and logos](https://github.com/xtr-dev/payload-mailing/blob/main/docs/recipes.md#images-and-logos).

The slug is lowercased when a template is saved, and anything other than
letters and digits becomes a dash. The slug you pass to `sendEmail` is not
changed, so pass it as stored: `'Welcome'` does not find `welcome`.

## Variables

Write variables as `{{ name }}` in the subject, the content and link URLs.
With the default engine, [LiquidJS](https://liquidjs.com/), you also get
nested values (`{{ user.name }}`), conditions, loops and filters. A variable
that was not passed renders as an empty string.

There are no global variables. A template and its layout see only the
variables of that send, so a value such as `siteName` has to be passed on
every send or written into the layout as text.

A tag has to be typed in one formatting run. If half of `{{ name }}` is bold,
the editor stores it as two pieces and the engine does not see a tag.

A block can span paragraphs. Put `{% if isPremium %}` in one paragraph and
`{% endif %}` in a later one, and the paragraphs between them are left out
when the condition is false. The two paragraphs that held the tags remain in
the HTML as empty `<p></p>` elements.

To catch missing data, add entries under **Variables** and tick **Required**.
A send that omits a required variable, or passes `null` or `''`, is rejected
before an email is created. A dotted name such as `user.name` is looked up as
a nested path. Templates without declared variables accept anything.

Your code can also say which variables it passes for a slug. See
[Variables from code](#variables-from-code).

## Variables from code

The `templates` option holds a schema for each template slug your code sends.
A schema lists the variables a send of that slug passes. Wrap it in
`defineTemplates` so that TypeScript keeps the literal types:

```typescript
import { defineTemplates, mailingPlugin } from '@xtr-dev/payload-mailing'

export const templates = defineTemplates({
  'order-shipped': {
    variables: {
      orderNumber: { type: 'string', required: true, description: 'Shown in the subject.' },
      customer: {
        type: 'object',
        required: true,
        fields: { name: { type: 'string', required: true } },
      },
      items: {
        type: 'array',
        items: { type: 'object', fields: { title: { type: 'string' }, quantity: { type: 'number' } } },
      },
      trackingUrl: { type: 'url' },
    },
  },
})

mailingPlugin({ templates })
```

Each variable has a `type`, and optionally `required` and a `description`
that the template editor shows. The types are:

| Type | A value matches when it is |
| --- | --- |
| `string` | a string |
| `number` | a finite number |
| `boolean` | `true` or `false` |
| `date` | a `Date`, or a string that `new Date()` can read |
| `url` | an absolute URL with the scheme `http` or `https`. Set `schemes`, for example `schemes: ['mailto']`, to allow others. |
| `email` | a plain address such as `ada@example.com`, the same rule as for recipients |
| `object` | an object. Its `fields` are schemas of their own. |
| `array` | an array. Each element has to match `items`. |

A name with a dot, such as `'user.name'`, is a path into a nested object,
the same as `user` of type `object` with a field `name`. Pass the value
nested, `{ user: { name: 'Ada' } }`, because that is what `{{ user.name }}`
reads in the template. A top-level key `'user.name'` renders as empty, so a
send that passes one is refused.

The keys of `templates` are template slugs as they are stored: lowercase,
with dashes. The plugin refuses to start with a key such as
`'Order Shipped'` and names the form to use, `'order-shipped'`.

### What a send checks

`sendEmail` with a slug that has a schema checks the variables before it
looks up the template. A required variable without a value, or a value of
the wrong type, refuses the send with a `TemplateVariablesError`, and no email
is created. `null` and `''` count as no value, as they do for the
**Required** flag.

The error names every problem by its path:

```text
Template "order-shipped" was given invalid variables: customer.name must be a string, got number; orderNumber is required (string) but missing
```

Its `problems` property holds the same sentences as an array, and
`templateSlug` holds the slug. The messages name the kind of value that was
passed, never the value itself, so personal data does not end up in logs or
job records.

Variables that the schema does not name are allowed and passed to the
template as usual. An optional object that is not passed is not checked, so
its required fields only count when the object is there. A
[send-time variable](#send-time-variables) counts as passed and its type is
not checked, because its value is only known when the email goes out.

Only `sendEmail`, and the `schedule-email` task that calls it, checks the
schema. An email written straight to the `emails` collection, through the
API or the admin panel, is not checked.

### Typed sends

`createMailer` gives a `sendEmail` that TypeScript checks against the same
schemas. The slug has to be one of them, required variables have to be
there, and each value has to have its type:

```typescript
import { createMailer } from '@xtr-dev/payload-mailing'
import { templates } from './templates'

const mailer = createMailer(templates)

await mailer.sendEmail(payload, {
  template: {
    slug: 'order-shipped',
    variables: { orderNumber: 'A-1042', customer: { name: 'Ada' } },
  },
  data: { to: 'ada@example.com' },
})
```

In a typed send, a variable name that the schema does not have is a type
error, so a typo is found before the code runs. The plain `sendEmail` still
takes any slug and any variables, and checks them at run time only. Both
use the schema from the plugin option at run time, so pass the same object to
`mailingPlugin` and to `createMailer`.

### In the template editor

A template whose slug has a schema gets a **Variables from code** panel
above the **Variables** list. It lists every variable with its type, whether
it is required, and its description.

<p align="center"><img src="https://raw.githubusercontent.com/xtr-dev/payload-mailing/main/.github/assets/screenshots/template-variables-from-code.png" width="820" alt="The Variables from code panel: a table of the variables of order-shipped with their types and descriptions, and two warnings below it, one for a typo in the subject and one for a required variable that the template does not use."></p>

As you edit, the panel checks the subject, the content and link URLs
against the schema and shows two kinds of warning:

- A variable the template uses that the schema does not provide. This is
  most often a typo, such as `{{ ordrNumber }}`.
- A required variable that the template never uses.

A variable inside a condition or a loop counts as used. Loop variables, such
as `item` in `{% for item in items %}`, and variables the template assigns
itself are not checked. A required variable that only the template's layout
uses counts as used.

The warnings do not stop a save. After a save, the saved template is
checked again, and a message lists its warnings if it has any. To refuse
such a save instead, set `templateSchemaWarnings: 'block'`. The save then
fails with each warning as an error on the **Subject** or **Content** field
that uses the variable, also for a save through the API.

A template
that does not parse is not refused by this check.

The checks use the analysis of LiquidJS, the default engine. With
`templateEngine: 'mustache'` or `'simple'`, or a `templateRenderer`, the panel
lists the variables and says that the template is not checked. Sends are
checked in every case.

The panel is a component from the import map, like the preview.
`adminPreview: false` leaves it out. The check on save still runs.

### Variables from code and the Variables list

For a slug that has a schema, the schema replaces the **Variables** list of
the template document. `sendEmail` does not check the **Required** flags of
that list, and the list is read-only in the admin panel. A change to it
through the API is ignored, as for any field the user may not update.

Templates whose slug has no schema work as before: their **Variables** list
is checked on every send, and the panel is not shown.

When the app starts, the plugin logs a warning for each slug in `templates`
that has no template document yet. It still starts, because templates are
content that an editor may create later. A send to such a slug fails with
`Template not found`, as it does without a schema.

## Escaping

| Where | What happens to a variable's value |
| --- | --- |
| HTML body | HTML-escaped. Write `{{ value \| raw }}` (LiquidJS) or `{{{ value }}}` (Mustache) to insert it as markup. The `'simple'` engine has no way to do that. |
| Plain-text body, subject | Inserted as is. |
| Link URL, such as `{{link}}` | HTML-escaped. A value with the scheme `javascript:`, `data:` or `vbscript:` is refused. Other schemes are not checked. See [Links](#links). |
| HTML layout | HTML-escaped, with no raw opt-out. Only `{{ content }}`, the rendered body, is inserted as markup. |

Use `| raw` or `{{{ }}}` only on values your own code produced. Text that an editor types
in the content field is always escaped, so an editor cannot add HTML tags by
typing them. LiquidJS `{% echo value %}` is escaped like `{{ value }}`.

The subject is stored as rendered, line breaks included. When the email is
handed to the email adapter, line breaks in the subject are replaced with
spaces, so a value cannot add headers to the message whichever adapter you
use.

When a variable holds markup, give the two parts different values with
`perPart`. The subject uses the text value.

```typescript
import { perPart, sendEmail } from '@xtr-dev/payload-mailing'

await sendEmail(payload, {
  template: {
    slug: 'login-link',
    variables: {
      // In the template: {{ button | raw }}
      button: perPart({
        html: '<a href="https://example.com/login?t=abc">Log in</a>',
        text: 'Log in: https://example.com/login?t=abc',
      }),
    },
  },
  data: { to: 'ada@example.com' },
})
```

## Send-time variables

A send-time variable is a template variable whose value is not stored. Name
it in `sendEmail`'s `template.sendTimeVariables`, and set the plugin option
`resolveSendTimeVariables` to a function that returns its value. The section
[Secrets in an email](https://github.com/xtr-dev/payload-mailing/blob/main/docs/sending.md#secrets-in-an-email)
has a complete example.

`sendEmail` renders the template with a placeholder as the variable's value,
for example `~~send-time.orderToken.5f0c2c1e9a7b4d3e8f6a1b2c3d4e5f60~~`. The
stored `subject`, `html`, `text` and `variables` hold that placeholder. A
value passed in `variables` under the same name is ignored. On each delivery
attempt the plugin calls `resolveSendTimeVariables` and puts the values into
the message it hands to the email adapter:

| Where | What happens to the value |
| --- | --- |
| HTML body, layout included | HTML-escaped. `\| raw` and `{{{ }}}` do not change that. |
| Plain-text body | Inserted as is. |
| Subject | Inserted as is, and line breaks become spaces. |

In the template, output the variable as it is: `{{ orderToken }}`, alone or
inside a link URL. While the template is rendered the variable holds the
placeholder, so a filter (`{{ orderToken | upcase }}`), a comparison or a
loop works on the placeholder and not on the value.

A placeholder that a
filter changed is not recognised when the email is sent and reaches the
recipient as it is. `sendEmail` logs a warning when a variable it was told
is send-time does not appear in the rendered email.

Only a top-level variable can be send-time. `sendEmail` throws for a name
with a dot, and for one with characters other than letters, digits and
underscores. The preview in the admin panel does not know which variables a
send will name, and renders the sample value typed for it.

What a placeholder is and is not:

- The hex part is a signature made with Payload's `secret`. Text that only
  looks like a placeholder, for example typed into a form and passed as an
  ordinary variable, has no valid signature. It is sent as it is, and
  `resolveSendTimeVariables` is not called for it.
- A user who can read the `emails` collection can copy a placeholder, and
  one who can also create or edit emails can put it in an email addressed to
  themselves. The plugin would call `resolveSendTimeVariables` for that
  email. Have the function check that the email's recipients may receive the
  value, as the example in
  [Secrets in an email](https://github.com/xtr-dev/payload-mailing/blob/main/docs/sending.md#secrets-in-an-email)
  does.
- If Payload's `secret` changes, the placeholders in emails that are still
  `pending` are no longer recognised and those emails are sent with the
  placeholder in them.
- The link check for script-capable schemes runs when the email is created,
  on the placeholder. A send-time value that is a whole URL is not checked,
  so return only URLs your own code built.

The plugin's own error messages and logs name send-time variables and never
quote their values. If the email adapter or `beforeSend` throws an error
that quotes the message, each value of four characters or more is replaced
with `[send-time variable <name>]` before the error is stored or logged. The
message of an error thrown by `resolveSendTimeVariables` is stored as it is.

Emails sent without a template have no send-time variables.

## Links

A link URL in the editor can contain variables, such as `{{siteUrl}}/account`
or `{{resetUrl}}`. Leave out the spaces inside the braces, because the link
field rejects URLs with spaces.

A URL typed in the editor is only kept when it starts with `http:`, `https:`
or `mailto:`, or is relative. Anything else becomes `#`. That check runs on
the URL as typed.

The value of a variable is checked after rendering, and
only for schemes that can run script: with `resetUrl: 'javascript:alert(1)'`,
a `data:` URL or a `vbscript:` URL, the email contains `<a href="#">` and the
error is logged. With `strictTemplates: true`, `sendEmail` throws a
`TemplateRenderError` instead.

Capitals, leading whitespace and control
characters, and tabs or line breaks inside the scheme make no difference.
Any other value, such as `https:`, `mailto:`, `tel:` or a relative URL, is
used as it is. The plain-text body shows the URL as text and is not changed.

So a variable can still point a link at a site you did not expect. Pass only
URLs you built yourself. If a URL comes from user input, check its scheme
first and pass it unchanged.

Here `input` is such a URL and `share` a template with that link:

```typescript
const url = new URL(input) // throws on a malformed or relative URL
if (url.protocol !== 'https:') throw new Error('Unexpected link scheme')
await sendEmail(payload, {
  template: { slug: 'share', variables: { link: url.href } },
  data: { to: 'ada@example.com' },
})
```

Do not run a variable through the exported `safeUrl`. `safeUrl` returns
HTML-escaped text, or `#` when the scheme is not `http:`, `https:` or `mailto:`, and the template engine escapes the value again, so
`?a=1&b=2` arrives as `?a=1&amp;amp;b=2` in the HTML body and as
`?a=1&amp;b=2` in the text body. `safeUrl` and `escapeHtml` are for HTML you
build yourself: a `| raw` variable or the `html` of a send without a template.

Links to other Payload documents ("internal links") are sent as plain text
unless you set the `resolveInternalLink` option.

## Filters

LiquidJS templates have the
[built-in filters](https://liquidjs.com/filters/overview.html) and three from
the plugin:

| Filter | Example | Output |
| --- | --- | --- |
| `formatDate` | `{{ createdAt \| formatDate: "long" }}` | `December 11, 2026` with `"long"`, a numeric date with `"short"`, and a date and time with no argument. |
| `formatCurrency` | `{{ total \| formatCurrency }}` | `$12.50` for the number `12.5`. The number is the amount itself, not cents. |
| `capitalize` | `{{ name \| capitalize }}` | First letter in upper case, the rest unchanged. This replaces the built-in `capitalize`, which also lowercases the rest. |

`formatDate` and `formatCurrency` use the plugin's `locale`, `currency` and
`timeZone` options. A template can override them per use:
`{{ d | formatDate: "long", "nl-NL" }}` and
`{{ total | formatCurrency: "EUR", "nl-NL" }}`.

## Template engines

Set `templateEngine` to pick the syntax:

| Engine | Syntax | Notes |
| --- | --- | --- |
| `'liquidjs'` (default) | `{{ user.name }}`, `{% if %}`, filters | The engine the rest of this page describes. It has no file access: `{% render %}`, `{% include %}` and `{% layout %}` fail. |
| `'mustache'` | `{{ name }}`, `{{{ name }}}` for markup, sections | No filters, so `\| raw` does not exist here. |
| `'simple'` | `{{name}}` only | No spaces inside the braces, no dotted names, no logic. An unknown name is left in the text. A value in the HTML body is always escaped. |

For any other engine, pass `templateRenderer: (template, variables) => string`
(it may return a promise). The plugin calls it separately for the subject, the
HTML body, the text body and each layout, and does not tell it which of those
it is rendering.

The plugin does no escaping for a custom renderer. Because
the renderer cannot tell the HTML body from the subject, escape on the sending
side: pass values that may contain markup characters as
`perPart({ html: escapeHtml(value), text: value })`.

## When a template fails to render

With `strictTemplates: true`, which the quick start sets, a template that does
not parse or render is rejected: `sendEmail` throws a `TemplateRenderError`,
no email is created, and the admin preview shows the error. An unknown
LiquidJS filter is an error too. Saving a template does not validate it, so
check the preview after editing.

The default is `strictTemplates: false`, the behaviour of releases before the
option existed. A template with a syntax error is then still sent.

The error
is logged, and the affected part is rendered with the `simple` engine instead:
`{{name}}` is replaced, while `{{ name }}` with spaces and every `{% %}` tag
appear in the email as typed. In the HTML body the replaced values and the
rest of the text are HTML-escaped.

The same fallback is used when the
`liquidjs` or `mustache` package is not installed. A custom `templateRenderer`
that throws leaves the part as typed.

## Layouts

A layout is a wrapper defined in the plugin config. The rendered template
body is placed at `{{ content }}`.

```typescript
mailingPlugin({
  layouts: {
    branded: {
      html: '<html><body><main>{{ content }}</main><footer>{{ siteName }}</footer></body></html>',
      text: '{{ content }}\n-- \n{{ siteName }}', // optional
    },
  },
  defaultLayout: 'branded',
})
```

Once layouts exist, each template gets a **Layout** field with **Use default**,
**None** and the layout names. A layout sees the same variables as the
template. Without a `text` variant, the plain-text body is not wrapped.

Layouts apply to emails sent from a template. They do not apply to the
subject or to emails sent with your own `html`.

## Preview

<p align="center"><img src="https://raw.githubusercontent.com/xtr-dev/payload-mailing/main/.github/assets/screenshots/template-preview.png" width="820" alt="The preview below the template form: the subject and HTML body rendered with the sample variables, inside a layout with a coloured header."></p>

The template form shows a live preview of the HTML and text output, rendered
on the server with the **Sample Variables** you enter. Sample variables are
only used for the preview.

The preview follows the form as you type for a
user with `update` or `create` access on the templates collection. A user
with `read` access only sees the saved template, rendered with its saved
sample variables.

The preview needs the import map entry from step 3 of the
[quick start](https://github.com/xtr-dev/payload-mailing/blob/main/docs/getting-started.md). Set `adminPreview: { templates: false }` to remove it.

`renderTemplate(payload, slug, variables)` renders the same way in code and
resolves with `{ html, text, subject }`. It applies the layout, `perPart`
values and `strictTemplates` like a send does. It throws when the slug does
not exist. It does not check required variables or the schema from
`templates`.
