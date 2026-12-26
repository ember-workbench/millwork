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
  /** The model, as the template gives it to the form. */
  open(model: Json): Json
  /** The object of a nested form, as the template asks for it. */
  groupOf(model: unknown, name: string, make?: () => Json): Json
  /** The JSON that a submit saves, or the paths of the issues. */
  submit(model: Json, save?: () => unknown): Promise<unknown>
  /** Saves a model with a save function of the app. */
  save(model: Json, save: (json: unknown) => unknown): Promise<unknown>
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
  if (refuses(schema, value)) return [{ message: 'Wrong', path }]
  const options = list(schema['anyOf'] ?? schema['oneOf']).map(part => issuesOf(part, value, path))
  return [
    ...list(schema['allOf']).flatMap(part => issuesOf(part, value, path)),
    ...(options.length > 0 && options.every(issues => issues.length > 0) ? options[0]! : []),
    ...(isJson(value) ? issuesIn(schema, value, path) : []),
    ...(Array.isArray(value)
      ? value.flatMap((item, i) => issuesOf(schema['items'], item, [...path, i]))
      : []),
  ]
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
  const load = new Function(
    'Component',
    'get',
    'jsonSchema',
    `${scriptOf(text)}
    const helper = typeof groupOf === 'undefined' ? undefined : groupOf
    return { validator: new ${name}Form().validator, groupOf: helper }`,
  )
  const { validator, groupOf } = load(Component, (o: Json, key: string) => o[key], jsonSchema)
  return {
    // A form with no group has no `open`: it gets the model as it is.
    open: model => (text.includes('this.validator.open') ? validator.open(model) : model),
    groupOf: (model, property, make = () => ({})) => groupOf(model, property, make),
    submit: async (model, save) => {
      const { issues } = await validator['~standard'].validate(model)
      if (issues?.length > 0) return issues.map((issue: Issue) => issue.path.join('.'))
      let saved: unknown
      await validator.saver((json: unknown) => {
        saved = structuredClone(json)
        return save?.()
      })(model, {})
      return saved
    },
    save: (model, save) => validator.saver(save)(model, {}),
    get runs() {
      return runs
    },
  }
}
