// The helpers of a forms module with a group that can be empty.
//
// A nested form of Formwright edits an object, but the contract can leave the object out, or give
// `null`. The helpers give the nested form its object, and take an empty one out of the JSON.
import is from '@sindresorhus/is'

type Json = Record<string, unknown>

/** The keywords with parts of a schema for the same value, and `items`. */
const PARTS = ['allOf', 'anyOf', 'oneOf', 'then', 'else', 'items']

const plain = (value: unknown): Json => (is.plainObject(value) ? (value as Json) : {})

/** `true` for a schema of the contract with properties, also in a part of it. */
export function isRawObject(schema: unknown): boolean {
  if (!is.plainObject(schema)) return false
  const { properties, allOf, anyOf, oneOf } = schema as Json
  return is.plainObject(properties) || [allOf, anyOf, oneOf].flat().some(isRawObject)
}

/** `true` for an object with a `null` branch: `<SchemaFields>` shows it as one text input. */
export function hasNullBranch(schema: Json): boolean {
  const branches = [schema['oneOf'], schema['anyOf']].flat()
  return isRawObject(schema) && branches.some(branch => plain(branch)['type'] === 'null')
}

/**
 * `true` for a schema of the contract with an object that it can leave out. `<SchemaFields>`
 * renders such a schema. `known` has the names of the properties that the form has already.
 */
export function hasRawGroup(schema: unknown, known: ReadonlySet<string> = new Set()): boolean {
  if (is.array(schema)) return schema.some(part => hasRawGroup(part, known))
  const parts = plain(schema)
  const required = is.array(parts['required']) ? parts['required'] : []
  const properties = Object.entries(plain(parts['properties'])).filter(([name]) => !known.has(name))
  return (
    properties.some(([name, child]) => isRawObject(child) && !required.includes(name)) ||
    properties.some(([, child]) => hasRawGroup(child)) ||
    PARTS.some(keyword => keyword in parts && hasRawGroup(parts[keyword], known)) ||
    Object.values(plain(parts['dependentSchemas'])).some(part => hasRawGroup(part, known))
  )
}

/** The type that `LIST_OF` uses. */
export const LIST_IN = `/** The \`List\` of a form over a model. */
type ListIn<M extends object> = FormSignature<M>['Blocks']['default'][0]['List']`

/** The source of the helper of a list that can be `null`. The name gives only the type. */
export const LIST_OF = `<M extends object, K extends string & keyof M>(
  form: { List: ListIn<M>; state: { model: M } },
  _name: K,
) => form.List as ListIn<{ [P in K]: NonNullable<M[P]> }>`

/** The names of the helpers in the module. */
export const GROUP_HELPERS = [
  'newGroups',
  'LEFT_OUT',
  'isJson',
  'isGroup',
  'isSame',
  'rememberGroup',
  'groupOf',
  'partsOf',
  'schemasOf',
  'isConstant',
  'isUnseen',
  'isStart',
  'weightOf',
  'weightIn',
  'insteadOfGroup',
  'insteadOf',
  'jsonOf',
  'placeOf',
  'groupedSchema',
] as const

