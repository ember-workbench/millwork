// The helper of a forms module with a value that a person can clear, and with no group that can be
// empty: `form-groups.ts` has the helpers of a group, and they do this work too.
//
// A cleared control has `''`, `null` or `[]`. When the contract refuses that value, the helper
// tries `null`, and then no value.
import is from '@sindresorhus/is'

import { FULL_FORMATS } from '../codecs.js'
import { readPattern } from '../patterns.js'

type Json = Record<string, unknown>

/** The most options that render as radio buttons, as in `<SchemaForm>`. */
export const RADIO_LIMIT = 4

/** `true` when a pattern does not match an empty text. */
const isRefusedBy = (pattern: unknown): boolean =>
  is.string(pattern) && readPattern(pattern)?.test('') === false

/** `true` when one schema refuses the value of a cleared control, and that value is not `null`. */
function refusesBlank({ type, minLength, format, pattern, minItems }: Json): boolean {
  const types = [type].flat()
  if (types.includes('array')) return Number(minItems ?? 0) > 0
  if (!types.includes('string') && !is.undefined(type)) return false
  return Number(minLength ?? 0) > 0 || FULL_FORMATS.has(format) || isRefusedBy(pattern)
}

/** `true` when one schema gives a number or a `select`, and does not accept `null`. */
function refusesNull({ type, enum: values }: Json): boolean {
  if (is.array(values)) return values.length > RADIO_LIMIT && !values.includes(null)
  const types = [type].flat()
  return ['number', 'integer'].some(name => types.includes(name)) && !types.includes('null')
}

/** `true` when a schema, or a part of it for the same value, refuses the value of a cleared control. */
export function refusesCleared(schema: Json): boolean {
  const { const: constant } = schema
  // `<SchemaFields>` shows an input for a constant, and a checkbox for a boolean one.
  if ('const' in schema) return !is.boolean(constant) && constant !== null && constant !== ''
  if (is.array(schema['enum'])) return refusesNull(schema)
  const parts = [schema['allOf'], schema['anyOf'], schema['oneOf']].flat().filter(is.plainObject)
  return refusesNull(schema) || refusesBlank(schema) || (parts as Json[]).some(refusesCleared)
}

/** `true` when a schema of the contract accepts `null`. */
const acceptsNull = (schema: Json): boolean =>
  [schema['type']].flat().includes('null') ||
  [schema['anyOf'], schema['oneOf']]
    .flat()
    .some(option => is.plainObject(option) && (option as Json)['type'] === 'null')

/** `true` for a property of a part with logic that can need `null`, or no value, when it is empty. */
export const isRawCleared = (schema: Json, isRequired: boolean): boolean =>
  refusesCleared(schema) && (!isRequired || acceptsNull(schema))

/** The names of the helper in the module. */
export const CLEAR_HELPERS = [
  'isBlank',
  'copyOf',
  'missingIn',
  'placesOf',
  'jsonOf',
  'clearedSchema',
] as const

/** The source of the helper. */
export const CLEAR_SOURCE = `/** A JSON object, or a list with the index as the name. */
type Json = Record<string, unknown>

/** \`true\` for the value of a control that a person cleared. */
const isBlank = (value: unknown): boolean =>
  value === '' || value === null || (Array.isArray(value) && value.length === 0)

/** A copy of an object or a list. The loop also finds the fields of a class with \`@tracked\`. */
function copyOf(value: unknown): Json {
  if (Array.isArray(value)) return [...value] as unknown as Json
  const names: string[] = []
  for (const name in value as Json) names.push(name)
  return Object.fromEntries(names.map(name => [name, (value as Json)[name]]))
}

/**
 * The path of each property with \`undefined\` in a model, as JSON. The validator throws for such a
 * value. An item of a list stays: the list needs its place.
 */
function missingIn(value: unknown, path: string[] = [], seen = new Set<unknown>()): string[] {
  if (typeof value !== 'object' || value === null || seen.has(value)) return []
  seen.add(value)
  return Object.entries(copyOf(value)).flatMap(([name, item]) =>
    item === undefined && !Array.isArray(value)
      ? [JSON.stringify([...path, name])]
      : missingIn(item, [...path, name], seen),
  )
}

/** The path of an issue when it names an empty property, as JSON. An item of a list stays. */
function placesOf(model: unknown, path: readonly unknown[]): string[] {
  const names = path.map(part => String((part as { key?: unknown }).key ?? part))
  const read = (value: unknown, name: string) => (value as Json | null | undefined)?.[name]
  const parent = names.slice(0, -1).reduce(read, model)
  const isEmpty = names.length > 0 && !Array.isArray(parent) && isBlank(read(parent, names.at(-1)!))
  return isEmpty ? [JSON.stringify(names)] : []
}

/**
 * The JSON of a model. A place that the schema refused one time has \`null\`, and a place that it
 * refused two times has nothing. After that, the empty value comes back, for its message.
 */
function jsonOf(model: unknown, refused: ReadonlyMap<string, number>): unknown {
  const root: Json = { model }
  const copies = new Set<unknown>()
  for (const [place, count] of refused) {
    if (count > 2) continue
    const names = ['model', ...(JSON.parse(place) as string[])]
    const last = names.pop()!
    const parent = names.reduce((value, name) => {
      if (!copies.has(value[name])) copies.add((value[name] = copyOf(value[name])))
      return value[name] as Json
    }, root)
    if (count === 1) parent[last] = null
    else delete parent[last]
  }
  return root['model']
}

/**
 * \`jsonSchema()\` for a form with a value that a person can clear. When the schema refuses the
 * empty value, the JSON has \`null\`, or it does not have the value. \`saver\` gives that JSON to
 * \`@onSubmit\`. When nothing changes, that is the object of the model.
 */
function clearedSchema<M extends object>(schema: Json, options: { context: object }) {
  const rules = jsonSchema<M>(schema, options)['~standard']
  const settle = async (model: unknown) => {
    const refused = new Map<string, number>()
    for (;;) {
      const json = jsonOf(model, refused) as M
      let result
      try {
        result = await rules.validate(json)
      } catch (error) {
        const missing = missingIn(json)
        if (missing.length === 0) throw error
        missing.forEach(place => refused.set(place, 2))
        continue
      }
      const found = (result.issues ?? []).flatMap(({ path }) => placesOf(model, path ?? []))
      const places = [...new Set(found)].filter(place => (refused.get(place) ?? 0) < 3)
      if (places.length === 0) return { json, result }
      places.forEach(place => refused.set(place, (refused.get(place) ?? 0) + 1))
    }
  }
  return {
    '~standard': { ...rules, validate: async (model: unknown) => (await settle(model)).result },
    saver: (save: FormArgs<M>['onSubmit']): FormArgs<M>['onSubmit'] =>
      save && (async (model, context) => save((await settle(model)).json, context)),
  }
}`
