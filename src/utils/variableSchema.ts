import { isPlainEmailAddress } from './helpers.js'
import { isPerPartValue } from './perPart.js'
import { isMissingValue } from './templateVariables.js'

/** The scalar types a template variable can be declared with. */
export type TemplateVariableScalarType = 'boolean' | 'date' | 'email' | 'number' | 'string' | 'url'

interface TemplateVariableSchemaBase {
  /** Shown next to the variable in the template editor. */
  description?: string
  /**
   * A send without a value for this variable is refused. `null` and `''`
   * count as no value, as they do for the admin panel's Required flag.
   */
  required?: boolean
}

/**
 * What a send provides for one template variable.
 *
 * - `string`, `number` (finite), `boolean`
 * - `date`: a `Date`, or a string that `new Date()` can read
 * - `url`: an absolute URL whose scheme is `http` or `https`, or one of `schemes`
 * - `email`: a plain address such as `ada@example.com`
 * - `object` with `fields`, each a schema of its own
 * - `array` with `items`, the schema every element has to match
 */
export type TemplateVariableSchema =
  | ({
      /**
       * For `url` only: the schemes a URL may have, with or without the
       * colon. Default `['http', 'https']`.
       */
      schemes?: readonly string[]
      type: TemplateVariableScalarType
    } & TemplateVariableSchemaBase)
  | ({ fields: { [name: string]: TemplateVariableSchema }; type: 'object' } & TemplateVariableSchemaBase)
  | ({ items: TemplateVariableSchema; type: 'array' } & TemplateVariableSchemaBase)

/** The variables a send provides for one template slug. */
export interface TemplateSchema {
  /**
   * Keyed by variable name. A dotted name such as `user.name` is a path into
   * a nested object: a send passes `{ user: { name } }`, the shape the
   * template reads. A top-level key `'user.name'` does not count.
   */
  variables: { [name: string]: TemplateVariableSchema }
}

/** Variable schemas keyed by template slug: the plugin's `templates` option. */
export type TemplateSchemas = { [slug: string]: TemplateSchema }

/**
 * The code schema of a template slug, or `undefined` when the slug has none.
 * Only the option's own keys count, so a slug such as `constructor` does not
 * find a property of `Object.prototype`.
 */
export const schemaForSlug = (
  schemas: TemplateSchemas | undefined,
  slug: null | string | undefined,
): TemplateSchema | undefined =>
  schemas && typeof slug === 'string' && Object.prototype.hasOwnProperty.call(schemas, slug) ? schemas[slug] : undefined

/**
 * Thrown by `sendEmail` when the variables of a send do not match the code
 * schema of its template. Nothing has been created when it is thrown.
 */
export class TemplateVariablesError extends Error {
  /** One sentence per problem, each starting with the variable's path. */
  readonly problems: string[]
  readonly templateSlug: string

  constructor(templateSlug: string, problems: string[]) {
    super(`Template "${templateSlug}" was given invalid variables: ${problems.join('; ')}`)
    this.name = 'TemplateVariablesError'
    this.templateSlug = templateSlug
    this.problems = problems
  }
}

const TYPE_NAMES: Record<TemplateVariableSchema['type'], string> = {
  array: 'an array',
  boolean: 'a boolean',
  date: 'a date (a Date or a date string)',
  email: 'an email address',
  number: 'a number',
  object: 'an object',
  string: 'a string',
  url: 'an absolute URL',
}

const DEFAULT_URL_SCHEMES = ['http', 'https']

const schemesOf = (schema: TemplateVariableSchema): string[] =>
  ('schemes' in schema && schema.schemes ? [...schema.schemes] : DEFAULT_URL_SCHEMES).map((scheme) =>
    scheme.toLowerCase().replace(/:$/, ''),
  )

const typeName = (schema: TemplateVariableSchema): string =>
  schema.type === 'url'
    ? `an absolute ${schemesOf(schema).join(' or ')} URL`
    : TYPE_NAMES[schema.type]

// Only the kind of a value is described, never the value itself: the error
// ends up in logs and job records, and a value can be personal data.
const describeValue = (value: unknown): string => {
  if (value === null) {return 'null'}
  if (Array.isArray(value)) {return 'array'}
  if (value instanceof Date) {return Number.isNaN(value.getTime()) ? 'an invalid Date' : 'Date'}
  if (typeof value === 'number' && Number.isNaN(value)) {return 'NaN'}
  return typeof value
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date)

const isUrlWithScheme = (value: string, schemes: string[]): boolean => {
  try {
    return schemes.includes(new URL(value).protocol.slice(0, -1))
  } catch {
    return false
  }
}

const matchesScalar = (schema: TemplateVariableSchema, value: unknown): boolean => {
  switch (schema.type as TemplateVariableScalarType) {
    case 'boolean':
      return typeof value === 'boolean'
    case 'date':
      if (value instanceof Date) {return !Number.isNaN(value.getTime())}
      return typeof value === 'string' && !Number.isNaN(new Date(value).getTime())
    case 'email':
      return isPlainEmailAddress(value)
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
    case 'string':
      return typeof value === 'string'
    case 'url':
      return typeof value === 'string' && isUrlWithScheme(value, schemesOf(schema))
  }
}

