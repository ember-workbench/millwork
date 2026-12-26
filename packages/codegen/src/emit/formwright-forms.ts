// The Formwright form emitter: one Glimmer form for each input type, over the JSON of the request.
//
// Each property gets a typed `<f.Field>`, a nested form or a list. A part of the schema with logic
// (a union, or if, then and else) goes to `<SchemaFields>` as a schema: that component has the
// logic, and the generated file does not repeat it. The same schema validates the form.
import is from '@sindresorhus/is'

import {
  objectsOf,
  type EnumType,
  type Field,
  type ObjectType,
  type ScalarType,
  type TypeRef,
  type UnionType,
} from '../ir.js'
import { camel, key, pascal, words } from '../names.js'
import { enumOf, objectOf, type Context } from './context.js'
import { attribute, Code, pretty, tag } from './pretty.js'
import { comment, Imports, literal, module } from './source.js'
import { ID } from './warp-drive.js'

type Json = Record<string, unknown>
type LeafType = 'string' | 'number' | 'integer' | 'boolean'

/** How a form edits one property. `open` has no control: the app gives one in the block. */
type Edit =
  | { readonly kind: 'constant'; readonly value: string }
  | { readonly kind: 'leaf'; readonly json: LeafType; readonly format?: string }
  | { readonly kind: 'enum'; readonly of: EnumType; readonly list: boolean }
  | { readonly kind: 'money'; readonly amount: LeafType }
  | { readonly kind: 'object'; readonly of: ObjectType }
  | { readonly kind: 'list'; readonly of: ObjectType }
  | { readonly kind: 'union'; readonly of: UnionType; readonly members: readonly ObjectType[] }
  | { readonly kind: 'schema'; readonly schema: Json }
  | { readonly kind: 'open' }

/** The edits of some kinds. */
type EditOf<K extends Edit['kind']> = Extract<Edit, { readonly kind: K }>
/** An edit of one value, and not of an object, a list or a part with logic. */
type PlainEdit = EditOf<'constant' | 'leaf' | 'enum' | 'money' | 'open'>
/** An edit in a nested form or in a list. */
type ContainerEdit = EditOf<'object' | 'list' | 'money'>

/** One property of a form. */
interface Property {
  readonly field: Field
  readonly edit: Edit
}

/** What a form knows of one object type. */
interface FormType {
  readonly object: ObjectType
  readonly properties: readonly Property[]
  /** The logic that changes the fields. `<SchemaFields>` renders it. */
  readonly logic: readonly Json[]
  /** The logic that only validates: a `oneOf` or an `anyOf` next to the properties. */
  readonly checks: readonly Json[]
  /** The names of the properties that `logic` shows, hides or requires. */
  readonly touched: ReadonlySet<string>
  /** The properties that only `logic` declares. */
  readonly extra: readonly string[]
}

/** The JSON Schema format of each codec that has one. */
const CODEC_FORMATS: Readonly<Record<string, string>> = {
  date: 'date',
  datetime: 'date-time',
  time: 'time',
  duration: 'duration',
  email: 'email',
  url: 'uri',
  uuid: 'uuid',
}
/** The other codecs with text as their raw value. GraphQL gives no JSON type for a scalar. */
const TEXT_CODECS: ReadonlySet<string> = new Set([
  ...Object.keys(CODEC_FORMATS),
  'bigint',
  'country',
  'currency-code',
  'decimal',
  'language',
  'locale',
  'mime-type',
  'number-string',
  'snowflake',
  'time-zone',
  'ulid',
])

const CONTROLS: Readonly<Record<string, string>> = { email: 'email', uri: 'url', date: 'date' }

/**
 * The native controls for `date-time` and `time` store a value with no zone, which the format does
 * not accept. So these fields are text, and the placeholder shows the form.
 */
const PLACEHOLDERS: Readonly<Record<string, string>> = {
  'date-time': '2026-01-31T09:00:00Z',
  time: '09:00:00Z',
}

/** The most options that render as radio buttons, as in `<SchemaForm>`. */
const RADIO_LIMIT = 4
/** A longer text renders as a textarea, as in `<SchemaForm>`. */
const INPUT_LIMIT = 200

/** `startsOn` → `Starts on`. */
function sentence(name: string): string {
  const text = words(name).join(' ')
  return text ? text[0]!.toUpperCase() + text.slice(1) : name
}

