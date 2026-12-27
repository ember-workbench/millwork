// The rules of a value that more than one schema describes: a `$ref` and its target, the parts of
// an `allOf`, or the option of an `anyOf` next to `null`. Each part counts, so the strictest rule
// of all the parts is the rule of the value.
import is from '@sindresorhus/is'

import { CHECKED_FORMATS } from '../codecs.js'
import type { MergedRules, Rules } from '../ir.js'
import { isUnreadable } from '../patterns.js'
import { RULE_KEYS } from './keywords.js'
import { rulesOf, type Schema } from './schema.js'

type JsonType = NonNullable<MergedRules['json']>
type NumberRule = Exclude<keyof Rules, 'pattern'>

/** The formats that say how to read or write a value, and refuse no value. */
const HINTS: ReadonlySet<unknown> = new Set([
  'binary',
  'byte',
  'double',
  'float',
  'int32',
  'int64',
  'password',
])
/** The other rules that a form does not check. */
const UNCHECKED = ['not', 'if', 'uniqueItems', 'contains', 'prefixItems'] as const

const LEAVES: ReadonlySet<unknown> = new Set(['string', 'number', 'integer', 'boolean'])

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)]

// ---- the type ------------------------------------------------------------------------

/** The types that two lists of types both accept. An integer is a number. */
function commonTypes(a: readonly unknown[], b: readonly unknown[]): unknown[] {
  const accepts = (types: readonly unknown[], type: unknown) =>
    types.includes(type) || (type === 'integer' && types.includes('number'))
  return unique([...a, ...b]).filter(type => accepts(a, type) && accepts(b, type))
}

/** The types that each schema accepts, less `null`. `undefined` when no schema has a `type`. */
export function typesOf(schemas: readonly Schema[]): readonly unknown[] | undefined {
  const lists = schemas
    .filter(schema => !is.undefined(schema['type']))
    .map(schema => [schema['type']].flat().filter(type => type !== 'null') as readonly unknown[])
  return lists.length > 0 ? lists.reduce(commonTypes) : undefined
}

// ---- the rules -----------------------------------------------------------------------

/** The number of digits after the point. */
export function decimalsOf(value: number): number {
  const [digits = '', power = '0'] = String(value).split('e')
  return Math.max(0, (digits.split('.')[1]?.length ?? 0) - Number(power))
}

const divisorOf = (a: number, b: number): number => (b === 0 ? a : divisorOf(b, a % b))

/** The smallest multiple of two steps: `0.4` and `0.6` give `1.2`. `undefined` when it is too big. */
function commonStep(a: number, b: number): number | undefined {
  const scale = 10 ** Math.max(decimalsOf(a), decimalsOf(b))
  const [first, second] = [Math.round(a * scale), Math.round(b * scale)]
  const step = (first / divisorOf(first, second)) * second
  return Number.isSafeInteger(step) ? step / scale : undefined
}

/** The strictest of the limits that the parts have for one rule. */
const strictest = (rule: NumberRule, limits: readonly number[]): number =>
  /^max|Max/.test(rule) ? Math.min(...limits) : Math.max(...limits)

/** The step of a number, and the steps that have no common multiple with it. */
function stepsOf(steps: readonly number[]): number[] {
  return steps.reduce<number[]>((found, step) => {
    const common = found.length > 0 ? commonStep(found[0]!, step) : step
    return is.undefined(common) ? [...found, step] : [common, ...found.slice(1)]
  }, [])
}

/** The values of one rule that all count: one value, or more when no single value says the same. */
function valuesOf(rule: keyof Rules, values: readonly unknown[]): readonly unknown[] {
  if (rule === 'pattern') return values.filter(value => is.string(value) && !isUnreadable(value))
  const limits = values.filter(is.number)
  if (rule === 'multipleOf') return stepsOf(limits.filter(step => step > 0))
  return limits.length > 0 ? [strictest(rule, limits)] : []
}

/**
 * More rules for a value that has its own schema. They are one option of an `anyOf`:
 * `<SchemaFields>` takes a schema with an `allOf` for an object, and shows no control for it.
 */
export function alsoOf(parts: readonly object[]): Schema {
  if (parts.length === 0) return {}
  return { anyOf: [parts.length === 1 ? parts[0] : { allOf: parts }] }
}

