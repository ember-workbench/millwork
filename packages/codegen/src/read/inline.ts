// A part of a contract as a JSON Schema that stands alone: each `$ref` has its target in place.
// The Formwright forms give such a part to `<SchemaFields>`, which reads only local `$ref`s.
import is from '@sindresorhus/is'

import type { Source } from '../ir.js'
import { plainSchema } from './form-facts.js'
import { LIST_KEYWORDS, SCHEMA_LISTS, SCHEMA_MAPS, SCHEMA_ONE, VALUE_KEYWORDS } from './keywords.js'
import { rulesOf, type Located, type Schema } from './schema.js'

/** What the inliner needs of a walker. */
export interface SchemaReader {
  /** The schema as the dialect sees it. */
  view(schema: Schema): Schema
  /** The schema with the rules that count: in OpenAPI 3.0, a schema with a `$ref` has none. */
  ruled(schema: Schema): Schema
  /** Follows a `$ref`. */
  resolve(ref: string, at: Source): Located
}

/** The place of a schema, as text. */
export const placeOf = ({ file, pointer }: Source): string => `${file}#${pointer}`

/** The keywords that a form does not read, or that name a place in the contract. */
const DROPPED: ReadonlySet<string> = new Set([
  '$ref',
  '$id',
  '$schema',
  '$comment',
  '$defs',
  'definitions',
  'discriminator',
  'example',
  'examples',
  'nullable',
  'x-millwork',
  'x-millwork-name',
  'x-enum-varnames',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'minimum',
  'maximum',
])
const MAPS: ReadonlySet<string> = new Set(SCHEMA_MAPS)
const ONE: ReadonlySet<string> = new Set(SCHEMA_ONE)
const LISTS: ReadonlySet<string> = new Set(SCHEMA_LISTS)

/** The `type` of a schema with `nullable: true` (OpenAPI 3.0) as a JSON Schema has it. */
function nullableType(schema: Schema): Schema {
  const type = schema['type']
  return schema['nullable'] === true && is.string(type) ? { type: [type, 'null'] } : {}
}

/** The limits of a schema. A boolean flag of OpenAPI 3.0 becomes a limit. */
function limitsOf(schema: Schema): Schema {
  const { minimum, maximum, exclusiveMinimum, exclusiveMaximum } = rulesOf(schema)
  const limits = { minimum, maximum, exclusiveMinimum, exclusiveMaximum }
  return Object.fromEntries(Object.entries(limits).filter(([, limit]) => !is.undefined(limit)))
}

/** A schema with no rule that does not count: in OpenAPI 3.0, a rule of a value next to a `$ref`. */
function countedIn(reader: SchemaReader, input: Schema): Schema {
  const ruled = reader.ruled(input)
  const isRule = (keyword: string) =>
    VALUE_KEYWORDS.has(keyword) || LIST_KEYWORDS.has(keyword) || keyword === 'not'
  const entries = Object.entries(reader.view(input))
  return Object.fromEntries(entries.filter(([keyword]) => keyword in ruled || !isRule(keyword)))
}

/** The value of one keyword, with each subschema inlined. */
function inlineKeyword(
  reader: SchemaReader,
  keyword: string,
  value: unknown,
  at: Source,
  open: readonly string[],
): unknown {
  const one = (child: unknown) =>
    is.plainObject(child) ? inlineSchema(reader, child as Schema, at, open) : child
  // A property has a control, so its schema says all the rules of a plain value in one place.
  const property = (child: unknown) => {
    const inlined = one(child)
    if (!is.plainObject(child) || !is.plainObject(inlined)) return inlined
    return plainSchema(reader, { schema: child as Schema, source: at }, inlined as Schema, open)
  }
  if (MAPS.has(keyword) && is.plainObject(value)) {
    const read = keyword === 'properties' ? property : one
    const entries = Object.entries(value).map(([name, child]) => [name, read(child)] as const)
    return Object.fromEntries(entries.filter(([, child]) => !is.undefined(child)))
  }
  if (LISTS.has(keyword) && is.array(value)) {
    return value.map(one).filter(child => !is.undefined(child))
  }
  return ONE.has(keyword) ? one(value) : value
}

/**
 * A schema with the target of each `$ref` in place. A schema that holds itself has no end, so
 * the inner copy is `undefined`, and the keyword that holds it goes away. `open` has the schemas
 * that the walk is in.
 */