/** The label of an enum member. A short code (`CA`) stays as it is. */
function choiceLabel(name: string, value: string): string {
  return /^[A-Z]{2,3}$/.test(value) && name === pascal(value) ? value : sentence(name)
}

function labelOf(field: Field): string {
  return field.title ?? sentence(field.name)
}

function leafEdit(json: string, codec?: string): Edit {
  if (json !== 'unknown') {
    const format = json === 'string' && codec ? CODEC_FORMATS[codec] : undefined
    return { kind: 'leaf', json: json as LeafType, ...(format ? { format } : {}) }
  }
  if (!codec || !TEXT_CODECS.has(codec)) return { kind: 'open' }
  return leafEdit('string', codec)
}

/** The type of the money amount, or `undefined` when the raw value is not an object. */
function amountOf(options: Json | undefined, schema: Json | undefined): LeafType | undefined {
  const properties = schema?.['properties'] as Record<string, Json> | undefined
  const type = properties?.['amount']?.['type']
  if (type === 'string' || type === 'number' || type === 'integer') return type
  if (properties) return undefined
  if (options?.['wire'] === 'decimal') return 'string'
  return is.undefined(options?.['wire']) || options['wire'] === 'minor' ? 'integer' : undefined
}

/** How a form edits a value that is not an object, an enum or a list of the contract. */
function scalarEdit(type: ScalarType): Edit {
  const schema = type.schema as Json | undefined
  if (schema && isCheck(schema)) return { kind: 'schema', schema }
  if (type.codec?.name !== 'money') return leafEdit(type.json, type.codec?.name)
  const amount = amountOf(type.codec.options, schema)
  return amount ? { kind: 'money', amount } : { kind: 'open' }
}

/** The names that a schema part requires or declares, for the properties that the logic touches. */
function namesIn(part: unknown): string[] {
  if (!is.plainObject(part)) return []
  const schema = part as Json
  return [
    ...((schema['required'] as string[] | undefined) ?? []),
    ...Object.keys((schema['properties'] as Json | undefined) ?? {}),
    ...((schema['allOf'] as unknown[] | undefined) ?? []).flatMap(namesIn),
    ...touchedBy(schema),
  ]
}

/** The properties that a part of the logic shows, hides or requires. */
function touchedBy(part: Json): string[] {
  const required = Object.values((part['dependentRequired'] as Json | undefined) ?? {})
  const schemas = Object.values((part['dependentSchemas'] as Json | undefined) ?? {})
  return [
    ...namesIn(part['then']),
    ...namesIn(part['else']),
    ...(required as string[][]).flat(),
    ...schemas.flatMap(namesIn),
  ]
}

const isCheck = (part: Json) => 'oneOf' in part || 'anyOf' in part

// ---- the schema of a property --------------------------------------------------------

/** The title and the description of a property, for its schema. */
function textOf(field: Field): Json {
  return {
    ...(field.title ? { title: field.title } : {}),
    ...(field.description ? { description: field.description } : {}),
  }
}

/** A constant with the text of a property. `allOf` keeps the title: a form shows it as the legend. */
const withText = (schema: Code, text: Json): Json =>
  is.emptyObject(text) ? (schema as unknown as Json) : { ...text, allOf: [schema] }

/** The `type` keyword of a property, with `null` when the contract permits it. */
const typed = (field: Field, type: string) => (field.nullable ? [type, 'null'] : type)

function leafSchema(field: Field, { json, format }: EditOf<'leaf'>): Json {
  return {
    type: typed(field, json),
    ...(format ? { format } : {}),
    ...field.rules,
    ...textOf(field),
  }
}

function enumSchema(field: Field, edit: EditOf<'enum'>): Json {
  const values: unknown[] = edit.of.members.map(member => member.value)
  if (edit.list) {
    const items = { type: 'string', enum: values }
    return { type: typed(field, 'array'), items, ...field.rules, ...textOf(field) }
  }
  return {
    type: typed(field, 'string'),
    enum: field.nullable ? [...values, null] : values,
    ...textOf(field),
  }
}

/** The schema of a property that names no constant of the module. */
function plainSchema(field: Field, edit: PlainEdit): Json {
  switch (edit.kind) {
    case 'constant':
      return { const: edit.value }
    case 'leaf':
      return leafSchema(field, edit)
    case 'enum':
      return enumSchema(field, edit)
    case 'money':
      return {
        type: 'object',
        properties: { amount: { type: edit.amount }, currency: { type: 'string' } },
        required: ['amount', 'currency'],
        ...textOf(field),
      }
    case 'open':
      return {}
  }
}