const sortedEntries = <T>(record: { [key: string]: T }): [string, T][] =>
  Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))

/** Checks one present value against its schema and adds a sentence per problem. */
const checkValue = (schema: TemplateVariableSchema, value: unknown, path: string, problems: string[]): void => {
  // A perPart value is a different value per MIME part: each has to fit.
  if (isPerPartValue(value)) {
    const before = problems.length
    checkValue(schema, value.html, path, problems)
    if (problems.length === before) {
      checkValue(schema, value.text, path, problems)
    }
    return
  }

  const mismatch = () => problems.push(`${path} must be ${typeName(schema)}, got ${describeValue(value)}`)

  if (schema.type === 'object') {
    if (!isPlainObject(value)) {
      mismatch()
      return
    }
    checkFields(schema.fields, value, `${path}.`, problems)
    return
  }

  if (schema.type === 'array') {
    if (!Array.isArray(value)) {
      mismatch()
      return
    }
    value.forEach((item, index) => {
      const itemPath = `${path}[${index}]`
      if (isMissingValue(item)) {
        problems.push(`${itemPath} must be ${typeName(schema.items)}, got ${describeValue(item)}`)
        return
      }
      checkValue(schema.items, item, itemPath, problems)
    })
    return
  }

  if (!matchesScalar(schema, value)) {
    mismatch()
  }
}

/**
 * Follows a dotted name through nested objects, the way LiquidJS reads
 * `{{ user.name }}`. A top-level key that contains the dot itself is not
 * found: the template would render it as empty.
 */
const lookupPath = (values: Record<string, unknown> | undefined, name: string): unknown => {
  let value: unknown = values
  for (const segment of name.split('.')) {
    if (value === null || typeof value !== 'object') {return undefined}
    value = (value as Record<string, unknown>)[segment.trim()]
  }
  return value
}

/** `{ user: { name } }` for `user.name`. */
const nestedHint = (name: string): string => {
  const segments = name.split('.').map((segment) => segment.trim())
  let hint = `{ ${segments[segments.length - 1]} }`
  for (const segment of segments.slice(0, -1).reverse()) {
    hint = `{ ${segment}: ${hint} }`
  }
  return hint
}

const checkFields = (
  fields: { [name: string]: TemplateVariableSchema },
  values: Record<string, unknown> | undefined,
  prefix: string,
  problems: string[],
  skip: ReadonlySet<string> = new Set(),
): void => {
  for (const [name, schema] of sortedEntries(fields)) {
    if (skip.has(name)) {continue}
    const path = `${prefix}${name}`
    const value = lookupPath(values, name)
    if (isMissingValue(value) && name.includes('.') && values && Object.prototype.hasOwnProperty.call(values, name)) {
      problems.push(
        `${path} was passed as the key "${name}", which the template does not read. Pass it nested: ${nestedHint(name)}`,
      )
      continue
    }
    if (isMissingValue(value)) {
      if (schema.required) {
        problems.push(`${path} is required (${schema.type}) but missing`)
      }
      continue
    }
    checkValue(schema, value, path, problems)
  }
}

/**
 * Lists what is wrong with `variables` for a template with this schema: a
 * required variable without a value, or a value of the wrong type. Variables
 * the schema does not name are allowed. Names in `sendTimeNames` count as
 * provided and are not type-checked, because their value is only known when
 * the email goes out.
 */
export const checkTemplateVariables = (
  schema: TemplateSchema,
  variables: Record<string, unknown> | undefined,
  options: { sendTimeNames?: readonly string[] } = {},
): string[] => {
  const problems: string[] = []
  checkFields(schema.variables, variables ?? {}, '', problems, new Set(options.sendTimeNames ?? []))
  return problems
}

/** Throws a {@link TemplateVariablesError} when {@link checkTemplateVariables} finds a problem. */
export const validateTemplateVariables = (
  slug: string,
  schema: TemplateSchema,
  variables: Record<string, unknown> | undefined,
  options: { sendTimeNames?: readonly string[] } = {},
): void => {
  const problems = checkTemplateVariables(schema, variables, options)
  if (problems.length > 0) {
    throw new TemplateVariablesError(slug, problems)
  }
}

/**
 * A segment of a variable path as the template uses it: a property name, an
 * array index, or `'*'` for an index the template computes (`items[i]`).
 */
export type UsedPathSegment = number | string

/** A problem the template editor reports for a template with a code schema. */
export interface TemplateSchemaWarning {
  /**
   * The template field the warning is about: `subject` when the subject
   * uses the unknown variable, `content` otherwise (also for `unused`).
   */
  field?: 'content' | 'subject'
  /**
   * `unknown`: the template uses a variable the schema does not provide.
   * `unused`: the schema requires a variable the template never uses.
   */
  kind: 'unknown' | 'unused'
  message: string
  /** The variable's path, e.g. `customer.name` or `items[0].title`. */
  path: string
}