/** The source of the helpers. */
export const GROUP_SOURCE = `/** A JSON object. */
type Json = Record<string, unknown>

/** Each group that a form made: its start values, and the value that it is in place of. */
const newGroups = new WeakMap<object, { start: Map<string, unknown>; before: unknown }>()

/** In place of a value that the JSON does not have. */
const LEFT_OUT = Symbol('left out')

const isJson = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** \`true\` for the object of a nested form. An object of a different kind is one value. */
const isGroup = (value: unknown, schemas: readonly Json[]): value is Json =>
  isJson(value) && schemas.some(({ properties }) => isJson(properties))

const isSame = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** Remembers a new group and each group in it. */
function rememberGroup(group: unknown, before?: unknown): void {
  if (!isJson(group)) return
  newGroups.set(group, { start: new Map(Object.entries(group)), before })
  Object.values(group).forEach(inner => rememberGroup(inner))
}

/** The object of a nested form. When the model has none, or \`null\`, it gets a new one. */
function groupOf<M extends object, K extends keyof M>(
  model: M,
  name: K,
  make: () => NonNullable<M[K]>,
): NonNullable<M[K]> {
  const value = get(model, name)
  if (value !== null && value !== undefined) return value
  const group = make()
  rememberGroup(group, value)
  // A plain write: \`set\` in a render is an error.
  model[name] = group
  return group
}

/** A schema and each part of it that is for the same value. */
function partsOf(schema: unknown): Json[] {
  if (!isJson(schema)) return []
  const { allOf, anyOf, oneOf, then, else: other, dependentSchemas } = schema
  const dependents = isJson(dependentSchemas) ? Object.values(dependentSchemas) : []
  const parts: unknown[] = [allOf, anyOf, oneOf, then, other, dependents]
  return [schema, ...parts.flat().flatMap(partsOf)]
}

/** The schemas of a property. */
const schemasOf = (schemas: readonly Json[], name: string): Json[] =>
  schemas.flatMap(({ properties }) =>
    isJson(properties) && Object.hasOwn(properties, name) ? partsOf(properties[name]) : [],
  )

/**
 * \`true\` for the value of a constant, which has no field. \`true\` is a checkbox that is on, and the
 * constant of a branch is a choice.
 */
const isConstant = (schemas: readonly Json[], value: unknown): boolean =>
  value !== true &&
  schemas.length > 0 &&
  schemas.every(schema => 'const' in schema && isSame(schema['const'], value))

/** \`true\` for data that has no field, or that the form shows as a checkbox that is off. */
const isUnseen = (schemas: readonly Json[], value: unknown): boolean =>
  value === false || schemas.length === 0 || isConstant(schemas, value)

/** \`true\` for the start value of a new group, also when a person turned a checkbox on and off. */
const isStart = (start: unknown, value: unknown): boolean =>
  isSame(value, start) || (value === false && !start)

/** How much a value says: 0 for nothing, 1 for data that a person does not see, and 2 for more. */
function weightOf(value: unknown, schemas: readonly Json[]): number {
  if (value === undefined || value === null || value === '') return 0
  if (Array.isArray(value)) return value.length > 0 ? 2 : 0
  if (!isGroup(value, schemas)) return 2
  const weights = Object.keys(value).map(name => weightIn(value, name, schemasOf(schemas, name)))
  return Math.max(0, ...weights)
}

/** How much a property of a group says. */
function weightIn(group: Json, name: string, schemas: readonly Json[]): number {
  const value = group[name]
  const weight = weightOf(value, schemas)
  if (weight < 2 || isGroup(value, schemas)) return weight
  const made = newGroups.get(group)
  if (made) return isStart(made.start.get(name), value) ? 0 : 2
  return isUnseen(schemas, value) ? 1 : 2
}

/** What the JSON can have in place of an empty group: first what the model had before the form. */
function insteadOfGroup(group: Json): unknown[] {
  const made = newGroups.get(group)
  const isThere = made ? made.before === null : Object.keys(group).length > 0
  return isThere ? [null, LEFT_OUT] : [LEFT_OUT, null]
}

/** What the JSON can have in place of an empty value, in the order to try. */
function insteadOf(value: unknown, schemas: readonly Json[]): unknown[] {
  const weight = value === false ? 1 : weightOf(value, schemas)
  if (weight === 2) return []
  if (Array.isArray(value)) return [value, LEFT_OUT, null]
  if (weight === 0 && isJson(value)) return insteadOfGroup(value)
  return [value, null, LEFT_OUT]
}

/** The path of an empty value that the JSON can have something else in place of. */
interface Place {
  path: string[]
  isGroup: boolean
}

/**
 * The JSON of a model: a copy with something else in place of each empty value. \`refused\` has the
 * number of tries that the schema refused, for each path. \`open\` gets the places with more tries.
 */
function jsonOf(model: unknown, schema: Json, refused: Map<string, number>, open: Place[]) {
  const copy = (value: unknown, schemas: readonly Json[], path: string[]): unknown => {
    if (Array.isArray(value)) {
      const items = schemas.flatMap(part => partsOf(part['items']))
      return value.map((item, index) => copy(item, items, [...path, String(index)]))
    }
    if (!isJson(value) || schemas.length === 0) return value
    const entries = Object.keys(value).map(name => {
      const place = [...path, name]
      return [name, instead(value[name], schemasOf(schemas, name), place)] as const
    })
    return Object.fromEntries(entries.filter(([, item]) => item !== LEFT_OUT && item !== undefined))
  }
  const instead = (value: unknown, schemas: readonly Json[], path: string[]): unknown => {
    const tries = insteadOf(value, schemas)
    const next = refused.get(JSON.stringify(path)) ?? 0
    if (next < tries.length) open.push({ path, isGroup: isJson(value) })
    const found = next < tries.length ? tries[next] : value
    return found === value ? copy(value, schemas, path) : found
  }
  return copy(model, partsOf(schema), [])
}

/** The smallest open place that has the value of an issue in it. */
function placeOf(path: readonly unknown[], open: readonly Place[]): Place | undefined {
  const names = path.map(part => String(isJson(part) ? part['key'] : part))
  return open
    .filter(place => place.path.every((name, index) => name === names[index]))
    .sort((a, b) => b.path.length - a.path.length)[0]
}

/**
 * \`jsonSchema()\` for a form with a group that can be empty. It validates the JSON of the form,
 * and \`saver\` gives that JSON to \`@onSubmit\`: an empty group is not in it, or it is \`null\`. The
 * schema decides: when it refuses one, the other comes next, and then the group as it is.
 */
function groupedSchema<M extends object>(schema: Json, options: { context: object }) {
  const rules = jsonSchema<M>(schema, options)['~standard']
  const settle = async (model: unknown) => {
    const refused = new Map<string, number>()
    for (;;) {
      const open: Place[] = []
      const json = jsonOf(model, schema, refused, open)
      const result = await rules.validate(json)
      const places = (result.issues ?? []).map(({ path }) => placeOf(path ?? [], open))
      // A cleared value first: a rule can require a group because of that value.
      const place = places.find(place => place && !place.isGroup) ?? places.find(Boolean)
      if (!place) return { json: json as M, result }
      const path = JSON.stringify(place.path)
      refused.set(path, (refused.get(path) ?? 0) + 1)
    }
  }
  return {
    '~standard': { ...rules, validate: async (model: unknown) => (await settle(model)).result },
    saver: (save: FormArgs<M>['onSubmit']): FormArgs<M>['onSubmit'] =>
      save && (async (model, context) => save((await settle(model)).json, context)),
  }
}`