// ---- the model of a property ---------------------------------------------------------

/** The TypeScript type of a JSON type. */
const jsType = (json: LeafType) => (json === 'integer' ? 'number' : json)

function enumModel(edit: EditOf<'enum'>): string {
  const values = edit.of.members.map(member => literal(member.value)).join(' | ')
  return edit.list ? `(${values})[] | null` : `${values} | null`
}

/** The type of a property that has no model of its own. */
function plainModel(edit: PlainEdit | EditOf<'schema'>): string {
  switch (edit.kind) {
    case 'constant':
      return literal(edit.value)
    case 'leaf':
      return `${jsType(edit.json)} | null`
    case 'enum':
      return enumModel(edit)
    case 'money':
      return `{ amount?: ${jsType(edit.amount)} | null; currency?: string | null }`
    case 'schema':
    case 'open':
      return 'unknown'
  }
}

/** The TypeScript type of a property in the model of a form. */
function modelType(edit: Edit): string {
  switch (edit.kind) {
    case 'object':
      return modelName(edit.of)
    case 'list':
      return `${modelName(edit.of)}[]`
    case 'union':
      return edit.members.map(modelName).join(' | ')
    default:
      return plainModel(edit)
  }
}

/** The start value of a nested form or a list. */
function containerStart(edit: ContainerEdit): unknown {
  if (edit.kind === 'object') return new Code(`${factoryName(edit.of)}()`)
  return edit.kind === 'list' ? [] : {}
}

/** The start value of a required property that has no default and cannot be `null`. */
function emptyValue(edit: Edit): unknown {
  if (edit.kind === 'enum' && edit.list) return []
  // A checkbox shows no value as "off", so a new form has the value that it shows.
  return edit.kind === 'leaf' && edit.json === 'boolean' ? false : undefined
}

/** The start value of a property that is not a constant, a nested form or a list. */
function plainStart(field: Field, edit: Edit): unknown {
  if (isStart(edit, field.default)) return field.default
  if (field.optional || edit.kind === 'open') return undefined
  return field.nullable ? null : emptyValue(edit)
}

// ---- the control of a field ----------------------------------------------------------

function numberControl(field: Field): string[] {
  const { minimum, maximum, multipleOf } = field.rules ?? {}
  const limits = { min: minimum, max: maximum, step: multipleOf }
  return [
    '@control="number"',
    ...Object.entries(limits)
      .filter(([, limit]) => is.number(limit))
      .map(([name, limit]) => `@${name}={{${limit}}}`),
  ]
}

function textControl(field: Field, format = ''): string[] {
  const placeholder = PLACEHOLDERS[format]
  if (placeholder) return [`@placeholder="${placeholder}"`]
  const named = CONTROLS[format]
  if (named) return [`@control="${named}"`]
  return (field.rules?.maxLength ?? 0) > INPUT_LIMIT ? ['@control="textarea"'] : []
}

// ---- the source of a form ------------------------------------------------------------

const FORM_ARGS = [
  '/** The arguments that each form gives to the Formwright `<Form>`. */',
  'type FormArgs<M extends object> = Pick<',
  "  FormSignature<M>['Args'],",
  "  | 'model'",
  "  | 'name'",
  "  | 'onSubmit'",
  "  | 'didSubmit'",
  "  | 'failedSubmit'",
  "  | 'didNotSubmit'",
  "  | 'disabled'",
  "  | 'readonly'",
  '>',
].join('\n')

/** The start of the template of a form, to its fields. */
const TEMPLATE_START: readonly string[] = [
  '  <template>',
  '    <Form',
  '      @model={{@model}}',
  '      @name={{@name}}',
  '      @adapter={{pojoAdapter}}',
  '      @validator={{this.validator}}',
  '      @onSubmit={{@onSubmit}}',
  '      @didSubmit={{@didSubmit}}',
  '      @failedSubmit={{@failedSubmit}}',
  '      @didNotSubmit={{@didNotSubmit}}',
  '      @disabled={{@disabled}}',
  '      @readonly={{@readonly}}',
  '      ...attributes',
  '      as |f|',
  '    >',
]

