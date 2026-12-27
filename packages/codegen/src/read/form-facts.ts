// What only a form needs to know of a property: if the contract accepts `null`, the allowed values
// and the rules. The facts can be behind a `$ref`, in an `allOf` or in the option of an `anyOf`.
import is from '@sindresorhus/is'

import { FULL_FORMATS } from '../codecs.js'
import type { Allowed, FormFacts, Rules } from '../ir.js'
import { isUnreadable, readPattern } from '../patterns.js'
import { alsoOf, choicesIn, mergedRules, typesOf } from './form-rules.js'
import { inlineSchema, placeOf, type SchemaReader } from './inline.js'
import { LIST_KEYWORDS, VALUE_KEYWORDS } from './keywords.js'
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

/** `true` for a schema with properties: with no `type`, it still means an object, and not `null`. */
const isObject = (reader: SchemaReader, at: Located) =>
  appliedTo(reader, at).some(({ schema }) => is.plainObject(schema['properties']))

/** What the options of a schema say of `null`. A `oneOf` needs one option, and not two. */
function optionVerdict(reader: SchemaReader, at: Located, open: Open): boolean | undefined {
  const options = optionsOf(at.schema).map(schema => ({ schema, source: at.source }))
  if (options.length === 0) return undefined
  const verdicts = options.map(
    option => nullVerdict(reader, option, open) ?? (isObject(reader, option) ? false : undefined),
  )
  const accepted = verdicts.filter(verdict => verdict !== false)
  if (accepted.length === 0 || ('oneOf' in at.schema && accepted.length > 1)) return false
  return accepted.includes(true) || undefined
}

/** `true` or `false` when a schema accepts or refuses `null`, or `undefined` when it does not say. */
function nullVerdict(reader: SchemaReader, at: Located, open: Open): boolean | undefined {
  const schema = reader.ruled(at.schema)
  if (schema['nullable'] === true) return true
  if (open.includes(at.schema)) return undefined
  const verdictOf = (part: Located) => nullVerdict(reader, part, [...open, at.schema])
  const here = (part: Schema): Located => ({ schema: part, source: at.source })
  const verdicts = [
    ...ownVerdicts(schema),
    ...targetOf(reader, here(schema)).map(verdictOf),
    ...list(schema['allOf']).map(part => verdictOf(here(part))),
    optionVerdict(reader, here(schema), [...open, at.schema]),
  ].filter(verdict => !is.undefined(verdict))
  return verdicts.length > 0 ? verdicts.every(Boolean) : undefined
}

