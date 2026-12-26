// What only a form needs to know of a property: if the contract accepts `null`, and the allowed
// values. The facts can be behind a `$ref`, in an `allOf` or in the option of an `anyOf`.
import is from '@sindresorhus/is'

import type { Allowed, FormFacts, Rules } from '../ir.js'
import type { SchemaReader } from './inline.js'
import { rulesOf, type Located, type Schema } from './schema.js'

/** The schemas that the walk is in. A schema that holds itself stops there. */
type Open = readonly Schema[]

const list = (value: unknown): readonly Schema[] => (is.array(value) ? (value as Schema[]) : [])

/** The options of a `oneOf` or an `anyOf`. */
const optionsOf = (schema: Schema) => list(schema['oneOf'] ?? schema['anyOf'])

/** The target of the `$ref` of a schema, or none. */
function targetOf(reader: SchemaReader, { schema, source }: Located): Located[] {
  const ref = schema['$ref']
  return is.string(ref) ? [reader.resolve(ref, source)] : []
}

/** What the `type`, the `enum` and the `const` of a schema say of `null`. */
function ownVerdicts(schema: Schema): boolean[] {
  const type = schema['type']
  const values = schema['enum']
  return [
    ...(is.undefined(type) ? [] : [[type].flat().includes('null')]),
    ...(is.array(values) ? [values.includes(null)] : []),
    ...('const' in schema ? [schema['const'] === null] : []),
  ]
}

/** `true` or `false` when a schema accepts or refuses `null`, or `undefined` when it does not say. */
function nullVerdict(reader: SchemaReader, at: Located, open: Open): boolean | undefined {
  const schema = reader.view(at.schema)
  if (schema['nullable'] === true) return true
  if (open.includes(at.schema)) return undefined
  const verdictOf = (part: Located) => nullVerdict(reader, part, [...open, at.schema])
  const here = (part: Schema): Located => ({ schema: part, source: at.source })
  const options = optionsOf(schema)
  const verdicts = [
    ...ownVerdicts(schema),
    ...targetOf(reader, { schema, source: at.source }).map(verdictOf),
    ...list(schema['allOf']).map(part => verdictOf(here(part))),
    ...(options.length > 0 ? [options.some(option => verdictOf(here(option)) === true)] : []),
  ].filter(verdict => !is.undefined(verdict))
  return verdicts.length > 0 ? verdicts.every(Boolean) : undefined
}

/** The schemas that all apply to a value, less the `null` option of an `anyOf`. */
function appliedTo(reader: SchemaReader, at: Located, open: Open = []): Located[] {
  if (open.includes(at.schema)) return []
  const schema = reader.view(at.schema)
  const real = optionsOf(schema).filter(option => option['type'] !== 'null')
  const parts = [...list(schema['allOf']), ...(real.length === 1 ? real : [])]
  const next = [
    ...targetOf(reader, { schema, source: at.source }),
    ...parts.map(part => ({ schema: part, source: at.source })),
  ]
  const inner = next.flatMap(part => appliedTo(reader, part, [...open, at.schema]))
  return [{ schema, source: at.source }, ...inner]
}

/** The test of each JSON Schema type. */
const TYPES = new Map<unknown, (value: unknown) => boolean>([
  ['string', is.string],
  ['number', is.number],
  ['integer', is.integer],
  ['boolean', is.boolean],
  ['null', is.null],
  ['array', is.array],
  ['object', is.plainObject],
])

/** `true` when the `type`, the `enum` and the `const` of a schema accept a value. */
function accepts(schema: Schema, value: unknown): boolean {
  const type = schema['type']
  const values = schema['enum']
  if ('const' in schema && !isSame(schema['const'], value)) return false
  if (is.array(values) && !values.some(other => isSame(other, value))) return false
  return is.undefined(type) || [type].flat().some(name => TYPES.get(name)?.(value) ?? false)
}