/** The end of the template of a form, after its fields. */
const TEMPLATE_END: readonly string[] = [
  '      <f.Errors />',
  '      {{#if (has-block)}}',
  '        {{yield f}}',
  '      {{else}}',
  '        <f.Submit />',
  '      {{/if}}',
  '    </Form>',
  '  </template>',
]

function signatureSource(object: ObjectType): string {
  const { name } = object
  return [
    `/** The arguments and the block of \`<${name}Form>\`. */`,
    `export interface ${name}FormSignature {`,
    '  Element: HTMLFormElement | HTMLFieldSetElement',
    `  Args: FormArgs<${modelName(object)}>`,
    `  Blocks: FormSignature<${modelName(object)}>['Blocks']`,
    '}',
  ].join('\n')
}

function componentSource(object: ObjectType, schema: Code, fields: readonly string[]): string {
  const { name } = object
  return [
    '/**',
    ` * A form for the JSON of ${name}. A block goes in place of the submit button: use it for more`,
    ' * fields, or for your own buttons.',
    ' */',
    `export class ${name}Form extends Component<${name}FormSignature> {`,
    `  validator = jsonSchema<${modelName(object)}>(${schema.text}, { context: this })`,
    '',
    ...TEMPLATE_START,
    ...fields,
    ...TEMPLATE_END,
    '}',
  ].join('\n')
}

/** The names of constants: two of one name get a number. */
class Names {
  private readonly used = new Map<string, number>()

  /** The name, or the name with a number when it is not free. */
  take(name: string): string {
    const count = (this.used.get(name) ?? 0) + 1
    this.used.set(name, count)
    return count === 1 ? name : this.take(`${name}${count}`)
  }
}

/** The state of one module. */
class FormWriter {
  private readonly imports = new Imports()
  private readonly names = new Names()
  private readonly formTypes = new Map<string, FormType>()
  /** The constant of the schema of each type, the choices of each enum and each part. */
  private readonly constants = new Map<string, string>()
  private readonly body: string[] = []

  constructor(private readonly ctx: Context) {
    // The names of the module that do not come from `constant`.
    const own = objectsOf(ctx.contract).map(factoryName)
    for (const name of ['jsonSchema', 'pojoAdapter', ...own]) this.names.take(name)
  }

  // ---- the analysis ------------------------------------------------------------------

  /** The objects that a type holds. An entity stops the walk: a form does not edit it. */
  private held(type: TypeRef): ObjectType[] {
    if (type.kind === 'array') return this.held(type.of)
    if (type.kind !== 'ref') return []
    const target = this.ctx.contract.types.get(type.name)
    const names = target?.kind === 'union' ? Object.values(target.members) : [type.name]
    return names
      .map(name => objectOf(this.ctx, name))
      .filter(object => object !== undefined && object.classified !== 'entity') as ObjectType[]
  }

  /** `true` when a type holds the object, directly or through another type. */
  private reaches(type: TypeRef, name: string, seen = new Set<string>()): boolean {
    return this.held(type).some(object => {
      if (object.name === name) return true
      if (seen.has(object.name)) return false
      seen.add(object.name)
      return object.fields.some(field => this.reaches(field.type, name, seen))
    })
  }

  /** An object that a form can edit: it is not an entity, and it has a property to edit. */
  private editable(name: string): ObjectType | undefined {
    const object = objectOf(this.ctx, name)
    if (!object || object.classified === 'entity') return undefined
    return this.formType(object).properties.length > 0 ? object : undefined
  }

  private unionEdit(union: UnionType): Edit {
    const members = Object.values(union.members).map(name => this.editable(name))
    if (members.length < 2 || members.some(is.undefined)) return { kind: 'open' }
    return { kind: 'union', of: union, members: members as ObjectType[] }
  }

  private listEdit(of: TypeRef): Edit {
    const members = enumOf(this.ctx, of)
    if (members) return { kind: 'enum', of: members, list: true }
    const object = of.kind === 'ref' ? this.editable(of.name) : undefined
    return object ? { kind: 'list', of: object } : { kind: 'open' }
  }