/**
 * A schema with dotted names split into nested objects, so a used path can be
 * followed one segment at a time. An object made up for a dotted name is
 * required when one of its fields is.
 */
type SchemaNode =
  | { fields: Map<string, SchemaNode>; required: boolean; type: 'object' }
  | { items: SchemaNode; required: boolean; type: 'array' }
  | { required: boolean; type: TemplateVariableScalarType }

const toNode = (schema: TemplateVariableSchema): SchemaNode => {
  if (schema.type === 'object') {
    return { type: 'object', fields: toFieldNodes(schema.fields), required: Boolean(schema.required) }
  }
  if (schema.type === 'array') {
    return { type: 'array', items: toNode(schema.items), required: Boolean(schema.required) }
  }
  return { type: schema.type, required: Boolean(schema.required) }
}

const toFieldNodes = (fields: { [name: string]: TemplateVariableSchema }): Map<string, SchemaNode> => {
  const root = new Map<string, SchemaNode>()
  for (const [name, schema] of Object.entries(fields)) {
    const segments = name.split('.').map((segment) => segment.trim())
    let level = root
    for (const [index, segment] of segments.entries()) {
      if (index === segments.length - 1) {
        const node = toNode(schema)
        const existing = level.get(segment)
        // `user` declared as an object and `user.name` as a field of it: keep both.
        if (existing?.type === 'object' && node.type === 'object') {
          for (const [key, value] of node.fields) {existing.fields.set(key, value)}
          existing.required ||= node.required
        } else {
          level.set(segment, node)
        }
        continue
      }
      let parent = level.get(segment)
      if (parent?.type !== 'object') {
        parent = { type: 'object', fields: new Map(), required: false }
        level.set(segment, parent)
      }
      parent.required ||= Boolean(schema.required)
      level = parent.fields
    }
  }
  return root
}

const formatPath = (segments: readonly UsedPathSegment[]): string =>
  segments
    .map((segment, index) =>
      typeof segment === 'number' ? `[${segment}]` : segment === '*' ? '[]' : index === 0 ? segment : `.${segment}`,
    )
    .join('')

/** Whether the schema provides the value at this used path. */
const provides = (fields: Map<string, SchemaNode>, path: readonly UsedPathSegment[]): boolean => {
  const [first, ...rest] = path
  if (typeof first !== 'string') {return false}
  let node = fields.get(first)
  if (!node) {return false}
  for (const segment of rest) {
    if (node.type === 'object') {
      const next: SchemaNode | undefined = typeof segment === 'string' ? node.fields.get(segment) : undefined
      if (!next) {return false}
      node = next
    } else if (node.type === 'array') {
      // Liquid's `size`, `first` and `last` work on arrays.
      if (segment === 'size') {return true}
      if (typeof segment === 'number' || segment === '*' || segment === 'first' || segment === 'last') {
        node = node.items
      } else {
        return false
      }
    } else {
      // A string has a `size`. Nothing else has properties a template can read.
      return node.type === 'string' && segment === 'size'
    }
  }
  return true
}

/** Paths of required variables whose parents are all required too. */
const requiredPaths = (fields: Map<string, SchemaNode>, prefix: string[] = []): string[][] => {
  const paths: string[][] = []
  for (const [name, node] of fields) {
    if (!node.required) {continue}
    const path = [...prefix, name]
    paths.push(path)
    if (node.type === 'object') {paths.push(...requiredPaths(node.fields, path))}
  }
  return paths
}

/**
 * Compares the variables a template uses with its code schema:
 *
 * - a used path the schema does not provide (`unknown`), most likely a typo;
 * - a required variable that no used path reaches (`unused`). Using an object
 *   as a whole (`{{ customer }}`, or a loop over an array) counts as using its
 *   fields.
 *
 * `usedPaths` come from the template engine's own analysis (see
 * `templateUsage.ts`), with the loop and assigned variables of the template
 * left out.
 */
export const findSchemaWarnings = (
  schema: TemplateSchema,
  usedPaths: readonly (readonly UsedPathSegment[])[],
): TemplateSchemaWarning[] => {
  const fields = toFieldNodes(schema.variables)
  const warnings: TemplateSchemaWarning[] = []
  const reported = new Set<string>()

  for (const used of usedPaths) {
    const path = formatPath(used)
    if (reported.has(path) || provides(fields, used)) {continue}
    reported.add(path)
    warnings.push({
      kind: 'unknown',
      message: `"${path}" is used in the template, but the code does not provide it. Check for a typo.`,
      path,
    })
  }

  for (const required of requiredPaths(fields)) {
    const isUsed = usedPaths.some((used) => {
      const length = Math.min(used.length, required.length)
      for (let index = 0; index < length; index++) {
        if (used[index] !== required[index]) {return false}
      }
      return true
    })
    if (!isUsed) {
      const path = required.join('.')
      warnings.push({
        kind: 'unused',
        message: `"${path}" is required by the code, but the template never uses it.`,
        path,
      })
    }
  }

  return warnings
}
