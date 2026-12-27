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
  'made',
  'hidden',
  'LEFT_OUT',
  'isJson',
  'isGroup',
  'isSame',
  'has',
  'partsOf',
  'schemasOf',
  'itemsOf',
  'namesIn',
  'isListed',
  'isBlank',
  'isConstant',
  'isMustBeOn',
  'isFilled',
  'hasHidden',
  'keep',
  'notice',
  'groupOf',
  'fill',
  'insteadOf',
  'jsonOf',
  'placeOf',
  'groupedSchema',
] as const

/** The source of the helpers. */
export const GROUP_SOURCE = `/** A JSON object. */
type Json = Record<string, unknown>

/** The groups and lists that the form made, until a save sends them. \`had\` was in their place. */
const made = new WeakMap<object, { start: unknown; had: unknown }>()

/**
 * \`true\` for a group of the app that had no value on the screen when the form showed it, but had
 * data with no field. \`false\` for a group that had a value: a person cleared it.
 */
const hidden = new WeakMap<object, boolean>()

/** In place of a value that the JSON does not have. */
const LEFT_OUT = Symbol('left out')

const isJson = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** \`true\` for the object of a nested form. An object of a different kind is one value. */
const isGroup = (value: unknown, schemas: readonly Json[]): value is Json =>
  isJson(value) && schemas.some(({ properties }) => isJson(properties))

/** \`true\` when a value is the same as one of the contract or of a new group. */
const isSame = (value: unknown, known: unknown): boolean =>
  value === known ||
  (typeof known === 'object' &&
    known !== null &&
    Object.keys(Object(value)).length === Object.keys(known).length &&
    JSON.stringify(value) === JSON.stringify(known))

/** \`true\` when an object has a property. A name of \`Object.prototype\` must be its own. */
const has = (value: object, name: PropertyKey): boolean =>
  Object.hasOwn(value, name) || (name in value && !(name in Object.prototype))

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

/** \`true\` for \`false\` or an empty text that a person picks from a list of values. */
const isListed = (value: unknown, schemas: readonly Json[]): boolean =>
  schemas.some(schema => [schema['enum']].flat().includes(value))

/** \`true\` for the value of an empty control. */
const isBlank = (value: unknown, schemas: readonly Json[]): boolean =>
  value === undefined ||
  value === null ||
  (value === '' && !isListed(value, schemas)) ||
  (Array.isArray(value) && value.length === 0)

/** \`true\` for the value of a constant with no field. \`true\` is a checkbox that is on. */
const isConstant = (value: unknown, schemas: readonly Json[]): boolean =>
  value !== true &&
  schemas.length > 0 &&
  schemas.every(schema => 'const' in schema && isSame(value, schema['const']))

/** \`true\` for a checkbox that does not accept \`false\`. */
const isMustBeOn = (schemas: readonly Json[]): boolean =>
  schemas.some(schema => schema['const'] === true || [schema['enum']].flat().includes(true))

/**
 * \`true\` when a group says something. In a group that the form made, that is a value that is not
 * its start value: a checkbox that a person turns on and off again says nothing. In a group of the
 * app, \`offCounts\` tells if a checkbox that is off says something.
 */
function isFilled(group: Json, schemas: readonly Json[], offCounts = made.has(group)): boolean {
  const start = made.get(group)?.start as Json | undefined
  return namesIn(group, schemas).some(name => {
    const value = group[name]
    const parts = schemasOf(schemas, name)
    const isOff = value === false && !isListed(value, parts)
    if (isBlank(value, parts)) return false
    // A group of the app in a group of the form is data, also when it is empty.
    if (isGroup(value, parts))
      return (start && !made.has(value)) || isFilled(value, parts, offCounts)
    if (start)
      return !isSame(value, start[name]) && !(isOff && (isBlank(start[name], parts) || !offCounts))
    return parts.length > 0 && !isConstant(value, parts) && (!isOff || offCounts || isMustBeOn(parts))
  })
}

/** Remembers a group or a list that the form made, and each group in it. */
function keep(value: unknown, had?: unknown): void {
  if (typeof value !== 'object' || value === null) return
  made.set(value, { start: structuredClone(value), had })
  if (isJson(value)) Object.values(value).forEach(item => keep(item))
}

/** \`true\` when a group has data with no field. */
const hasHidden = (group: Json, schemas: readonly Json[]): boolean =>
  namesIn(group, schemas).some(name => {
    const parts = schemasOf(schemas, name)
    const value = group[name]
    return isGroup(value, parts) ? hasHidden(value, parts) : parts.length === 0 && !isBlank(value, [])
  })

/** Remembers if a group of the app is empty on the screen, but not in the data. */
function notice(group: object, schemas: readonly Json[]): void {
  if (!isGroup(group, schemas) || hidden.has(group)) return
  hidden.set(group, !isFilled(group, schemas) && hasHidden(group, schemas))
}

/** The object of a nested form. When the model has none, or \`null\`, it gets a new one. */
function groupOf<M extends object, K extends keyof M>(
  model: M,
  name: K,
  make: () => NonNullable<M[K]>,
  schema: Json,
): NonNullable<M[K]> {
  const found = get(model, name)
  if (found !== null && found !== undefined && has(model, name)) {
    notice(found, partsOf(schema))
    return found
  }
  const group = make()
  keep(group, found)
  // A plain write: \`set\` in a render is an error.
  model[name] = group
  return group
}

/**
 * What the JSON can have in place of a value, in the order to try. The value as it is always comes
 * first, less for a group or a list that the form made and that nobody filled. A list that is not
 * empty, a text, a number and a group that says something have nothing in their place.
 */
function insteadOf(parent: Json, name: string, schemas: readonly Json[]): unknown[] {
  const value = parent[name]
  const known = typeof value === 'object' && value !== null ? made.get(value) : undefined
  const isUsed = isJson(value) ? isFilled(value, schemas) : !isSame(value, known?.start)
  if (known && !isUsed) return known.had === null ? [null, LEFT_OUT, value] : [LEFT_OUT, null, value]
  if (isGroup(value, schemas)) {
    if (isUsed) hidden.set(value, false)
    if (isUsed || hidden.get(value)) return []
    // With a checkbox that is off, an empty value in the group is left out before the group is \`null\`.
    const isOnlyOff = isFilled(value, schemas, true)
    return [value, ...(isOnlyOff ? [value] : []), null, value, LEFT_OUT]
  }
  if (isBlank(value, schemas)) return [value, null, LEFT_OUT]
  if (value !== false || isListed(value, schemas)) return []
  // Only \`null\` can say that a checkbox is off, when the contract refuses \`false\`.
  return made.has(parent) ? [value, null, LEFT_OUT] : [value, null]
}

/** A place in the JSON with an empty value: what is there after the schema refuses this try. */
interface Place {
  /** \`true\` for a group or a list. */
  isObject: boolean
  next: unknown
}

/** The JSON of a model, before the schema accepts it. The path of a place is its key. */
interface Draft {
  /** The number of tries that the schema refused, for each place with an empty value. */
  refused: ReadonlyMap<string, number>
  /** The places that have more tries. */
  open: Map<string, Place>
  /** The groups and lists of the model that are in the JSON. */
  sent: Set<unknown>
}

/** The JSON of a model: a copy with something else in place of an empty value. */
function jsonOf(model: unknown, schemas: readonly Json[], { refused, open, sent }: Draft): unknown {
  const copy = (value: unknown, schemas: readonly Json[], path: string[]): unknown => {
    sent.add(value)
    if (Array.isArray(value)) {
      const items = itemsOf(schemas)
      return value.map((item, index) => copy(item, items, [...path, String(index)]))
    }
    // A file, or a record with no field, stays the same object.
    if (!isJson(value) || schemas.length === 0) return value
    const entries = namesIn(value, schemas).map(
      name => [name, instead(value, name, schemasOf(schemas, name), [...path, name])] as const,
    )
    return Object.fromEntries(
      entries.filter(([, item]) => item !== LEFT_OUT && item !== undefined),
    )
  }
  const instead = (parent: Json, name: string, schemas: readonly Json[], path: string[]) => {
    const value = parent[name]
    const tries = insteadOf(parent, name, schemas)
    const place = JSON.stringify(path)
    const next = refused.get(place) ?? 0
    const isObject = typeof value === 'object' && value !== null
    if (next < tries.length) open.set(place, { isObject, next: tries[next + 1] })
    const found = next < tries.length ? tries[next] : value
    return found === value ? copy(value, schemas, path) : found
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
  const settle = async (model: unknown) => {
    const refused = new Map<string, number>()
    for (;;) {
      const draft: Draft = { refused, open: new Map(), sent: new Set() }
      const json = jsonOf(model, schemas, draft) as M
      const result = await rules.validate(json)
      const places = (result.issues ?? []).flatMap(({ path }) => placeOf(path ?? [], draft.open))
      if (places.length === 0) return { json, result, sent: draft.sent }
      // The cleared values first: a rule can require a group or a list because of such a value.
      const values = places.filter(place => !draft.open.get(place)?.isObject)
      const next = new Set(values.length > 0 ? values : places)
      next.forEach(place => refused.set(place, (refused.get(place) ?? 0) + 1))
    }
  }
  /** Saves the JSON. After that, the groups in it are data. A save that fails changes nothing. */
  const saveWith = async (model: M, save: (json: M) => unknown) => {
    const { json, sent } = await settle(model)
    const saved = await save(json)
    sent.forEach(group => made.delete(group as object))
    return saved
  }
  return {
    '~standard': { ...rules, validate: async (model: unknown) => (await settle(model)).result },
    saver: (save: FormArgs<M>['onSubmit']): FormArgs<M>['onSubmit'] =>
      save && ((model, context) => saveWith(model, json => save(json, context))),
  }
}`

/** The source of the helper of a form with a `<SchemaFields>`. */
export const FILL_SOURCE = `/**
 * Gives a model the objects and lists that \`<SchemaFields>\` needs, before that component does it:
 * so the form knows that it made them.
 */
function fill(model: object, schema: Json): Json {
  const walk = (value: Json, fields: ReturnType<typeof fieldsOf>) => {
    for (const field of fields.filter(({ kind }) => kind !== 'field')) {
      const had = value[field.key]
      if (had === undefined || had === null) {
        fillContainers(value, [field])
        keep(value[field.key], had)
      } else if (isJson(had)) {
        notice(had, partsOf(field.schema))
        if (field.kind === 'object') walk(had, field.fields ?? [])
      }
    }
  }
  walk(model as Json, fieldsOf(schema))
  return schema
}`