export function inlineSchema(
  reader: SchemaReader,
  input: Schema,
  at: Source,
  open: readonly string[] = [],
): Schema | undefined {
  const schema = countedIn(reader, input)
  const ref = schema['$ref']
  let base: Schema = {}
  if (is.string(ref)) {
    const { schema: target, source } = reader.resolve(ref, at)
    const place = placeOf(source)
    if (open.includes(place)) return undefined
    base = inlineSchema(reader, target, source, [...open, place]) ?? {}
  }
  const own: Schema = {}
  for (const [keyword, value] of Object.entries(schema)) {
    if (DROPPED.has(keyword)) continue
    const inlined = inlineKeyword(reader, keyword, value, at, open)
    if (!is.undefined(inlined)) own[keyword] = inlined
  }
  return withoutReadOnly({ ...base, ...own, ...nullableType(schema), ...limitsOf(schema) })
}

/** A schema with no `readOnly` property: a request does not send it. */
function withoutReadOnly(schema: Schema): Schema {
  const properties = Object.entries((schema['properties'] as Record<string, Schema>) ?? {})
  const dropped = new Set(properties.filter(([, p]) => p['readOnly'] === true).map(([k]) => k))
  if (dropped.size === 0) return schema
  const required = (schema['required'] as string[] | undefined) ?? []
  return {
    ...schema,
    properties: Object.fromEntries(properties.filter(([name]) => !dropped.has(name))),
    required: required.filter(name => !dropped.has(name)),
  }
}

/** The draft-07 `dependencies` as `dependentRequired` and `dependentSchemas`. */
function dependentsOf(schema: Schema): Schema {
  const legacy = Object.entries((schema['dependencies'] as Schema | undefined) ?? {})
  const names = legacy.filter(([, value]) => is.array(value))
  const schemas = legacy.filter(([, value]) => is.plainObject(value))
  const required = { ...(schema['dependentRequired'] as Schema), ...Object.fromEntries(names) }
  const dependent = { ...(schema['dependentSchemas'] as Schema), ...Object.fromEntries(schemas) }
  return {
    ...(Object.keys(required).length > 0 ? { dependentRequired: required } : {}),
    ...(Object.keys(dependent).length > 0 ? { dependentSchemas: dependent } : {}),
  }
}

/** `true` for a schema with logic next to its `$ref`, or next to the `$ref` of its items. */
export function hasRefLogic(schema: Schema): boolean {
  const items = schema['items']
  if (is.plainObject(items) && hasRefLogic(items as Schema)) return true
  const words = ['if', 'dependentRequired', 'dependentSchemas', 'dependencies']
  const isRef = is.string(schema['$ref']) || is.array(schema['allOf'])
  return isRef && words.some(word => !is.undefined(schema[word]))
}

/** The keywords of one schema that make a property depend on a value, with no `allOf`. */
function ownLogic(schema: Schema): Schema[] {
  const pick = (...keywords: string[]): Schema =>
    Object.fromEntries(
      keywords.filter(word => !is.undefined(schema[word])).map(word => [word, schema[word]]),
    )
  const parts = [
    is.undefined(schema['if']) ? {} : pick('if', 'then', 'else'),
    dependentsOf(schema),
    pick('oneOf'),
    pick('anyOf'),
  ]
  return parts.filter(part => Object.keys(part).length > 0)
}

/**
 * The logic of an object schema: `if`, `then` and `else`, the dependent properties, and a `oneOf`
 * or an `anyOf` next to its properties. Each entry is one part of an `allOf`. The logic of each
 * `allOf` part comes first. `open` has the schemas that the walk is in: a part that holds itself
 * adds no logic.
 */
export function logicOf(
  reader: SchemaReader,
  input: Schema,
  at: Source,
  open: readonly Schema[] = [],
): Schema[] {
  if (open.includes(input)) return []
  const inner = [...open, input]
  const schema = reader.view(input)
  const ref = schema['$ref']
  if (is.string(ref)) {
    const target = reader.resolve(ref, at)
    return logicOf(reader, target.schema, target.source, inner)
  }
  const parts = (schema['allOf'] as Schema[] | undefined) ?? []
  // `dependencies` is not a map of schemas only: a list of names stays as it is.
  const legacy = Object.entries((schema['dependencies'] as Schema | undefined) ?? {}).map(
    ([name, value]) =>
      [name, is.plainObject(value) ? inlineSchema(reader, value as Schema, at) : value] as const,
  )
  const own = ownLogic({ ...schema, dependencies: Object.fromEntries(legacy) }).map(part =>
    inlineSchema(reader, part, at)!,
  )
  return [...parts.flatMap(part => logicOf(reader, part, at, inner)), ...own]
}