/** The schemas that all apply to a value, less the `null` option of an `anyOf`. */
function appliedTo(reader: SchemaReader, at: Located, open: Open = []): Located[] {
  if (open.includes(at.schema)) return []
  const schema = reader.ruled(at.schema)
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
const matches = (value: string, pattern: string): boolean =>
  readPattern(pattern)?.test(value) ?? true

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
  // A person who picks an empty text must not get "no value" for it.
  const isBlankRefused = all.length > 1 && all.some(({ format }) => FULL_FORMATS.has(format))
  const accepted = values.filter(
    value =>
      !(value === '' && isBlankRefused) &&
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

/** The rules of a value with more than one schema, or with a pattern that no form can check. */
function mergedOf(value: readonly Located[], items: readonly Located[]): Pick<FormFacts, 'merged'> {
  const schemas = value.map(({ schema }) => schema)
  const isPlain = schemas.length < 2 && items.length < 2
  if (isPlain && !schemas.some(({ pattern }) => isUnreadable(pattern))) return {}
  const merged = mergedRules(schemas)
  if (items.length === 0) return { merged }
  // The options of a list have the allowed values of its items, and no other rule of an item.
  const { formats, unchecked } = mergedRules(items.map(({ schema }) => schema))
  const lost = [...formats.map(format => `format: ${format}`), ...unchecked]
  return { merged: { ...merged, unchecked: [...new Set([...merged.unchecked, ...lost])] } }
}

/** What a form needs to know of the property with a schema. */
export function formFacts(reader: SchemaReader, property: Located): FormFacts {
  const schemas = appliedTo(reader, property)
  const nullable = nullVerdict(reader, property, []) ?? false
  const found = allowedBy(schemas)
  // Two options of a `oneOf` can both have `null`: then no option can.
  const values = found?.values.filter(value => nullable || value !== null) ?? []
  const items = itemsOf(schemas).flatMap(item => appliedTo(reader, item))
  const allowedItems = allowedBy(items)
  return {
    nullable,
    ...(found ? { allowed: { ...found, values } } : {}),
    ...(allowedItems ? { allowedItems } : {}),
    ...mergedOf(schemas, allowedItems ? items : []),
  }
}

// ---- a value in a part with logic ----------------------------------------------------

/** The keywords that hold more schemas for the same value. */
const PART_KEYWORDS: ReadonlySet<string> = new Set(['allOf', 'anyOf', 'oneOf'])
const LOGIC_KEYWORDS: ReadonlySet<string> = new Set(['not', 'if', 'then', 'else'])
/** The keywords of an object that can have no `type` and no `properties`. */
const OBJECT_KEYWORDS = [
  'additionalProperties',
  'dependencies',
  'dependentRequired',
  'dependentSchemas',
  'maxProperties',
  'minProperties',
  'patternProperties',
  'propertyNames',
  'required',
]

/** `true` when a schema has each keyword of another one, with the same value. */
const hasAll = (schema: Schema, other: Schema) =>
  Object.entries(other).every(([name, item]) => isSame(schema[name], item))

/** The keywords of a schema that a test picks. */
const pick = (schema: Schema, isPicked: (keyword: string) => boolean): Schema =>
  Object.fromEntries(Object.entries(schema).filter(([keyword]) => isPicked(keyword)))

/** The `type` keyword of a value with some types, or none. */
function typeOf(types: readonly unknown[] | undefined, isNullable: boolean): Schema {
  if (is.undefined(types)) return {}
  const all = isNullable ? [...types, 'null'] : types
  return { type: all.length === 1 ? all[0] : all }
}

/** What all the schemas of a value say of its type, its values and its rules. */
function valueOf(located: readonly Located[], isNullable: boolean): [Schema, Schema[]] {
  const schemas = located.map(({ schema }) => schema)
  const { rules, formats, more, isPossible } = mergedRules(schemas)
  const values = allowedBy(located)?.values.filter(value => value !== null)
  // No value can pass: the form has no field for it, and it accepts no value.
  if (!isPossible || values?.length === 0)
    return [{ enum: isNullable ? [null] : [], 'x-formwright': { hidden: true } }, []]
  const [format, ...others] = formats
  // The form takes a pattern that JavaScript cannot read out, with a warning.
  const lost = schemas.flatMap(({ pattern }) => (isUnreadable(pattern) ? [{ pattern }] : []))
  const [pattern, ...patterns] = rules.pattern ? [{}, ...lost] : lost
  const value = {
    ...typeOf(typesOf(schemas), isNullable),
    ...(format ? { format } : {}),
    ...(values ? { enum: isNullable ? [...values, null] : values } : {}),
    ...rules,
    ...pattern,
  }
  return [value, [...more, ...others.map(name => ({ format: name })), ...patterns]]
}

/** An inlined schema, and the parts of it that `appliedTo` finds in the contract. */
function flat(schema: Schema): Schema[] {
  const real = optionsOf(schema).filter(option => option['type'] !== 'null')
  const parts = [...list(schema['allOf']), ...(real.length === 1 ? real : [])]
  return [schema, ...parts.flatMap(flat)]
}

/** A value in a part with logic. `open` has the `$ref` places that the walk is in. */
interface PlainValue {
  readonly reader: SchemaReader
  readonly located: readonly Located[]
  readonly inlined: Schema
  readonly open: readonly string[]
}

/** The keywords that a test picks from each schema of a value, with each `$ref` in place. */
function pickEach(
  { reader, located, inlined, open }: PlainValue,
  isPicked: (keyword: string, schema: Schema) => boolean,
): Schema[] {
  const pickFrom = (schema: Schema) => pick(schema, keyword => isPicked(keyword, schema))
  const own = located
    .map(({ schema, source }) => ({ schema: pickFrom(schema), source }))
    .filter(({ schema }) => !is.emptyObject(schema))
  const found = flat(inlined).map(pickFrom).filter(is.nonEmptyObject)
  // A keyword next to a `$ref` is in place of the keyword of the target.
  if (found.length === own.length) return found
  return own.map(({ schema, source }) => inlineSchema(reader, schema, source, open) ?? {})
}

/** `true` when two schemas say the same, in any order. */
const isEqual = (a: Schema, b: Schema) => hasAll(a, b) && hasAll(b, a)

/**
 * The schema of a property of a part with logic, with one schema for a plain value. `inlined` has
 * its targets in place, but `<SchemaFields>` picks no control from an `anyOf` with `null` or from
 * an `allOf`, and a rule next to a `$ref` is in place of the rule of the target.
 */
export function plainSchema(
  reader: SchemaReader,
  property: Located,
  inlined: Schema,
  open: readonly string[],
): Schema {
  const located = appliedTo(reader, property)
  const places = located.flatMap(at => targetOf(reader, at)).map(({ source }) => placeOf(source))
  // A type that holds itself stops here, so `inlined` does not have this value.
  const isCut = places.some(place => open.includes(place))
  if (located.length < 2 || isCut || located.some(({ schema }) => isGroup(schema))) return inlined
  const verdict = nullVerdict(reader, property, [])
  const plain = oneSchema({ reader, located, inlined, open: [...open, ...places] }, verdict)
  return isEqual(plain, inlined) ? inlined : plain
}

/** `true` for the schema of an object. */
const isGroup = (schema: Schema): boolean =>
  is.plainObject(schema['properties']) || [schema['type']].flat().includes('object')

/** The one schema of a plain value. `verdict` says if the value accepts `null`. */
function oneSchema(value: PlainValue, verdict: boolean | undefined): Schema {
  const { located, inlined } = value
  const types = typesOf(located.map(({ schema }) => schema))
  const [own, more] = valueOf(located, verdict === true)
  const isTyped = !!types || 'enum' in own
  // Two options of a `oneOf` can both accept `null`: then the value refuses it.
  if (!isTyped && verdict === false) more.push({ not: { type: 'null' } })
  // With no type and no list of values, the parts can be objects: they stay as they are.
  const isPlain = isTyped || !located.some(({ schema }) => canBeObject(schema))
  const isWritten = (keyword: string) =>
    VALUE_KEYWORDS.has(keyword) || (isPlain && PART_KEYWORDS.has(keyword))
  const kept = pick(inlined, keyword => !isWritten(keyword))
  const { top, parts } = isPlain ? restOf(value, kept) : { top: kept, parts: choiceOf(kept, more) }
  return { ...top, ...own, ...alsoOf([...more, ...parts]) }
}

/** The choice of a schema, when `more` takes its place. */
const choiceOf = (kept: Schema, more: readonly Schema[]): Schema[] =>
  'anyOf' in kept && more.length > 0 ? [{ anyOf: kept['anyOf'] }] : []

/** `true` when a schema with no `type` can be for an object. */
const canBeObject = (schema: Schema): boolean =>
  choicesIn(schema).length > 0 || OBJECT_KEYWORDS.some(keyword => keyword in schema)

/** The keywords that have no strictest value. The control of a list needs the items at the top. */
function restOf(value: PlainValue, kept: Schema): { top: Schema; parts: Schema[] } {
  const lists = pickEach(value, keyword => LIST_KEYWORDS.has(keyword))
  const others = pickEach(
    value,
    (keyword, schema) => LOGIC_KEYWORDS.has(keyword) || choicesIn(schema).includes(keyword),
  )
  const withItems = lists.filter(rules => is.plainObject(rules['items']))
  const hasOptions = (rules: Schema) => is.array((rules['items'] as Schema)['enum'])
  const top = { ...kept, ...(withItems.find(hasOptions) ?? withItems[0]) }
  return { top, parts: [...lists, ...others].filter(rules => !hasAll(top, rules)) }
}