  /** The edit of a property that does not come from its type, or `undefined`. */
  private fixedEdit(owner: string, field: Field): Edit | undefined {
    if (field.constant) return { kind: 'constant', value: field.constant }
    // A path of Formwright has a dot between names, and a template cannot name each key.
    if (!/^[\w$-]+$/.test(field.name) || field.relation) return { kind: 'open' }
    if (this.reaches(field.type, owner)) return { kind: 'open' }
    return field.schema ? { kind: 'schema', schema: field.schema as Json } : undefined
  }

  private typeEdit(type: TypeRef): Edit {
    if (type.kind === 'array') return this.listEdit(type.of)
    if (type.kind === 'scalar') return scalarEdit(type)
    const target = this.ctx.contract.types.get(type.name)
    if (target?.kind === 'enum') return { kind: 'enum', of: target, list: false }
    if (target?.kind === 'union') return this.unionEdit(target)
    const object = this.editable(type.name)
    return object ? { kind: 'object', of: object } : { kind: 'open' }
  }

  private formType(object: ObjectType): FormType {
    const known = this.formTypes.get(object.name)
    if (known) return known
    const entity = object.classified === 'entity'
    const properties = object.fields
      .filter(field => field.constant || !field.readOnly)
      .filter(field => !(entity && field.name === ID))
      .map(field => ({
        field,
        edit: this.fixedEdit(object.name, field) ?? this.typeEdit(field.type),
      }))
    const parts = (object.logic ?? []) as readonly Json[]
    const logic = parts.filter(part => !isCheck(part))
    const touched = new Set(logic.flatMap(touchedBy))
    const own = new Set(object.fields.map(field => field.name))
    const type: FormType = {
      object,
      properties,
      logic,
      checks: parts.filter(isCheck),
      touched,
      extra: [...touched].filter(name => !own.has(name)),
    }
    this.formTypes.set(object.name, type)
    return type
  }

  /** The input types: what a request sends. A JSON Schema has no requests: its root type. */
  private inputs(): ObjectType[] {
    const { contract } = this.ctx
    const objects = objectsOf(contract)
    if (contract.kind === 'graphql') return objects.filter(object => object.hints.input)
    if (contract.kind === 'json-schema') {
      const root = [...contract.types.values()].find(
        type => type.source.file === contract.file && type.source.pointer === '',
      )
      const roots =
        root && root.kind !== 'enum' ? this.bodies({ kind: 'ref', name: root.name }) : []
      return roots.length > 0 ? roots : objects
    }
    const bodies = contract.operations.flatMap(op =>
      op.requestBody ? this.bodies(op.requestBody) : [],
    )
    return [...new Set(bodies)]
  }

  /** The objects of a request body: an object, each member of a union, or the items of a list. */
  private bodies(type: TypeRef): ObjectType[] {
    if (type.kind === 'array') return this.bodies(type.of)
    if (type.kind !== 'ref') return []
    const target = this.ctx.contract.types.get(type.name)
    if (target?.kind === 'object') return [target]
    if (target?.kind !== 'union') return []
    return Object.values(target.members).flatMap(name => objectOf(this.ctx, name) ?? [])
  }

  // ---- the schema --------------------------------------------------------------------

  /** Writes a constant one time, and gives its name. */
  private constant(id: string, name: string, doc: string, value: () => unknown): Code {
    let known = this.constants.get(id)
    if (!known) {
      // First the value: it can write the constants that it names.
      const content = value()
      known = this.names.take(name)
      this.constants.set(id, known)
      const head = `const ${known} = `
      this.body.push(`/** ${doc} */\n${head}${pretty(content, '', head.length)}`)
    }
    return new Code(known)
  }

  private propertySchema({ field, edit }: Property): Json {
    switch (edit.kind) {
      case 'object':
        return withText(this.objectSchema(edit.of), textOf(field))
      case 'list':
        return {
          type: 'array',
          items: this.objectSchema(edit.of),
          ...field.rules,
          ...textOf(field),
        }
      case 'union':
        return { ...textOf(field), oneOf: this.unionSchemas(edit.of) }
      case 'schema':
        return { ...edit.schema, ...textOf(field) }
      default:
        return plainSchema(field, edit)
    }
  }

  /** The branches of a union. Each one has its title and the constant that selects it. */
  private unionSchemas(union: UnionType): Json[] {
    return Object.entries(union.members).map(([value, name]) => ({
      title: sentence(name),
      allOf: [this.objectSchema(objectOf(this.ctx, name)!)],
      properties: { [union.discriminator]: { const: value } },
      required: [union.discriminator],
    }))
  }

