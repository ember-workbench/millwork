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

/** `true` for a checkbox that must be on, and that the contract can leave out. */
export const isRawTick: RawTest = ({ const: value, enum: values }, isRequired) =>
  !isRequired &&
  (value === true || (is.nonEmptyArray(values) && values.every(item => item === true)))

/** `true` for a value with no field: no value can pass all its schemas. */
export const isRawFieldless: RawTest = schema =>
  plain(schema['x-formwright'])['hidden'] === true &&
  is.array(schema['enum']) &&
  schema['enum'].every(is.null)

/** `true` for an object that the contract can leave out. */
export const isRawGroup: RawTest = (schema, isRequired) => !isRequired && isRawObject(schema)

/**
 * The names of the properties of a schema of the contract that a test accepts. `<SchemaFields>`
 * renders such a schema. `known` has the names of the properties that the form has already.
 */
export function rawNames(
  schema: unknown,
  test: RawTest,
  known: ReadonlySet<string> = new Set(),
): string[] {
  if (is.array(schema)) return schema.flatMap(part => rawNames(part, test, known))
  const parts = plain(schema)
  const required = is.array(parts['required']) ? parts['required'] : []
  const properties = Object.entries(plain(parts['properties'])).filter(([name]) => !known.has(name))
  return [
    ...properties
      .filter(([name, child]) => test(plain(child), required.includes(name)))
      .map(([name]) => name),
    ...properties.flatMap(([, child]) => rawNames(child, test)),
    ...PARTS.filter(keyword => keyword in parts).flatMap(keyword =>
      rawNames(parts[keyword], test, known),
    ),
    ...Object.values(plain(parts['dependentSchemas'])).flatMap(part => rawNames(part, test, known)),
  ]
}

/** `true` when a schema of the contract has a property that a test accepts. */
export const hasRaw = (schema: unknown, test: RawTest, known?: ReadonlySet<string>): boolean =>
  rawNames(schema, test, known).length > 0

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
  'ticks',
  'tickAdapter',
  'isOffAgain',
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

/** The helper of a form with an optional checkbox that must be on. */
const TICK_SOURCE = `/**
 * The checkboxes that a person changed: the value before that, and the last value of the person.
 * After a save, \`before\` is the value in the JSON.
 */
const ticks = new WeakMap<object, Map<string, { before: unknown; last: unknown }>>()

/** \`pojoAdapter\`, and it remembers the first value of a checkbox that a person changes. */
const tickAdapter: typeof pojoAdapter = {
  ...pojoAdapter,
  set(model, name, value) {
    const known = ticks.get(model) ?? new Map()
    const before = pojoAdapter.get(model, name)
    const tick = known.get(name)
    // The app can write a value between two changes of a person.
    if (tick && tick.last === before) tick.last = value
    else if (typeof value === 'boolean') ticks.set(model, known.set(name, { before, last: value }))
    pojoAdapter.set(model, name, value)
  },
}

/**
 * \`true\` for a checkbox with no value that a person turned on and off again: no value says the
 * same. \`false\` before that can come from a person who turned off the \`true\` of the server.
 */
const isOffAgain = (parent: object, name: string): boolean => {
  const tick = ticks.get(parent)?.get(name)
  return tick?.last === false && (tick.before ?? null) === null
}`

/** The values that the server has after a save. The app can change the JSON, so they come first. */
const TICK_SENT = `    const ticked = [...sent].flatMap(([object, json]) =>
      [...(ticks.get(object as object) ?? [])].map(([name, tick]) => [tick, (json as Json)[name]] as const),
    )
`

/** After a save, the value in the JSON is the value before the next change. */
const TICK_SAVED = `    ticked.forEach(([tick, value]) => (tick.before = value))
`

/** The first helpers: what the form remembers, and what a value and its schemas say. */
const START_SOURCE = `/** A JSON object. */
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
  schemas.some(schema => schema['const'] === true || [schema['enum']].flat().includes(true))`

/** The helper that knows if a group says something. */
const filledSource = (mustBeOn: string): string => `/**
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
    return parts.length > 0 && !isConstant(value, parts) && (!isOff || offCounts || ${mustBeOn})
  })
}`

/** The helpers that make a group and remember it. */
const KEEP_SOURCE = `/** Remembers a group or a list that the form made, and each group in it. */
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
}`

/** The helper that knows what can be in place of a value. `off` is for a checkbox that is off. */
const insteadSource = (off: string): string => `/**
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
  return ${off}
}`