/** The rules of all the schemas: the first value of each rule, and the other ones. */
function mergeRules(schemas: readonly Schema[]): Pick<MergedRules, 'rules' | 'more'> {
  const parts = schemas.map(rulesOf)
  const merged = RULE_KEYS.map(rule => {
    const values = unique(parts.map(part => part[rule]).filter(value => !is.undefined(value)))
    return [rule, valuesOf(rule, values)] as const
  }).filter(([, values]) => values.length > 0)
  return {
    rules: Object.fromEntries(merged.map(([rule, [first]]) => [rule, first])),
    more: merged.flatMap(([rule, [, ...others]]) => others.map(value => ({ [rule]: value }))),
  }
}

// ---- rules that no value can pass ----------------------------------------------------

/** The smallest and the largest number of the rules, and if the number itself is not in them. */
function rangeOf({ minimum, maximum, exclusiveMinimum, exclusiveMaximum }: Rules) {
  const low = Math.max(minimum ?? -Infinity, exclusiveMinimum ?? -Infinity)
  const high = Math.min(maximum ?? Infinity, exclusiveMaximum ?? Infinity)
  return { low, high, isAbove: exclusiveMinimum === low, isBelow: exclusiveMaximum === high }
}

/** `true` when a step has a number between two limits. */
function hasStep(step: number, { low, high, isAbove, isBelow }: ReturnType<typeof rangeOf>) {
  // `0.3 / 0.1` is `2.9999999999999996`.
  const rest = 1e-9
  const first = Math.ceil(low / step + (isAbove ? rest : -rest))
  const last = Math.floor(high / step - (isBelow ? rest : -rest))
  return first <= last
}

/** `true` when a number can pass the rules. */
function hasNumber(rules: Rules, isInteger: boolean): boolean {
  const range = rangeOf(rules)
  const { low, high } = range
  if (low > high || (low === high && (range.isAbove || range.isBelow))) return false
  const steps = [rules.multipleOf, isInteger ? 1 : undefined].filter(is.number)
  const [step] = stepsOf(steps)
  return is.undefined(step) || !is.number(high - low) || hasStep(step, range)
}

/** `true` when a value of one of the types can pass the rules. */
function hasValue(types: readonly unknown[] | undefined, rules: Rules): boolean {
  if (is.undefined(types)) return true
  const { minLength = 0, maxLength = Infinity, minItems = 0, maxItems = Infinity } = rules
  return types.some(type => {
    if (type === 'string') return minLength <= maxLength
    if (type === 'array') return minItems <= maxItems
    return (type !== 'number' && type !== 'integer') || hasNumber(rules, type === 'integer')
  })
}

// ---- rules that a form does not check ------------------------------------------------

/** The `format` of a schema as the validator has it: the codec of `url` reads a `uri`. */
const formatOf = ({ format }: Schema) => (format === 'url' ? 'uri' : format)

/** The choices of a schema that the walk does not follow. */
export function choicesIn({ oneOf, anyOf }: Schema): string[] {
  const isChoice = (options: unknown) =>
    is.array(options) && options.filter(option => (option as Schema)['type'] !== 'null').length > 1
  return [
    ...(isChoice(oneOf) ? ['oneOf'] : []),
    ...(isChoice(anyOf) || (is.array(oneOf) && is.array(anyOf)) ? ['anyOf'] : []),
  ]
}

function uncheckedIn(schema: Schema): string[] {
  const format = formatOf(schema)
  const { pattern } = schema
  return [
    ...(is.string(format) && !CHECKED_FORMATS.has(format) && !HINTS.has(format)
      ? [`format: ${format}`]
      : []),
    ...(isUnreadable(pattern) ? ['pattern'] : []),
    ...UNCHECKED.filter(rule => !is.undefined(schema[rule]) && schema[rule] !== false),
    ...choicesIn(schema),
  ]
}

/** The rules of a value that all the schemas describe. */
export function mergedRules(schemas: readonly Schema[]): MergedRules {
  const types = typesOf(schemas)
  const { rules, more } = mergeRules(schemas)
  const isLeaf = types?.length === 1 && LEAVES.has(types[0])
  const isObject = schemas.some(schema => is.plainObject(schema['properties']))
  return {
    ...(isLeaf && !isObject ? { json: types[0] as JsonType } : {}),
    rules,
    more,
    formats: unique(
      schemas.map(formatOf).filter(format => CHECKED_FORMATS.has(format)),
    ) as string[],
    unchecked: unique(schemas.flatMap(uncheckedIn)),
    isPossible: hasValue(types, rules),
  }
}