  /** The keywords `properties` and `required` of some properties. An open property has no rule. */
  private shape(properties: readonly Property[]): Json {
    const known = properties.filter(({ edit }) => edit.kind !== 'open')
    const required = known.filter(({ field }) => !field.optional).map(({ field }) => field.name)
    return {
      type: 'object',
      properties: Object.fromEntries(known.map(p => [p.field.name, this.propertySchema(p)])),
      ...(required.length > 0 ? { required } : {}),
    }
  }

  /** The schema of the logic of an object: the properties that it touches, and the logic. */
  private logicPart(type: FormType): Code | undefined {
    if (type.logic.length === 0) return undefined
    const { name } = type.object
    const touched = type.properties.filter(({ field }) => type.touched.has(field.name))
    return this.constant(
      `${name}#logic`,
      `${camel(name)}Logic`,
      `The part of ${name} with logic: \`<SchemaFields>\` renders it.`,
      () => ({ ...this.shape(touched), allOf: type.logic }),
    )
  }

  /** The schema of a property that is a union or a choice with no discriminator. */
  private choicePart(type: FormType, property: Property): Code {
    const { name } = type.object
    return this.constant(
      `${name}.${property.field.name}`,
      `${camel(name)}${pascal(property.field.name)}`,
      `The choice ${comment(`${name}.${property.field.name}`)}: \`<SchemaFields>\` renders it.`,
      () => this.shape([property]),
    )
  }

  private objectSchema(object: ObjectType): Code {
    const type = this.formType(object)
    return this.constant(
      object.name,
      `${camel(object.name)}Schema`,
      `The rules of ${object.name}.`,
      () => {
        const own = type.properties.filter(p => partOf(type, p) === 'field')
        const choices = type.properties.filter(p => partOf(type, p) === 'choice')
        const logic = this.logicPart(type)
        const parts = [
          ...choices.map(p => this.choicePart(type, p)),
          ...(logic ? [logic] : []),
          ...type.checks,
        ]
        return { ...this.shape(own), ...(parts.length > 0 ? { allOf: parts } : {}) }
      },
    )
  }

  // ---- the model ---------------------------------------------------------------------

  /** The interface and the factory of one type, after the types that it names. */
  private model(type: FormType): void {
    const { object } = type
    const id = `${object.name}#model`
    if (this.constants.has(id)) return
    this.constants.set(id, modelName(object))
    for (const { edit } of type.properties) {
      if (edit.kind === 'object' || edit.kind === 'list') this.model(this.formType(edit.of))
      if (edit.kind === 'union') edit.members.forEach(member => this.model(this.formType(member)))
    }
    const lines = type.properties.map(property => {
      const { field, edit } = property
      // A nested form and a list need a value to edit.
      const mark = isContainer(edit) && partOf(type, property) === 'field' ? '' : '?'
      return `  ${key(field.name)}${mark}: ${modelType(edit)}`
    })
    this.body.push(
      [
        `/** The JSON of ${object.name} in a form. A cleared number or choice is \`null\`. */`,
        `export interface ${modelName(object)} {`,
        ...(object.classified === 'entity' ? ['  readonly id?: string'] : []),
        ...lines,
        ...type.extra.map(name => `  ${key(name)}?: unknown`),
        '}',
      ].join('\n'),
      this.factory(type),
    )
  }

  /** The start value of a property, or `undefined` when it starts with no value. */
  private startValue(type: FormType, property: Property): unknown {
    const { field, edit } = property
    if (edit.kind === 'constant') return field.optional ? undefined : edit.value
    if (!isContainer(edit)) return plainStart(field, edit)
    return partOf(type, property) === 'field' ? containerStart(edit) : undefined
  }

  private factory(type: FormType): string {
    const { object } = type
    const values = type.properties
      .map(property => [property.field.name, this.startValue(type, property)] as const)
      .filter(([, value]) => !is.undefined(value))
    const head = `export const ${factoryName(object)} = (): ${modelName(object)} => (`
    return [
      `/** A new ${object.name} for a form: the defaults, and a value for each nested form and list. */`,
      `${head}${pretty(Object.fromEntries(values), '', head.length + 1)})`,
    ].join('\n')
  }

  // ---- the template ------------------------------------------------------------------

