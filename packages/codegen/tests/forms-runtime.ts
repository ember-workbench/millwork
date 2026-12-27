// Runs the helpers of a generated forms module: the module with no template, and a small validator
// in place of `jsonSchema()` of Formwright. The browser tests of the example app use the real one.
import ts from 'typescript'

type Json = Record<string, unknown>
interface Issue {
  message: string
  path: (string | number)[]
}

/** The validator of the generated form, with the helpers of a group that can be empty. */
export interface Runtime {
  /** What `<SchemaFields>` needs in the model, as the template asks for it. */
  fill(model: Json, schema?: string): void
  /** The object of a nested form, as the template asks for it. `schema` is a constant. */
  groupOf(model: unknown, name: string, make?: () => Json, schema?: string): Json
  /** A person changes a value: the form writes it with its adapter. */
  write(model: Json, name: string, value: unknown): void
  /** The JSON that a submit saves, or the paths of the issues. */
  submit(model: Json, save?: () => unknown): Promise<unknown>
  /** Saves a model with a save function of the app. */
  save(model: Json, save: (json: unknown) => unknown): Promise<unknown>
  /** The messages of the issues of a model. */
  messages(model: Json): Promise<string[]>
  /** The number of runs of the validator. */
  runs: number
}

const isJson = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const list = (value: unknown) => (Array.isArray(value) ? (value as unknown[]) : [])

function typeOf(value: unknown): string {
  if (value === null) return 'null'
  return Array.isArray(value) ? 'array' : typeof value
}

/** The rules of one value, with no look at its children. */
function refuses(schema: Json, value: unknown): boolean {
  const { type, enum: values, minLength = 0, minItems = 0 } = schema
  const types = [type ?? []].flat().map(name => (name === 'integer' ? 'number' : name))
  return (
    (types.length > 0 && !types.includes(typeOf(value))) ||
    (Array.isArray(values) && !values.includes(value)) ||
    ('const' in schema && JSON.stringify(schema['const']) !== JSON.stringify(value)) ||
    (typeof value === 'string' && value.length < Number(minLength)) ||
    (Array.isArray(value) && value.length < Number(minItems))
  )
}

/** The issues of an object: a property with no value, and the issues of each property. */
function issuesIn(schema: Json, value: Json, path: Issue['path']): Issue[] {
  const properties = isJson(schema['properties']) ? schema['properties'] : {}
  const dependent = Object.entries(
    isJson(schema['dependentRequired']) ? schema['dependentRequired'] : {},
  )
  const required = [
    ...list(schema['required']),
    ...dependent.flatMap(([name, names]) => (Object.hasOwn(value, name) ? list(names) : [])),
  ] as string[]
  return [
    ...required
      .filter(name => !Object.hasOwn(value, name))
      .map(name => ({ message: 'Required', path: [...path, name] })),
    ...Object.entries(properties).flatMap(([name, child]) =>
      Object.hasOwn(value, name) ? issuesOf(child, value[name], [...path, name]) : [],
    ),
  ]
}

function issuesOf(schema: unknown, value: unknown, path: Issue['path'] = []): Issue[] {
  if (!isJson(schema)) return []
  // The validator of Formwright 4.4.0 does this, and its form then does nothing.
  if (value === undefined) throw new Error('Instances of "undefined" type are not supported.')
  if (refuses(schema, value)) return [{ message: 'Wrong', path }]
  const options = list(schema['anyOf'] ?? schema['oneOf']).map(part => issuesOf(part, value, path))
  const isIf = isJson(schema['if']) && issuesOf(schema['if'], value).length === 0
  return [
    ...issuesOf(schema[isIf ? 'then' : 'else'], value, path),
    ...list(schema['allOf']).flatMap(part => issuesOf(part, value, path)),
    ...(options.length > 0 && options.every(issues => issues.length > 0) ? options[0]! : []),
    ...(isJson(value) ? issuesIn(schema, value, path) : []),
    ...(Array.isArray(value)
      ? // The validator also reads a hole of a list.
        [...value].flatMap((item, i) => issuesOf(schema['items'], item, [...path, i]))
      : []),
  ]
}

/** What `<SchemaFields>` reads of a property: a part of the `FieldDescriptor` of Formwright. */
interface Descriptor {
  key: string
  kind: 'field' | 'object' | 'list' | 'choice'
  schema: Json
  fields: Descriptor[]
}

