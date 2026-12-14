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

type PlainKeys<F> = { [K in keyof F & string]: K extends `${string}.${string}` ? never : K }[keyof F & string]

/** The first segments of the dotted names, `user` for `user.first`. */
type DottedHeads<F> = { [K in keyof F & string]: K extends `${infer H}.${string}` ? H : never }[keyof F & string]

/** The dotted names under one head, without it: `{ first: … }` for head `user`. */
type UnderHead<F, H extends string> = { [K in keyof F & string as K extends `${H}.${infer T}` ? T : never]: F[K] }

type HasRequired<F> = [RequiredKeys<F>] extends [never] ? false : true

/**
 * The variables object for a schema's `variables` (or an object's `fields`):
 * required names are required properties, the others optional. A dotted
 * name such as `user.first` becomes a nested object, `{ user: { first } }`,
 * because that is what the template reads; the object is required when one
 * of its names is.
 */
export type TemplateVariablesOf<F> = F extends unknown ? Simplify<
  {
    [H in DottedHeads<F> as HasRequired<UnderHead<F, H>> extends true ? H : never]: TemplateVariablesOf<UnderHead<F, H>>
  } & {
    [H in DottedHeads<F> as HasRequired<UnderHead<F, H>> extends true ? never : H]?: null | TemplateVariablesOf<
      UnderHead<F, H>
    >
  } & { [K in Exclude<PlainKeys<F>, RequiredKeys<F>>]?: null | TemplateVariableValue<F[K]> } & {
    [K in Extract<PlainKeys<F>, RequiredKeys<F>>]: TemplateVariableValue<F[K]>
  }
> : never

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
type LooseSchemas = { [slug: string]: { variables: { [name: string]: { type: string } } } }

/**
 * The message a schema object gets when its `type` values were widened to
 * `string`, which happens when it was not written inside `defineTemplates`.
 */
type DefineTemplatesHint = 'Wrap the schemas in defineTemplates(...) so that their literal types are kept'

export const createMailer = <const T extends LooseSchemas>(templates: T extends TemplateSchemas ? T : DefineTemplatesHint) => ({
  sendEmail: <
    K extends keyof T & string,
    TEmail extends BaseEmailDocument = BaseEmailDocument,
    S extends string = never,
  >(
    payload: Payload,
    options: T extends TemplateSchemas ? TypedSendEmailOptions<T, K, TEmail, S> : never,
  ): Promise<TEmail> => sendEmail<TEmail>(payload, options as unknown as SendEmailOptions<TEmail>),
  templates: templates as T,
})