/** The helpers that write the JSON of a model. */
const JSON_SOURCE = `/** A place in the JSON with an empty value: what is there after the schema refuses this try. */
interface Place {
  /** 0 for a value, 1 for a group or a list, and 2 for one that the form made. */
  rank: number
  next: unknown
}

/** The JSON of a model, before the schema accepts it. The path of a place is its key. */
interface Draft {
  /** The number of tries that the schema refused, for each place with an empty value. */
  refused: ReadonlyMap<string, number>
  /** The places that have more tries. */
  open: Map<string, Place>
  /** The groups and lists of the model that are in the JSON, and what the JSON has for each. */
  sent: Map<unknown, unknown>
}

/** The JSON of a model: a copy with something else in place of an empty value. */
function jsonOf(model: unknown, schemas: readonly Json[], { refused, open, sent }: Draft): unknown {
  const copy = (value: unknown, schemas: readonly Json[], path: string[]): unknown => {
    const json = copyOf(value, schemas, path)
    sent.set(value, json)
    return json
  }
  const copyOf = (value: unknown, schemas: readonly Json[], path: string[]): unknown => {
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
    const rank = typeof value !== 'object' || value === null ? 0 : made.has(value) ? 2 : 1
    if (next < tries.length) open.set(place, { rank, next: tries[next + 1] })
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
}`

/** The validator of the form. `before` and `after` are lines around a save. */
const schemaSource = (before = '', after = ''): string => `/**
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
      const draft: Draft = { refused, open: new Map(), sent: new Map() }
      const json = jsonOf(model, schemas, draft) as M
      const result = await rules.validate(json)
      const places = (result.issues ?? []).flatMap(({ path }) => placeOf(path ?? [], draft.open))
      if (places.length === 0) return { json, result, sent: draft.sent }
      // The empty values first: a rule can require a group or a list because of such a value.
      const rankOf = (place: string) => draft.open.get(place)?.rank ?? 0
      const first = [0, 1, 2].find(rank => places.some(place => rankOf(place) === rank))
      const next = new Set(places.filter(place => rankOf(place) === first))
      next.forEach(place => refused.set(place, (refused.get(place) ?? 0) + 1))
    }
  }
  /** Saves the JSON. After that, the groups in it are data. A save that fails changes nothing. */
  const saveWith = async (model: M, save: (json: M) => unknown) => {
    const { json, sent } = await settle(model)
${before}    const saved = await save(json)
    sent.forEach((_, group) => made.delete(group as object))
${after}    return saved
  }
  return {
    '~standard': { ...rules, validate: async (model: unknown) => (await settle(model)).result },
    saver: (save: FormArgs<M>['onSubmit']): FormArgs<M>['onSubmit'] =>
      save && ((model, context) => saveWith(model, json => save(json, context))),
  }
}`

/** The source of the helpers of a form with a group that can be empty. */
const GROUP_SOURCE = [
  START_SOURCE,
  filledSource('isMustBeOn(parts)'),
  KEEP_SOURCE,
  insteadSource('[value, null]'),
  JSON_SOURCE,
  schemaSource(),
].join('\n\n')

/** The same for a module with an optional checkbox that must be on. */
const GROUP_TICK_SOURCE = [
  START_SOURCE,
  TICK_SOURCE,
  filledSource('(isMustBeOn(parts) && !isOffAgain(group, name))'),
  KEEP_SOURCE,
  insteadSource('isOffAgain(parent, name) ? [value, null, LEFT_OUT] : [value, null]'),
  JSON_SOURCE,
  schemaSource(TICK_SENT, TICK_SAVED),
].join('\n\n')

/** The source of the helpers. `hasTicks` is for a form with an optional checkbox that must be on. */
export const groupSource = (hasTicks: boolean): string =>
  hasTicks ? GROUP_TICK_SOURCE : GROUP_SOURCE

/** The source of the helper of a form with a `<SchemaFields>`, next to the helpers of a group. */
export const FILL_SOURCE = `/**
 * A model with the objects and lists that \`<SchemaFields>\` needs. That component makes them only
 * for its first model. The form does it before, so it also knows that it made them.
 */
function fill<M extends object>(model: M, ...schemas: Json[]): M {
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
  schemas.forEach(schema => walk(model as Json, fieldsOf(schema)))
  return model
}`

/** The same for a module with no helpers of a group. */
export const PLAIN_FILL_SOURCE = `/**
 * A model with the objects and lists that \`<SchemaFields>\` needs. That component makes them only
 * for its first model.
 */
function fill<M extends object>(model: M, ...schemas: object[]): M {
  schemas.forEach(schema => fillContainers(model, fieldsOf(schema)))
  return model
}`