/** A schema with its `allOf` in it. */
function resolved(schema: unknown): Json {
  if (!isJson(schema)) return {}
  const parts = [...list(schema['allOf']).map(resolved), schema]
  const properties = parts.map(part => part['properties'] ?? {})
  const merged = Object.assign({}, ...parts, { allOf: undefined })
  return isObjectSchema(schema) || parts.some(isObjectSchema)
    ? { ...merged, properties: Object.assign({}, ...properties) }
    : merged
}

const isObjectSchema = (schema: unknown) => isJson(schema) && isJson(schema['properties'])

/** `fieldsOf()` of Formwright, for the containers. */
function fieldsOf(input: unknown): Descriptor[] {
  return Object.entries((resolved(input)['properties'] ?? {}) as Json).map(([key, child]) => {
    const schema = resolved(child)
    const branches = list(schema['oneOf'] ?? schema['anyOf'])
    const inner = isObjectSchema(schema) ? schema : undefined
    const isList = isObjectSchema(resolved(schema['items']))
    const isChoice = branches.length > 1 && branches.map(resolved).every(isObjectSchema)
    const kind = isChoice ? 'choice' : inner ? 'object' : isList ? 'list' : 'field'
    return { key, kind, schema, fields: inner ? fieldsOf(inner) : [] }
  })
}

/** `fillContainers()` of Formwright. */
function fillContainers(model: Json, fields: readonly Descriptor[]): void {
  for (const { key, kind, fields: inner } of fields) {
    if (kind === 'field') continue
    model[key] ??= kind === 'list' ? [] : {}
    if (kind === 'object' && isJson(model[key])) fillContainers(model[key], inner)
  }
}

/** The JavaScript of a forms module, with no import, no export and no template. */
function scriptOf(text: string): string {
  const source = text
    .replace(/<template>.*?<\/template>/gs, '')
    .replace(/^import .*? from '.*?'$/gms, '')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  })
  return outputText.replace(/^export (\{\};?)?/gm, '')
}

/** The form `name` of a generated module. */
export function runtimeOf(text: string, name = 'A'): Runtime {
  let runs = 0
  const jsonSchema = (schema: unknown) => ({
    '~standard': {
      validate: (value: unknown) => {
        runs++
        return { issues: issuesOf(schema, value) }
      },
    },
  })
  const Component = class {}
  const script = scriptOf(text)
  const constants = [...script.matchAll(/^const (\w+(?:Schema|Logic)) =/gm)].map(match => match[1])
  const load = new Function(
    'Component',
    'get',
    'jsonSchema',
    'fieldsOf',
    'fillContainers',
    'pojoAdapter',
    `${script}
    const helpers = {
      groupOf: typeof groupOf === 'undefined' ? undefined : groupOf,
      fill: typeof fill === 'undefined' ? undefined : fill,
      adapter: typeof tickAdapter === 'undefined' ? pojoAdapter : tickAdapter,
    }
    return { ...helpers, validator: new ${name}Form().validator, schemas: { ${constants.join()} } }`,
  )
  const get = (o: Json, key: string) => o[key]
  const { validator, groupOf, fill, adapter, schemas } = load(
    Component,
    get,
    jsonSchema,
    fieldsOf,
    fillContainers,
    { get, set: (o: Json, key: string, value: unknown) => void (o[key] = value) },
  )
  // With no helper, the form gives the model to the app.
  const { saver = (save: (json: unknown) => unknown) => save } = validator
  return {
    fill: (model, schema = 'aLogic') => fill(model, schemas[schema]),
    groupOf: (model, property, make = () => ({}), schema = '') =>
      groupOf(model, property, make, schemas[schema]),
    write: (model, property, value) => adapter.set(model, property, value),
    submit: async (model, save) => {
      const { issues } = await validator['~standard'].validate(model)
      if (issues?.length > 0) return issues.map((issue: Issue) => issue.path.join('.'))
      let saved: unknown
      await saver((json: unknown) => {
        saved = structuredClone(json)
        return save?.()
      })(model, {})
      return saved
    },
    save: async (model, save) => saver(save)(model, {}),
    messages: async model => {
      const { issues = [] } = await validator['~standard'].validate(model)
      return issues.map((issue: Issue) => issue.message)
    },
    get runs() {
      return runs
    },
  }
}
