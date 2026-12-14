import type { Payload } from 'payload'

import type { SendEmailOptions } from './sendEmail.js'
import type { BaseEmailDocument } from './types/index.js'
import type { PerPartValue } from './utils/perPart.js'
import type { TemplateSchemas } from './utils/variableSchema.js'

import { sendEmail } from './sendEmail.js'

type Simplify<T> = { [K in keyof T]: T[K] } & {}

type ScalarValue<T> = T extends 'number'
  ? number
  : T extends 'boolean'
    ? boolean
    : T extends 'date'
      ? Date | string
      : // string, url and email; perPart gives each MIME part its own value.
        PerPartValue<string, string> | string

/** The TypeScript type of a value for one variable schema. */
export type TemplateVariableValue<S> = S extends { fields: infer F; type: 'object' }
  ? TemplateVariablesOf<F>
  : S extends { items: infer I; type: 'array' }
    ? readonly TemplateVariableValue<I>[]
    : S extends { type: infer T }
      ? ScalarValue<T>
      : never

type RequiredKeys<F> = { [K in keyof F]: F[K] extends { required: true } ? K : never }[keyof F]

/**
 * The variables object for a schema's `variables` (or an object's `fields`):
 * required names are required properties, the others optional.
 */
export type TemplateVariablesOf<F> = Simplify<
  { [K in Exclude<keyof F, RequiredKeys<F>>]?: null | TemplateVariableValue<F[K]> } & {
    [K in RequiredKeys<F>]: TemplateVariableValue<F[K]>
  }
>

// Send-time variables get their value when the email goes out, so a send
// that lists them does not have to pass them.
type VariablesWithSendTime<V, S extends string> = [S] extends [never]
  ? V
  : Simplify<Omit<V, S> & Partial<Pick<V, Extract<S, keyof V>>>>

type VariablesProperty<V> = {} extends V ? { variables?: V } : { variables: V }

/** `sendEmail`'s options for one slug of a set of template schemas. */
export type TypedSendEmailOptions<
  T extends TemplateSchemas,
  K extends keyof T & string,
  TEmail extends BaseEmailDocument = BaseEmailDocument,
  S extends string = never,
> = {
  template: {
    sendTimeVariables?: readonly S[]
    slug: K
  } & VariablesProperty<VariablesWithSendTime<TemplateVariablesOf<T[K]['variables']>, S>>
} & Omit<SendEmailOptions<TEmail>, 'template'>

/**
 * Returns the template schemas as given, with their literal types kept, for
 * the plugin's `templates` option and for {@link createMailer}.
 *
 * ```ts
 * export const templates = defineTemplates({
 *   'order-shipped': {
 *     variables: {
 *       orderNumber: { type: 'string', required: true },
 *       trackingUrl: { type: 'url' },
 *     },
 *   },
 * })
 * ```
 */
export const defineTemplates = <const T extends TemplateSchemas>(templates: T): T => templates

/**
 * A `sendEmail` that TypeScript checks against template schemas: the slug
 * must be one of the schemas, required variables must be passed, and every
 * variable must have its declared type. A variable name the schema does not
 * have is a type error here, although `sendEmail` itself accepts it.
 *
 * The runtime check is the same as the plain `sendEmail`'s and comes from the
 * plugin's `templates` option, so pass the same object to both.
 *
 * ```ts
 * const mailer = createMailer(templates)
 * await mailer.sendEmail(payload, {
 *   template: { slug: 'order-shipped', variables: { orderNumber: 'A-1' } },
 *   data: { to: 'ada@example.com' },
 * })
 * ```
 */
export const createMailer = <const T extends TemplateSchemas>(templates: T) => ({
  sendEmail: <K extends keyof T & string, TEmail extends BaseEmailDocument = BaseEmailDocument, S extends string = never>(
    payload: Payload,
    options: TypedSendEmailOptions<T, K, TEmail, S>,
  ): Promise<TEmail> => sendEmail<TEmail>(payload, options as unknown as SendEmailOptions<TEmail>),
  templates,
})