  private options(type: EnumType): string {
    const { text } = this.constant(
      `${type.name}#options`,
      `${camel(type.name)}Options`,
      `The choices of ${type.name}.`,
      () => type.members.map(({ name, value }) => ({ value, label: choiceLabel(name, value) })),
    )
    return text
  }

  private enumControl(field: Field, edit: EditOf<'enum'>): string[] {
    const few = edit.of.members.length <= RADIO_LIMIT && !field.nullable
    const name = edit.list ? 'checkbox-group' : few ? 'radio' : 'select'
    return [`@control="${name}"`, `@options={{${this.options(edit.of)}}}`, '@storeKey={{true}}']
  }

  /** The control of a field and the arguments of that control. */
  private control(field: Field, edit: Edit): string[] {
    if (edit.kind === 'enum') return this.enumControl(field, edit)
    if (edit.kind !== 'leaf') return []
    if (edit.json === 'boolean') return ['@control="checkbox"']
    return edit.json === 'string' ? textControl(field, edit.format) : numberControl(field)
  }

  private fieldTag(form: string, indent: string, { field, edit }: Property): string[] {
    // The required mark of a checkbox means "must be on", which the contract does not say.
    const isCheckbox = edit.kind === 'leaf' && edit.json === 'boolean'
    const isRequired = !field.optional && !field.nullable && !isCheckbox
    return tag(
      indent,
      `${form}.Field`,
      [
        `@for="${field.name}"`,
        ...this.control(field, edit),
        `@label=${attribute(labelOf(field))}`,
        ...(field.description ? [`@hint=${attribute(field.description)}`] : []),
        ...(isRequired ? ['@required={{true}}'] : []),
      ],
      '/>',
    )
  }

  /** A nested form over the object of one property. */
  private nestedForm(
    form: string,
    indent: string,
    field: Field,
    content: (form: string, indent: string) => string[],
  ): string[] {
    const inner = nextForm(form)
    return [
      ...tag(
        indent,
        `${form}.Form`,
        [
          `@model={{${form}.state.model.${field.name}}}`,
          `@name="${field.name}"`,
          `@scope="${field.name}"`,
          `@legend=${attribute(labelOf(field))}`,
          `as |${inner}|`,
        ],
        '>',
      ),
      ...content(inner, `${indent}  `),
      `${indent}</${form}.Form>`,
    ]
  }

  private list(form: string, indent: string, field: Field, of: ObjectType): string[] {
    const item = nextForm(form)
    const list = item.replace('f', 'l')
    const args = [
      `@for="${field.name}"`,
      `@legend=${attribute(labelOf(field))}`,
      `@add={{${factoryName(of)}}}`,
      `as |${list}|`,
    ]
    return [
      ...tag(indent, `${form}.List`, args, '>'),
      `${indent}  <${list}.Item as |${item}|>`,
      ...this.fields(this.formType(of), item, `${indent}    `),
      `${indent}    <${item}.MoveUp />`,
      `${indent}    <${item}.MoveDown />`,
      `${indent}    <${item}.Remove />`,
      `${indent}  </${list}.Item>`,
      `${indent}  <${list}.Add />`,
      `${indent}  <${list}.Errors />`,
      `${indent}</${form}.List>`,
    ]
  }

  private moneyFields(form: string, indent: string, amount: LeafType): string[] {
    const control = amount === 'string' ? '' : ' @control="number"'
    return [
      `${indent}<${form}.Field @for="amount"${control} @label="Amount" @required={{true}} />`,
      `${indent}<${form}.Field @for="currency" @label="Currency" @required={{true}} />`,
    ]
  }

  private schemaFields(form: string, indent: string, schema: Code): string {
    this.imports.value('@ember-formwright/json-schema', 'SchemaFields')
    return `${indent}<SchemaFields @form={{${form}}} @schema={{${schema.text}}} />`
  }

  private property(type: FormType, property: Property, form: string, indent: string): string[] {
    const { field, edit } = property
    switch (edit.kind) {
      case 'object':
        return this.nestedForm(form, indent, field, (inner, deeper) =>
          this.fields(this.formType(edit.of), inner, deeper),
        )
      case 'money':
        return this.nestedForm(form, indent, field, (inner, deeper) =>
          this.moneyFields(inner, deeper, edit.amount),
        )
      case 'list':
        return this.list(form, indent, field, edit.of)
      default:
        return this.flatProperty(type, property, form, indent)
    }
  }