/** `true` when a number is a multiple of another one. `0.3` is a multiple of `0.1`. */
function isMultiple(value: number, of: number): boolean {
  const count = value / of
  return Math.abs(count - Math.round(count)) < 1e-9
}

/** The test of each rule that can refuse one value of a list. */
const LIMITS: Readonly<{ [K in keyof Rules]?: (value: number, limit: number) => boolean }> = {
  minimum: (value, limit) => value >= limit,
  maximum: (value, limit) => value <= limit,
  exclusiveMinimum: (value, limit) => value > limit,
  exclusiveMaximum: (value, limit) => value < limit,
  multipleOf: isMultiple,
}

/** `true` when a text matches a pattern, or when JavaScript cannot read the pattern. */
function matches(value: string, pattern: string): boolean {
  try {
    return new RegExp(pattern, 'u').test(value)
  } catch {
    return true
  }
}

/** `true` when the rules of a schema accept a number or a text. */
function isInLimits(rules: Rules, value: unknown): boolean {
  if (is.string(value)) {
    const { minLength = 0, maxLength = Infinity, pattern = '' } = rules
    const { length } = [...value]
    return length >= minLength && length <= maxLength && matches(value, pattern)
  }
  if (!is.number(value)) return true
  return Object.entries(LIMITS).every(([rule, test]) => {
    const limit = rules[rule as keyof Rules]
    return !is.number(limit) || test(value, limit)
  })
}

const isSame = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)

/** The name of each value in the `x-enum-varnames` of a schema. */
function namesOf(schema: Schema): ReadonlyMap<unknown, string> {
  const names = list(schema['x-enum-varnames']) as readonly unknown[]
  const pairs = list(schema['enum']).map((value, i) => [value as unknown, names[i]] as const)
  return new Map(pairs.filter((pair): pair is [unknown, string] => is.string(pair[1])))
}

/** The allowed values of a value with these schemas, or `undefined` when there is no list. */
function allowedBy(schemas: readonly Located[]): Allowed | undefined {
  const all = schemas.map(({ schema }) => schema)
  const constant = all.find(schema => 'const' in schema)
  const first = constant ?? all.find(schema => is.array(schema['enum']))
  if (!first) return undefined
  const values: readonly unknown[] = constant ? [constant['const']] : list(first['enum'])
  const accepted = values.filter(value =>
    all.every(schema => accepts(schema, value) && isInLimits(rulesOf(schema), value)),
  )
  return {
    values: [...new Set(accepted)],
    names: namesOf(first),
    constant: !is.undefined(constant),
  }
}

/** The items of a list, or none. */
function itemsOf(schemas: readonly Located[]): Located[] {
  return schemas
    .filter(({ schema }) => is.plainObject(schema['items']))
    .map(({ schema, source }) => ({ schema: schema['items'] as Schema, source }))
}

/** The limits of the length of a list with these schemas: the strictest ones. */
function limitsOf(schemas: readonly Located[]): FormFacts['limits'] {
  const rules = schemas.map(({ schema }) => rulesOf(schema))
  const least = rules.map(({ minItems }) => minItems).filter(is.number)
  const most = rules.map(({ maxItems }) => maxItems).filter(is.number)
  return {
    ...(least.length > 0 ? { minItems: Math.max(...least) } : {}),
    ...(most.length > 0 ? { maxItems: Math.min(...most) } : {}),
  }
}

/** What a form needs to know of the property with a schema. */
export function formFacts(reader: SchemaReader, property: Located): FormFacts {
  const schemas = appliedTo(reader, property)
  const allowed = allowedBy(schemas)
  const items = itemsOf(schemas).flatMap(item => appliedTo(reader, item))
  const allowedItems = allowedBy(items)
  return {
    nullable: nullVerdict(reader, property, []) ?? false,
    ...(allowed ? { allowed } : {}),
    ...(allowedItems ? { allowedItems } : {}),
    limits: limitsOf(schemas),
  }
}
