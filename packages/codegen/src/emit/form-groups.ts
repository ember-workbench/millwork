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

/** A test of a property of the contract, and if the schema around it requires the property. */
export type RawTest = (schema: Json, isRequired: boolean) => boolean

/** `true` for an object that the contract can leave out. */
export const isRawGroup: RawTest = (schema, isRequired) => !isRequired && isRawObject(schema)

/**
 * `true` when a schema of the contract has a property that a test accepts. `<SchemaFields>`
 * renders such a schema. `known` has the names of the properties that the form has already.
 */
export function hasRaw(
  schema: unknown,
  test: RawTest,
  known: ReadonlySet<string> = new Set(),
): boolean {
  if (is.array(schema)) return schema.some(part => hasRaw(part, test, known))
  const parts = plain(schema)
  const required = is.array(parts['required']) ? parts['required'] : []
  const properties = Object.entries(plain(parts['properties'])).filter(([name]) => !known.has(name))
  return (
    properties.some(([name, child]) => test(plain(child), required.includes(name))) ||
    properties.some(([, child]) => hasRaw(child, test)) ||
    PARTS.some(keyword => keyword in parts && hasRaw(parts[keyword], test, known)) ||
    Object.values(plain(parts['dependentSchemas'])).some(part => hasRaw(part, test, known))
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
  'serverJson',
  'startJson',
  'LEFT_OUT',
  'isJson',
  'isGroup',
  'isSame',
  'has',
  'read',
  'partsOf',
  'schemasOf',
  'itemsOf',
  'namesIn',
  'isCopied',
  'remember',
  'rememberStart',
  'groupOf',
  'isConstant',
  'isChosen',
  'mustBeOn',
  'isOffAgain',
  'weightOf',
  'weightOfOff',
  'weightIn',
  'isUntouched',
  'insteadOfGroup',
  'insteadOf',
  'jsonOf',
  'placeOf',
  'groupedSchema',
] as const

/** The source of the helpers. */
export const GROUP_SOURCE = `/** A JSON object. */
type Json = Record<string, unknown>

/** The JSON that the server has for each object of a model: at the start, and after each save. */
const serverJson = new WeakMap<object, Json>()

/** The start values of each group that a form made. */
const startJson = new WeakMap<object, Json>()

/** In place of a value that the JSON does not have. */
const LEFT_OUT = Symbol('left out')

const isJson = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** \`true\` for the object of a nested form. An object of a different kind is one value. */
const isGroup = (value: unknown, schemas: readonly Json[]): value is Json =>
  isJson(value) && schemas.some(({ properties }) => isJson(properties))

const isSame = (a: unknown, b: unknown): boolean =>
  a === b || JSON.stringify(a) === JSON.stringify(b)

/** \`true\` when an object has a property. A name of \`Object.prototype\` must be its own. */
const has = (value: object, name: PropertyKey): boolean =>
  Object.hasOwn(value, name) || (name in value && !(name in Object.prototype))

const read = (value: Json | undefined, name: string): unknown =>
  value && has(value, name) ? value[name] : undefined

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

const itemsOf = (schemas: readonly Json[]): Json[] =>
  schemas.flatMap(schema => partsOf(schema['items']))

/** The names in an object: its own, and each accessor that a schema names (\`@tracked\`). */
function namesIn(value: Json, schemas: readonly Json[]): string[] {
  const known = schemas.flatMap(({ properties }) => Object.keys(isJson(properties) ? properties : {}))
  return [...new Set([...Object.keys(value), ...known.filter(name => has(value, name))])]
}

/** \`true\` for an object to copy. A file, or a record with no field, stays the same object. */
const isCopied = (value: unknown, schemas: readonly Json[]): value is Json =>
  isJson(value) && (schemas.length > 0 || Object.getPrototypeOf(value) === Object.prototype)

/** A copy of the JSON of a value from the server. It remembers the copy of each object. */
function remember(value: unknown, schemas: readonly Json[]): unknown {
  if (Array.isArray(value)) return value.map(item => remember(item, itemsOf(schemas)))
  if (!isCopied(value, schemas)) return value
  const entries = namesIn(value, schemas).map(
    name => [name, remember(value[name], schemasOf(schemas, name))] as const,
  )
  const json = Object.fromEntries(entries)
  serverJson.set(value, json)
  return json
}

/** Remembers a new group and each group in it: the server does not have them. */
function rememberStart(group: unknown): void {
  if (!isJson(group)) return
  serverJson.delete(group)
  startJson.set(group, { ...group })
  Object.values(group).forEach(rememberStart)
}

/** The object of a nested form. When the model has none, or \`null\`, it gets a new one. */
function groupOf<M extends object, K extends keyof M>(
  model: M,
  name: K,
  make: () => NonNullable<M[K]>,
): NonNullable<M[K]> {
  const found = get(model, name)
  if (found !== null && found !== undefined && has(model, name)) {
    // The app gave this one after the form opened.
    if (!serverJson.has(found) && !startJson.has(found)) remember(found, [])
    return found
  }
  const group = make()
  rememberStart(group)
  // A plain write: \`set\` in a render is an error.
  model[name] = group
  return group
}

/** \`true\` for the value of a constant with no field. \`true\` is a checkbox that is on. */
const isConstant = (schemas: readonly Json[], value: unknown): boolean =>
  value !== true &&
  schemas.length > 0 &&
  schemas.every(schema => 'const' in schema && isSame(schema['const'], value))

/** \`true\` for \`false\` or an empty text that a person picks from a list of values. */
const isChosen = (schemas: readonly Json[], value: unknown): boolean =>
  (value === false || value === '') &&
  schemas.some(schema => [schema['enum']].flat().includes(value))

/** \`true\` for a checkbox that does not accept \`false\`. */
const mustBeOn = (schemas: readonly Json[]): boolean =>
  schemas.some(schema => schema['const'] === true || [schema['enum']].flat().includes(true))

/** \`true\` for a checkbox that was not on or off before: a person turned it on and off again. */
const isOffAgain = (parent: Json, name: string, schemas: readonly Json[]): boolean =>
  parent[name] === false &&
  read(serverJson.get(parent) ?? startJson.get(parent), name) === undefined &&
  !isChosen(schemas, false)

/** How much a value says: 0 for nothing, 1 for data that a person does not see, and 2 for more. */
function weightOf(value: unknown, schemas: readonly Json[]): number {
  if (isChosen(schemas, value)) return 2
  if (value === undefined || value === null || value === '') return 0
  if (Array.isArray(value)) return value.length > 0 ? 2 : 0
  if (!isGroup(value, schemas)) return 2
  const weights = namesIn(value, schemas).map(name =>
    weightIn(value, name, schemasOf(schemas, name)),
  )
  return Math.max(0, ...weights)
}

/** How much a checkbox that is off says, when the server has a value for it. */
const weightOfOff = (had: unknown, schemas: readonly Json[]): number =>
  had === true && mustBeOn(schemas) ? 2 : 1

/** How much a property of an object says of the object. A start value says nothing. */
function weightIn(parent: Json, name: string, schemas: readonly Json[]): number {
  const value = parent[name]
  const weight = weightOf(value, schemas)
  if (weight < 2 || isGroup(value, schemas)) return weight
  if (isOffAgain(parent, name, schemas)) return 0
  const server = serverJson.get(parent)
  if (!server) return isSame(value, read(startJson.get(parent), name)) ? 0 : 2
  if (value === false && !isChosen(schemas, value)) return weightOfOff(server[name], schemas)
  return schemas.length === 0 || isConstant(schemas, value) ? 1 : 2
}

/** \`true\` when a person did not change a group that the server has. */
function isUntouched(value: unknown, had: unknown, schemas: readonly Json[]): boolean {
  if (had === undefined || had === null) return weightOf(value, schemas) === 0
  if (!isGroup(value, schemas) || !isJson(had)) return isSame(value, had)
  return [...new Set([...namesIn(value, schemas), ...Object.keys(had)])].every(name => {
    const parts = schemasOf(schemas, name)
    return isOffAgain(value, name, parts) || isUntouched(read(value, name), read(had, name), parts)
  })
}

/**
 * What the JSON can have in place of an empty group. \`had\` is what the server has there. A group
 * can have data that a person does not see: then \`null\` comes only when it cannot stay complete.
 */
function insteadOfGroup(group: Json, had: unknown, schemas: readonly Json[]): unknown[] {
  const weight = weightOf(group, schemas)
  if (weight === 2) return []
  const server = serverJson.get(group)
  if (!server) return had === undefined ? [LEFT_OUT, null] : [null, LEFT_OUT]
  const isEmpty = weight === 0
  if (isUntouched(group, server, schemas)) return isEmpty ? [group, LEFT_OUT, null] : []
  return isEmpty ? [null, group, LEFT_OUT] : [group, null, group, LEFT_OUT]
}

/**
 * What the JSON can have in place of an empty value, in the order to try. Where the server has
 * nothing or \`null\`, that comes first. A value that a person cleared is left out only when the schema refuses
 * all the others.
 */
function insteadOf(parent: Json, name: string, schemas: readonly Json[]): unknown[] {
  const value = parent[name]
  const had = read(serverJson.get(parent), name)
  if (isGroup(value, schemas)) return insteadOfGroup(value, had, schemas)
  if (value === false ? !isOffAgain(parent, name, schemas) : weightOf(value, schemas) > 0) return []
  if (had === undefined) return [LEFT_OUT, value, null]
  if (had === null) return [null, value, LEFT_OUT]
  return isSame(value, had) ? [value, LEFT_OUT, null] : [value, null, LEFT_OUT]
}

/** A place in the JSON with an empty value: what is there after the schema refuses this try. */
interface Place {
  isGroup: boolean
  next: unknown
}

/** The JSON of a model, before the schema accepts it. The path of a place is its key. */
interface Draft {
  /** The number of tries that the schema refused, for each place with an empty value. */
  refused: ReadonlyMap<string, number>
  /** The places that have more tries. */
  open: Map<string, Place>
  /** The JSON of each object of the model, or \`undefined\` for a group that is not in it. */
  sent: Map<object, Json | undefined>
}

/** The JSON of a model: a copy with something else in place of each empty value. */
function jsonOf(model: unknown, schemas: readonly Json[], { refused, open, sent }: Draft): unknown {
  const copy = (value: unknown, schemas: readonly Json[], path: string[]): unknown => {
    if (Array.isArray(value)) {
      const items = itemsOf(schemas)
      return value.map((item, index) => copy(item, items, [...path, String(index)]))
    }
    if (!isJson(value) || schemas.length === 0) return value
    const entries = namesIn(value, schemas).map(
      name => [name, instead(value, name, schemasOf(schemas, name), [...path, name])] as const,
    )
    const json = Object.fromEntries(
      entries.filter(([, item]) => item !== LEFT_OUT && item !== undefined),
    )
    sent.set(value, json)
    return json
  }
  const instead = (parent: Json, name: string, schemas: readonly Json[], path: string[]) => {
    const value = parent[name]
    const tries = insteadOf(parent, name, schemas)
    const place = JSON.stringify(path)
    const next = refused.get(place) ?? 0
    if (next < tries.length) open.set(place, { isGroup: isJson(value), next: tries[next + 1] })
    const found = next < tries.length ? tries[next] : value
    if (found === value) return copy(value, schemas, path)
    if (isJson(value)) sent.set(value, undefined)
    return found
  }
  return copy(model, schemas, [])
}

/**
 * The place to change for an issue: the smallest open place that has the value in it. Before an
 * old value stays on the server, a group around it becomes \`null\`, when that is its next try.
 */
function placeOf(path: readonly unknown[], open: ReadonlyMap<string, Place>): string[] {
  const names = path.map(part => String(isJson(part) ? part['key'] : part))
  const places = names
    .map((_, index) => JSON.stringify(names.slice(0, index + 1)))
    .filter(place => open.has(place))
  const smallest = places.slice(-1)
  if (smallest.every(place => open.get(place)?.next !== LEFT_OUT)) return smallest
  const groups = places.filter(place => open.get(place)?.next === null)
  return groups.length > 0 ? groups.slice(-1) : smallest
}

/**
 * \`jsonSchema()\` for a form with a group that can be empty. It validates the JSON of the form, and
 * \`saver\` gives that JSON to \`@onSubmit\`. The schema decides what an empty value becomes: when it
 * refuses one try, the next one comes, and the value as it is comes last.
 */
function groupedSchema<M extends object>(schema: Json, options: { context: object }) {
  const rules = jsonSchema<M>(schema, options)['~standard']
  const schemas = partsOf(schema)
  const draftOf = (refused: ReadonlyMap<string, number>): Draft => ({
    refused,
    open: new Map(),
    sent: new Map(),
  })
  const settle = async (model: unknown) => {
    const refused = new Map<string, number>()
    for (;;) {
      const draft = draftOf(refused)
      const json = jsonOf(model, schemas, draft) as M
      const result = await rules.validate(json)
      const places = (result.issues ?? []).flatMap(({ path }) => placeOf(path ?? [], draft.open))
      if (places.length === 0) return { json, result, refused }
      // The cleared values first: a rule can require a group because of such a value.
      const values = places.filter(place => !draft.open.get(place)?.isGroup)
      const next = new Set(values.length > 0 ? values : places)
      next.forEach(place => refused.set(place, (refused.get(place) ?? 0) + 1))
    }
  }
  /** Saves the JSON. After that, the server has it. */
  const saveWith = async (model: M, save: (json: M) => unknown) => {
    const { json, refused } = await settle(model)
    // A copy of its own, because the app can change the JSON that it gets.
    const { sent, ...draft } = draftOf(refused)
    jsonOf(model, schemas, { ...draft, sent })
    const saved = await save(json)
    sent.forEach((known, object) => (known ? serverJson.set(object, known) : rememberStart(object)))
    return saved
  }
  return {
    '~standard': { ...rules, validate: async (model: unknown) => (await settle(model)).result },
    /** Remembers what the server has, before the form changes the model. */
    open: (model: M): M => {
      if (!serverJson.has(model)) remember(model, schemas)
      return model
    },
    saver: (save: FormArgs<M>['onSubmit']): FormArgs<M>['onSubmit'] =>
      save && ((model, context) => saveWith(model, json => save(json, context))),
  }
}`