  /** A property with no nested form and no list. */
  private flatProperty(type: FormType, property: Property, form: string, indent: string): string[] {
    switch (property.edit.kind) {
      case 'constant':
      case 'open':
        return []
      case 'union':
      case 'schema':
        return [this.schemaFields(form, indent, this.choicePart(type, property))]
      default:
        return this.fieldTag(form, indent, property)
    }
  }

  /** The fields of an object. The part with logic is at the place of its first property. */
  private fields(type: FormType, form: string, indent: string): string[] {
    const part = this.logicPart(type)
    const logic = part ? [this.schemaFields(form, indent, part)] : []
    const first = type.properties.findIndex(p => partOf(type, p) === 'logic')
    const lines = type.properties.flatMap((property, i) => {
      if (partOf(type, property) !== 'logic') return this.property(type, property, form, indent)
      return i === first ? logic : []
    })
    return first === -1 ? [...lines, ...logic] : lines
  }

  private component(object: ObjectType): void {
    const type = this.formType(object)
    this.model(type)
    const schema = this.objectSchema(object)
    const fields = this.fields(type, 'f', '      ')
    this.body.push(signatureSource(object), componentSource(object, schema, fields))
  }

  // ---- the module --------------------------------------------------------------------

  /** Reports what the forms do not show: each open property, and each `oneOf` on an object. */
  private report(): void {
    const warn = this.ctx.warn ?? (() => {})
    for (const type of this.formTypes.values()) {
      if (!this.constants.has(`${type.object.name}#model`)) continue
      const { name } = type.object
      const open = type.properties.filter(p => p.edit.kind === 'open').map(p => `"${p.field.name}"`)
      if (open.length > 0) {
        const last = open.pop()!
        const list = open.length > 0 ? `${open.join(', ')} and ${last}` : last
        warn(`${name}: the form has no field for ${list}; give one in the block of the form`)
      }
      if (type.checks.length > 0) {
        warn(
          `${name}: the oneOf or anyOf next to its properties only validates the form; it adds no field`,
        )
      }
    }
  }

  write(): string | undefined {
    const warn = this.ctx.warn ?? (() => {})
    const inputs = this.inputs().filter(object => this.formType(object).properties.length > 0)
    if (inputs.length === 0) {
      warn('the contract has no input type, so formwright-forms writes no file')
      return undefined
    }
    this.imports.default('@glimmer/component', 'Component')
    this.imports.value('@ember-formwright/ember', 'Form', 'pojoAdapter')
    this.imports.type('@ember-formwright/ember', 'FormSignature')
    this.imports.value('@ember-formwright/json-schema', 'jsonSchema')
    this.body.push(FORM_ARGS)
    inputs.forEach(object => this.component(object))
    this.report()
    return module(this.ctx.contract.file, this.imports, this.body)
  }
}

const modelName = (object: ObjectType) => `${object.name}FormModel`
const factoryName = (object: ObjectType) => `${camel(object.name)}FormModel`

/** The name of the block parameter of a form in `form`: `f`, `f2`, `f3`. */
const nextForm = (form: string) => `f${Number(form.slice(1) || 1) + 1}`

/** `true` for a property that a nested form or a list edits. */
function isContainer(edit: Edit): edit is ContainerEdit {
  return ['object', 'list', 'money'].includes(edit.kind)
}

/** The part of a form that renders a property. */
function partOf(type: FormType, { field, edit }: Property): 'field' | 'choice' | 'logic' {
  if (type.touched.has(field.name)) return 'logic'
  return edit.kind === 'union' || edit.kind === 'schema' ? 'choice' : 'field'
}

/** `true` when the default of the contract has the type of the field. */
function isStart(edit: Edit, value: unknown): boolean {
  if (edit.kind === 'enum') {
    const values = edit.of.members.map(member => member.value)
    const isMember = (item: unknown) => is.string(item) && values.includes(item)
    return edit.list ? is.array(value) && value.every(isMember) : isMember(value)
  }
  if (edit.kind !== 'leaf') return false
  if (edit.json === 'string') return is.string(value)
  return edit.json === 'boolean' ? is.boolean(value) : is.number(value)
}

/** The forms module, or `undefined` when the contract has no input type. */
export function emitForms(ctx: Context): string | undefined {
  return new FormWriter(ctx).write()
}
