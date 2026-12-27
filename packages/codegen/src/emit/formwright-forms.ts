// The Formwright form emitter: one Glimmer form for each input type, over the JSON of the request.
//
// Each property gets a typed `<f.Field>`, a nested form or a list. A part of the schema with logic
// (a union, or if, then and else) goes to `<SchemaFields>` as a schema: that component has the
// logic, and the generated file does not repeat it. The same schema validates the form.
import is from '@sindresorhus/is'

import {
  objectsOf,
  type Field,
  type FormFacts,
  type MergedRules,
  type ObjectType,
  type ScalarType,
  type TypeRef,
  type UnionType,
} from '../ir.js'
import { camel, key, pascal } from '../names.js'
import { withReadable } from '../patterns.js'
import { alsoOf, decimalsOf } from '../read/form-rules.js'
import { enumOf, objectOf, type Context } from './context.js'
import { allowedEdit, enumChoice, sentence, type ChoiceEdit } from './form-choices.js'
import {
  CLEAR_HELPERS,
  CLEAR_SOURCE,
  isRawCleared,
  RADIO_LIMIT,
  refusesCleared,
} from './form-cleared.js'
import {
  FILL_SOURCE,
  GROUP_HELPERS,
  groupSource,
  hasNullBranch,
  hasRaw,
  isRawFieldless,
  isRawGroup,
  isRawObject,
  isRawTick,
  LIST_IN,
  LIST_OF,
  PLAIN_FILL_SOURCE,
  rawNames,
  type RawTest,
} from './form-groups.js'
import { attribute, Code, pretty, tag } from './pretty.js'
import { comment, Imports, literal, module } from './source.js'
import { ID } from './warp-drive.js'

type Json = Record<string, unknown>
type LeafType = 'string' | 'number' | 'integer' | 'boolean'

/** How a form edits one property. `open` has no control: the app gives one in the block. */
type Edit =
  | { readonly kind: 'constant'; readonly value: unknown }
  | LeafEdit
  | ChoiceEdit
  | { readonly kind: 'money'; readonly amount: LeafType }
  | { readonly kind: 'object'; readonly of: ObjectType }
  | { readonly kind: 'list'; readonly of: ObjectType }
  | { readonly kind: 'union'; readonly of: UnionType; readonly members: readonly ObjectType[] }
  | { readonly kind: 'schema'; readonly schema: Json }
  | { readonly kind: 'open' }

/** One value with a native control. `mustBeOn` is for a checkbox that has only `true`. */
interface LeafEdit {
  readonly kind: 'leaf'
  readonly json: LeafType
  readonly format?: string
  readonly mustBeOn?: boolean
}

/** The edits of some kinds. */
type EditOf<K extends Edit['kind']> = Extract<Edit, { readonly kind: K }>
/** An edit of one value, and not of an object, a list or a part with logic. */
type PlainEdit = EditOf<'constant' | 'leaf' | 'enum' | 'money' | 'open'>
/** An edit in a nested form or in a list. */
type ContainerEdit = EditOf<'object' | 'list' | 'money'>

/** A place in the template: the block parameter of the form there, and the indent. */
interface Place {
  readonly form: string
  readonly indent: string
  /** `true` in a group that can be empty: no field in it is always required. */
  readonly canBeEmpty: boolean
  /** `true` in a list row: no argument of the template gives its model. */
  readonly isRow?: boolean
}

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

/** The function that validates a form: the one of Formwright, or a helper of the module. */
type Validator = 'jsonSchema' | 'clearedSchema' | 'groupedSchema'

/** What a form gives to the Formwright `<Form>`. */
interface Runtime {
  readonly model: string
  readonly validator: Validator
  readonly adapter: 'pojoAdapter' | 'tickAdapter'
}

/** What makes a form need a helper: a property of a type, or one in a schema of the contract. */
interface Need {
  readonly helper: Validator | 'tickAdapter'
  readonly property: (property: Property) => boolean
  readonly raw: RawTest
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

/** A longer text renders as a textarea, as in `<SchemaForm>`. */
const INPUT_LIMIT = 200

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

/** The edit of a schema that `<SchemaFields>` renders. */
const rawEdit = (schema: Json): Edit =>
  hasNullBranch(schema) ? { kind: 'open' } : { kind: 'schema', schema }

/** How a form edits a value that is not an object, an enum or a list of the contract. */
function scalarEdit(type: ScalarType): Edit {
  const schema = type.schema as Json | undefined
  if (schema && isCheck(schema)) return rawEdit(schema)
  if (type.codec?.name !== 'money') return leafEdit(type.json, type.codec?.name)
  const amount = amountOf(type.codec.options, schema)
  return amount ? { kind: 'money', amount } : { kind: 'open' }
}

/** The allowed values that a form knows for a choice. */
const allowedOf = (form: FormFacts, { list }: ChoiceEdit) =>
  list ? form.allowedItems : form.allowed

/** An edit with the type and the format that all the schemas of the value give. */
function mergedEdit(edit: Edit, { json, formats, isPossible }: MergedRules): Edit {
  if (edit.kind === 'constant' || edit.kind === 'schema') return edit
  if (!isPossible) return { kind: 'open' }
  if (edit.kind !== 'leaf') return edit
  const format = edit.format ?? formats[0]
  return { ...edit, ...(json ? { json } : {}), ...(format ? { format } : {}) }
}

/** A property with what only a form reads: `null` and the rules behind a `$ref` or an `anyOf`. */
function readFacts(field: Field, edit: Edit): Property {
  const { form } = field
  if (!form) return { field, edit }
  const { nullable, merged } = form
  if (!merged) return { field: { ...field, nullable }, edit }
  const { rules } = merged
  return { field: { ...field, nullable, rules }, edit: mergedEdit(edit, merged) }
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
const typed = (field: Pick<Field, 'nullable'>, type: string) =>
  field.nullable ? [type, 'null'] : type

/** The rules of a value that have no keyword of their own: a second `pattern` or `format`. */
function moreOf({ form }: Field, format?: string): Json {
  const { formats = [], more = [] } = form?.merged ?? {}
  const others = formats.filter(name => name !== format).map(name => ({ format: name }))
  return alsoOf([...more, ...others])
}

/** The rule of a checkbox that must be on. */
function onRule(field: Field): Json {
  return field.nullable ? { enum: [true, null] } : { const: true }
}

function leafSchema(field: Field, { json, format, mustBeOn }: LeafEdit): Json {
  return {
    type: typed(field, json),
    ...(format ? { format } : {}),
    ...(mustBeOn ? onRule(field) : {}),
    ...field.rules,
    ...moreOf(field, format),
    ...textOf(field),
  }
}

function enumSchema(field: Field, edit: ChoiceEdit): Json {
  const values: unknown[] = edit.choices.map(choice => choice.value)
  if (edit.list) {
    const items = {
      ...(edit.text ? { type: 'string' } : {}),
      enum: edit.nullItem ? [...values, null] : values,
    }
    return { type: typed(field, 'array'), items, ...field.rules, ...textOf(field) }
  }
  return {
    ...(edit.text ? { type: typed(field, 'string') } : {}),
    enum: field.nullable ? [...values, null] : values,
    ...moreOf(field),
    ...textOf(field),
  }
}

/** The schema of a property that names no constant of the module. */
function plainSchema(field: Field, edit: PlainEdit): Json {
  switch (edit.kind) {
    case 'constant':
      return { const: edit.value, ...moreOf(field) }
    case 'leaf':
      return leafSchema(field, edit)
    case 'enum':
      return enumSchema(field, edit)
    case 'money':
      return {
        type: typed(field, 'object'),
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

function enumModel(edit: ChoiceEdit): string {
  const values = edit.choices.map(choice => literal(choice.value)).join(' | ')
  if (!edit.list) return `${values} | null`
  return `(${values}${edit.nullItem ? ' | null' : ''})[] | null`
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

/** The TypeScript type of a nested form, a list or a union, with no `null`. */
function partModel(edit: EditOf<'object' | 'list' | 'money' | 'union'>): string {
  switch (edit.kind) {
    case 'object':
      return modelName(edit.of)
    case 'list':
      return `${modelName(edit.of)}[]`
    case 'union':
      return edit.members.map(modelName).join(' | ')
    case 'money':
      return plainModel(edit)
  }
}

/** The TypeScript type of a property in the model of a form. */
function modelType({ field, edit }: Property): string {
  if (!isContainer(edit) && edit.kind !== 'union') return plainModel(edit)
  return field.nullable ? `${partModel(edit)} | null` : partModel(edit)
}

/** The start value of a nested form or a list. */
function containerStart(property: Property, edit: ContainerEdit): unknown {
  if (edit.kind === 'list') return []
  // The form makes the object of a group that can be empty.
  if (isEmptyGroup(property)) return property.field.optional ? undefined : null
  return edit.kind === 'object' ? new Code(`${factoryName(edit.of)}()`) : {}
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

/** The most digits after the point that `toFixed` writes. */
const MOST_DECIMALS = 100

/** A number with no exponent: a template cannot read `1e-7`. None for a very small number. */
function decimal(value: unknown): string[] {
  if (!is.number(value)) return []
  if (Math.abs(value) >= 1) return [is.integer(value) ? String(BigInt(value)) : String(value)]
  const decimals = decimalsOf(value)
  return decimals > MOST_DECIMALS ? [] : [value.toFixed(decimals)]
}

function numberControl(field: Field): string[] {
  const { minimum, maximum, multipleOf } = field.rules ?? {}
  const limits = { min: minimum, max: maximum, step: multipleOf }
  return [
    '@control="number"',
    ...Object.entries(limits).flatMap(([name, limit]) =>
      decimal(limit).map(text => `@${name}={{${text}}}`),
    ),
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
const templateStart = (model: string, adapter: string, onSubmit: string): readonly string[] => [
  '  <template>',
  '    <Form',
  `      @model={{${model}}}`,
  '      @name={{@name}}',
  `      @adapter={{${adapter}}}`,
  '      @validator={{this.validator}}',
  `      @onSubmit={{${onSubmit}}}`,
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

/** A helper of the module gives `@onSubmit` its JSON. */
function componentSource(
  object: ObjectType,
  schema: Code,
  fields: readonly string[],
  { model, validator, adapter }: Runtime,
): string {
  const { name } = object
  const save = validator === 'jsonSchema' ? '@onSubmit' : 'this.validator.saver @onSubmit'
  return [
    '/**',
    ` * A form for the JSON of ${name}. A block goes in place of the submit button: use it for more`,
    ' * fields, or for your own buttons.',
    ' */',
    `export class ${name}Form extends Component<${name}FormSignature> {`,
    `  validator = ${validator}<${modelName(object)}>(${schema.text}, { context: this })`,
    '',
    ...templateStart(model, adapter, save),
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
  /** The names of the properties with a `pattern` in a part with logic that a form cannot check. */
  private readonly unreadable = new Map<string, Set<string>>()
  /** What `needs` found for each type and helper. */
  private readonly found = new Map<string, boolean>()
  /** The constant of the schema of each type, the choices of each enum and each part. */
  private readonly constants = new Map<string, string>()
  private readonly body: string[] = []
  /** The helper of the module. It has one: the helper of a group also reads a cleared value. */
  private helper: Validator = 'clearedSchema'
  /** `true` while the fields of a form with a group that can be empty are written. */
  private isGrouped = false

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
    if (members) return enumChoice(members, true)
    const object = of.kind === 'ref' ? this.editable(of.name) : undefined
    return object ? { kind: 'list', of: object } : { kind: 'open' }
  }

  /** The edit of a property that does not come from its type, or `undefined`. */
  private fixedEdit(owner: string, field: Field): Edit | undefined {
    const { type, form } = field
    // With more than one schema, or with `null`, the allowed values say how the form edits it.
    if (field.constant && !form?.merged && !form?.nullable)
      return { kind: 'constant', value: field.constant }
    const allowed = allowedEdit(
      owner,
      field,
      enumOf(this.ctx, type.kind === 'array' ? type.of : type),
    )
    if (allowed?.kind === 'constant') return allowed
    // A path of Formwright has a dot between names, and a template cannot name each key.
    if (!/^[\w$-]+$/.test(field.name) || field.relation) return { kind: 'open' }
    if (this.reaches(type, owner)) return { kind: 'open' }
    return field.schema ? rawEdit(field.schema as Json) : allowed
  }

  /** A schema of the contract with no pattern that stops the validator of the form. */
  private readable(owner: string, schema: Readonly<Json>, name = ''): Json {
    const names = this.unreadable.get(owner) ?? new Set()
    this.unreadable.set(owner, names)
    return withReadable(schema, name, lost => names.add(lost))
  }

  /** A property with its edit. The form reads more of a field than the other targets. */
  private propertyOf(owner: string, field: Field): Property {
    const found = this.fixedEdit(owner, field) ?? this.valueEdit(field)
    const edit: Edit =
      found.kind === 'schema'
        ? { ...found, schema: this.readable(owner, found.schema, field.name) }
        : found
    const property = readFacts(field, edit)
    // Each object has a value for `constructor`, so a form cannot see that this group is empty.
    const isHidden = field.name in Object.prototype && isLooseObject(property)
    return isHidden ? { field, edit: { kind: 'open' } } : property
  }

  /**
   * The edit of a type. The parts of an `allOf` can give a type that the field does not have. In
   * OpenAPI 3.0, the type can have an `enum` next to a `$ref`, which does not count.
   */
  private valueEdit({ type, form }: Field): Edit {
    const edit = this.typeEdit(type)
    const json = form?.merged?.json
    const hasCodec = type.kind === 'scalar' && !is.undefined(type.codec)
    const isOpen = edit.kind === 'open' || (edit.kind === 'enum' && form && !allowedOf(form, edit))
    if (!isOpen || hasCodec) return edit
    return json ? { kind: 'leaf', json } : { kind: 'open' }
  }

  private typeEdit(type: TypeRef): Edit {
    if (type.kind === 'array') return this.listEdit(type.of)
    if (type.kind === 'scalar') return scalarEdit(type)
    const target = this.ctx.contract.types.get(type.name)
    if (target?.kind === 'enum') return enumChoice(target, false)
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
      .map(field => this.propertyOf(object.name, field))
    const parts = (object.logic ?? []).map(part => this.readable(object.name, part))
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

  /** `true` when the JSON of a type can need something in place of an empty value. */
  private needs({ object, properties, logic }: FormType, need: Need): boolean {
    const id = `${need.helper} ${object.name}`
    const known = this.found.get(id)
    if (!is.undefined(known)) return known
    const own = new Set(object.fields.map(field => field.name))
    const found =
      hasRaw(logic, need.raw, own) ||
      properties.some(property => need.property(property) || this.holds(property.edit, need))
    this.found.set(id, found)
    return found
  }

  /** `true` when an object, a list or a union has a property that `needs` finds. */
  private holds(edit: Edit, need: Need): boolean {
    switch (edit.kind) {
      case 'schema':
        return hasRaw(edit.schema, need.raw)
      case 'object':
      case 'list':
        return this.needs(this.formType(edit.of), need)
      case 'union':
        return edit.members.some(member => this.needs(this.formType(member), need))
      default:
        return false
    }
  }

  /** What a form gives to Formwright. */
  private runtimeOf(type: FormType): Runtime {
    const hasTick = this.needs(type, TICK)
    const isPlain = !hasTick && !this.needs(type, GROUP) && !this.needs(type, CLEARED)
    return {
      model: this.filled('@model', type),
      validator: isPlain ? 'jsonSchema' : this.helper,
      adapter: hasTick ? 'tickAdapter' : 'pojoAdapter',
    }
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
        return withText(this.objectSchema(edit.of, field.nullable), textOf(field))
      case 'list':
        return {
          type: typed(field, 'array'),
          items: this.objectSchema(edit.of),
          ...field.rules,
          ...textOf(field),
        }
      case 'union':
        return this.unionSchema(field, edit.of)
      case 'schema':
        return { ...edit.schema, ...textOf(field) }
      default:
        return plainSchema(field, edit)
    }
  }

  /**
   * A union: each branch has its title and the constant that selects it. When the union can be
   * `null`, each branch accepts `null`: `<SchemaFields>` renders no choice with a `null` branch.
   */
  private unionSchema(field: Field, union: UnionType): Json {
    const branches = Object.entries(union.members).map(([value, name]) => ({
      title: sentence(name),
      allOf: [this.objectSchema(objectOf(this.ctx, name)!, field.nullable)],
      properties: { [union.discriminator]: { const: value } },
      required: [union.discriminator],
    }))
    if (!field.nullable) return { ...textOf(field), oneOf: branches }
    return { type: typed(field, 'object'), ...textOf(field), anyOf: branches }
  }

  /** The keywords `properties` and `required` of some properties. An open property has no rule. */
  private shape(properties: readonly Property[], nullable = false): Json {
    const known = properties.filter(({ edit }) => edit.kind !== 'open')
    const required = known.filter(({ field }) => !field.optional).map(({ field }) => field.name)
    return {
      type: typed({ nullable }, 'object'),
      properties: Object.fromEntries(known.map(p => [p.field.name, this.propertySchema(p)])),
      ...(required.length > 0 ? { required } : {}),
    }
  }

  /** The properties that the logic of an object touches, and the logic. */
  private logicSchema(type: FormType, nullable = false): Json {
    const touched = type.properties.filter(({ field }) => type.touched.has(field.name))
    return { ...this.shape(touched, nullable), allOf: type.logic }
  }

  /** The schema of the logic of an object. */
  private logicPart(type: FormType): Code | undefined {
    if (type.logic.length === 0) return undefined
    const { name } = type.object
    return this.constant(
      `${name}#logic`,
      `${camel(name)}Logic`,
      `The part of ${name} with logic: \`<SchemaFields>\` renders it.`,
      () => this.logicSchema(type),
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

  /** The rules of an object, or the rules of an object that can be `null`. */
  private objectSchema(object: ObjectType, nullable = false): Code {
    const type = this.formType(object)
    const name = camel(object.name)
    if (!nullable) {
      const doc = `The rules of ${object.name}.`
      return this.constant(object.name, `${name}Schema`, doc, () => this.rules(type, false))
    }
    const doc = `The rules of ${object.name}, or \`null\`.`
    const id = `${object.name}#null`
    return this.constant(id, `${name}OrNullSchema`, doc, () => this.rules(type, true))
  }

  private rules(type: FormType, nullable: boolean): Json {
    const own = type.properties.filter(p => partOf(type, p) === 'field')
    const parts = nullable ? this.nullParts(type) : this.parts(type)
    return { ...this.shape(own, nullable), ...(parts.length > 0 ? { allOf: parts } : {}) }
  }

  /** The parts of the rules of an object that are not one schema for each property. */
  private parts(type: FormType): unknown[] {
    const choices = type.properties.filter(p => partOf(type, p) === 'choice')
    const logic = this.logicPart(type)
    return [
      ...choices.map(p => this.choicePart(type, p)),
      ...(logic ? [logic] : []),
      ...type.checks,
    ]
  }

  /** The same parts for an object that can be `null`: each one accepts `null`. */
  private nullParts(type: FormType): unknown[] {
    const choices = type.properties.filter(p => partOf(type, p) === 'choice')
    return [
      ...choices.map(p => this.shape([p], true)),
      ...(type.logic.length > 0 ? [this.logicSchema(type, true)] : []),
      ...type.checks.map(check => ({ if: { type: 'object' }, then: check })),
    ]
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
      // A list, and a nested form that is always there, need a value to edit.
      const mark = needsValue(type, property) ? '' : '?'
      return `  ${key(property.field.name)}${mark}: ${modelType(property)}`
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
    return partOf(type, property) === 'field' ? containerStart(property, edit) : undefined
  }

  private factory(type: FormType): string {
    const { object } = type
    const values = type.properties
      .map(property => [property.field.name, this.startValue(type, property)] as const)
      .filter(([, value]) => !is.undefined(value))
    const head = `export const ${factoryName(object)} = (): ${modelName(object)} => (`
    return [
      ...factoryDoc(type),
      `${head}${pretty(Object.fromEntries(values), '', head.length + 1)})`,
    ].join('\n')
  }

  // ---- the template ------------------------------------------------------------------

  private options({ name, choices, text }: ChoiceEdit): string {
    // Two properties of one type can have the same name and other values.
    const id = `${name}#options${text ? '' : JSON.stringify(choices)}`
    const doc = `The choices of ${name}.`
    return this.constant(id, `${camel(name)}Options`, doc, () => choices).text
  }

  private enumControl(field: Field, edit: ChoiceEdit, place: Place): string[] {
    // A person cannot clear a group of radio buttons.
    const canClear = field.nullable || place.canBeEmpty
    const few = edit.choices.length <= RADIO_LIMIT && !canClear
    const name = edit.list ? 'checkbox-group' : few ? 'radio' : 'select'
    return [`@control="${name}"`, `@options={{${this.options(edit)}}}`, '@storeKey={{true}}']
  }

  /** The control of a field and the arguments of that control. */
  private control({ field, edit }: Property, place: Place): string[] {
    if (edit.kind === 'enum') return this.enumControl(field, edit, place)
    if (edit.kind !== 'leaf') return []
    if (edit.json === 'boolean') return ['@control="checkbox"']
    return edit.json === 'string' ? textControl(field, edit.format) : numberControl(field)
  }

  private fieldTag(property: Property, place: Place): string[] {
    const { field } = property
    return tag(
      place.indent,
      `${place.form}.Field`,
      [
        `@for="${field.name}"`,
        ...this.control(property, place),
        `@label=${attribute(labelOf(field))}`,
        ...(field.description ? [`@hint=${attribute(field.description)}`] : []),
        ...(isMarked(property) && !place.canBeEmpty ? ['@required={{true}}'] : []),
      ],
      '/>',
    )
  }

  /** The model of a nested form. The form makes the object of a group that can be empty. */
  private groupModel(place: Place, { field, edit }: Property): string {
    const model = `${place.form}.state.model`
    if (edit.kind !== 'object') {
      if (!place.canBeEmpty) return `${model}.${field.name}`
      const { text: make } = this.newMoney()
      return `groupOf ${model} "${field.name}" ${make} ${this.moneyNames().text}`
    }
    const { text: schema } = this.objectSchema(edit.of, field.nullable)
    const group = place.canBeEmpty
      ? `groupOf ${model} "${field.name}" ${factoryName(edit.of)} ${schema}`
      : `${model}.${field.name}`
    return this.filled(group, this.formType(edit.of))
  }

  private moneyNames(): Code {
    const doc = 'The names of a money value.'
    const value = { properties: { amount: {}, currency: {} } }
    return this.constant('#moneyNames', 'moneyNames', doc, () => value)
  }

  private newMoney(): Code {
    const doc = 'A new money value for a form: it is empty.'
    return this.constant('#money', 'newMoney', doc, () => new Code('() => ({})'))
  }

  /** A nested form over the object of one property. */
  private nestedForm(
    place: Place,
    property: Property,
    content: (place: Place) => string[],
  ): string[] {
    const { form, indent } = place
    const { name } = property.field
    const canBeEmpty = place.canBeEmpty || isEmptyGroup(property)
    const inner: Place = { form: nextForm(form), indent: `${indent}  `, canBeEmpty }
    return [
      ...tag(
        indent,
        `${form}.Form`,
        [
          `@model={{${this.groupModel({ ...place, canBeEmpty }, property)}}}`,
          `@name="${name}"`,
          `@scope="${name}"`,
          `@legend=${attribute(labelOf(property.field))}`,
          `as |${inner.form}|`,
        ],
        '>',
      ),
      ...content(inner),
      `${indent}</${form}.Form>`,
    ]
  }

  /** A list. The rows of a list that can be `null` get their type from `listOf`. */
  private list({ form, indent }: Place, field: Field, of: ObjectType): string[] {
    const item = nextForm(form)
    if (!field.nullable) return this.rows(`${form}.List`, { form: item, indent }, field, of)
    const list = item.replace('f', 'List')
    return [
      `${indent}{{#let (${this.listOf().text} ${form} "${field.name}") as |${list}|}}`,
      ...this.rows(list, { form: item, indent: `${indent}  ` }, field, of),
      `${indent}{{/let}}`,
    ]
  }

  private listOf(): Code {
    if (!this.constants.has('#listOf')) this.body.push(LIST_IN)
    const doc = 'The `List` of a form for a list that can be `null`: it shows no row for `null`.'
    return this.constant('#listOf', 'listOf', doc, () => new Code(LIST_OF))
  }

  private rows(
    tagName: string,
    { form: item, indent }: Pick<Place, 'form' | 'indent'>,
    field: Field,
    of: ObjectType,
  ): string[] {
    const list = item.replace('f', 'l')
    const args = [
      `@for="${field.name}"`,
      `@legend=${attribute(labelOf(field))}`,
      `@add={{${factoryName(of)}}}`,
      `as |${list}|`,
    ]
    // A person adds a row, so a row always counts.
    const row: Place = { form: item, indent: `${indent}    `, canBeEmpty: false, isRow: true }
    return [
      ...tag(indent, tagName, args, '>'),
      `${indent}  <${list}.Item as |${item}|>`,
      ...this.fields(this.formType(of), row),
      `${indent}    <${item}.MoveUp />`,
      `${indent}    <${item}.MoveDown />`,
      `${indent}    <${item}.Remove />`,
      `${indent}  </${list}.Item>`,
      `${indent}  <${list}.Add />`,
      `${indent}  <${list}.Errors />`,
      `${indent}</${tagName}>`,
    ]
  }

  private moneyFields({ form, indent, canBeEmpty }: Place, amount: LeafType): string[] {
    const control = amount === 'string' ? '' : ' @control="number"'
    const mark = canBeEmpty ? '' : ' @required={{true}}'
    return [
      `${indent}<${form}.Field @for="amount"${control} @label="Amount"${mark} />`,
      `${indent}<${form}.Field @for="currency" @label="Currency"${mark} />`,
    ]
  }

  private schemaFields(
    { form, indent, isRow }: Place,
    { text }: Code,
    hasObjects = true,
  ): string[] {
    this.imports.value('@ember-formwright/json-schema', 'SchemaFields')
    const fields = `<SchemaFields @form={{${form}}} @schema={{${text}}} />`
    // The form must know what the component adds to a row.
    if (!isRow || !this.isGrouped || !hasObjects) return [`${indent}${fields}`]
    return [
      `${indent}{{#if (${this.fill()} ${form}.state.model ${text})}}`,
      `${indent}  ${fields}`,
      `${indent}{{/if}}`,
    ]
  }

  private fill(): string {
    if (!this.constants.has('#fill')) {
      this.constants.set('#fill', 'fill')
      this.imports.value('@ember-formwright/json-schema', 'fieldsOf', 'fillContainers')
      this.body.push(this.helper === 'groupedSchema' ? FILL_SOURCE : PLAIN_FILL_SOURCE)
    }
    return 'fill'
  }

  /**
   * The model of a form, with the objects of the parts that `<SchemaFields>` renders. A new model
   * with no such object stops the page.
   */
  private filled(model: string, type: FormType): string {
    const choices = type.properties.filter(p => partOf(type, p) === 'choice')
    const logic = hasLogicObject(type) ? this.logicPart(type) : undefined
    const parts = [...choices.map(p => this.choicePart(type, p)), ...(logic ? [logic] : [])]
    if (parts.length === 0) return model
    const args = parts.map(({ text }) => text).join(' ')
    return `${this.fill()} ${model.includes(' ') ? `(${model})` : model} ${args}`
  }

  private property(type: FormType, property: Property, place: Place): string[] {
    const { field, edit } = property
    switch (edit.kind) {
      case 'object':
        return this.nestedForm(place, property, inner => this.fields(this.formType(edit.of), inner))
      case 'money':
        return this.nestedForm(place, property, inner => this.moneyFields(inner, edit.amount))
      case 'list':
        return this.list(place, field, edit.of)
      default:
        return this.flatProperty(type, property, place)
    }
  }

  /** A property with no nested form and no list. */
  private flatProperty(type: FormType, property: Property, place: Place): string[] {
    switch (property.edit.kind) {
      case 'constant':
      case 'open':
        return []
      case 'union':
      case 'schema':
        return this.schemaFields(place, this.choicePart(type, property))
      default:
        return this.fieldTag(property, place)
    }
  }

  /** The fields of an object. The part with logic is at the place of its first property. */
  private fields(type: FormType, place: Place): string[] {
    const part = this.logicPart(type)
    const logic = part ? this.schemaFields(place, part, hasLogicObject(type)) : []
    const first = type.properties.findIndex(p => partOf(type, p) === 'logic')
    const lines = type.properties.flatMap((property, i) => {
      if (partOf(type, property) !== 'logic') return this.property(type, property, place)
      return i === first ? logic : []
    })
    return first === -1 ? [...lines, ...logic] : lines
  }

  private component(object: ObjectType): void {
    const type = this.formType(object)
    this.model(type)
    const schema = this.objectSchema(object)
    const runtime = this.runtimeOf(type)
    this.isGrouped = runtime.validator === 'groupedSchema'
    const fields = this.fields(type, { form: 'f', indent: '      ', canBeEmpty: false })
    this.body.push(signatureSource(object), componentSource(object, schema, fields, runtime))
  }

  // ---- the module --------------------------------------------------------------------

  /** Reports what the forms do not show: each open property, and each `oneOf` on an object. */
  private report(): void {
    const warn = this.ctx.warn ?? (() => {})
    for (const type of this.formTypes.values()) {
      if (!this.constants.has(`${type.object.name}#model`)) continue
      const { name } = type.object
      const known = new Set(type.object.fields.map(field => field.name))
      const open = inSentence([
        ...type.properties.filter(p => p.edit.kind === 'open').map(p => p.field.name),
        ...rawNames(type.logic, isRawFieldless, known),
        ...type.properties.flatMap(({ edit }) =>
          edit.kind === 'schema' ? rawNames(edit.schema, isRawFieldless) : [],
        ),
      ])
      if (open)
        warn(`${name}: the form has no field for ${open}; give one in the block of the form`)
      const strict = namesOf(type.properties.filter(refusesNull))
      if (strict) warn(`${name}: the form does not accept null for ${strict}`)
      for (const property of type.properties) {
        const rules = inSentence(uncheckedOf(property))
        if (rules) warn(`${name}: the form does not check ${rules} of "${property.field.name}"`)
      }
      for (const lost of this.unreadable.get(name) ?? [])
        warn(`${name}: the form does not check "pattern" of "${lost}"`)
      if (type.checks.length > 0) {
        warn(
          `${name}: the oneOf or anyOf next to its properties only validates the form; it adds no field`,
        )
      }
    }
  }

  /** Writes the helper that the forms need, with its functions. */
  private helpers(types: readonly FormType[]): void {
    const hasTicks = types.some(type => this.needs(type, TICK))
    const isGrouped = hasTicks || types.some(type => this.needs(type, GROUP))
    if (!isGrouped && !types.some(type => this.needs(type, CLEARED))) return
    const names = isGrouped ? GROUP_HELPERS : CLEAR_HELPERS
    names.forEach(name => this.names.take(name))
    this.helper = isGrouped ? 'groupedSchema' : 'clearedSchema'
    if (isGrouped) this.imports.value('@ember/object', 'get')
    this.body.push(isGrouped ? groupSource(hasTicks) : CLEAR_SOURCE)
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
    this.helpers(inputs.map(object => this.formType(object)))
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

/** `true` for a property that the contract can leave out, or that can be `null`. */
const isLoose = (field: Field) => field.optional || field.nullable

/** `true` for a nested form over an object that can be empty. */
function isEmptyGroup({ field, edit }: Property): boolean {
  return (edit.kind === 'object' || edit.kind === 'money') && isLoose(field)
}

/** `true` for an object that `<SchemaFields>` renders. */
const isRendered = (edit: Edit) =>
  edit.kind === 'union' || (edit.kind === 'schema' && isRawObject(edit.schema))

/** `true` for an object that can be empty, in a nested form or in `<SchemaFields>`. */
const isLooseObject = (property: Property) =>
  isEmptyGroup(property) || (isRendered(property.edit) && isLoose(property.field))

/** `true` for an optional checkbox that must be on, and that has no `null` to say "off". */
const isTick = ({ field, edit }: Property) =>
  edit.kind === 'leaf' && edit.mustBeOn === true && field.optional && !field.nullable

/** `true` for an object that can be empty, or for a checkbox for which `null` says "off". */
const canBeLeftOut = (property: Property): boolean =>
  isLooseObject(property) ||
  (property.edit.kind === 'leaf' && property.edit.mustBeOn === true && property.field.nullable)

/** `true` when a person can clear a value, and the contract refuses the value that this gives. */
function canBeCleared({ field, edit }: Property): boolean {
  if (!isLoose(field)) return false
  if (edit.kind === 'leaf' || edit.kind === 'enum') return refusesCleared(plainSchema(field, edit))
  if (edit.kind === 'schema') return refusesCleared(edit.schema)
  return edit.kind === 'list' && refusesCleared({ type: 'array', ...field.rules })
}

/** A form with a group that can be empty. */
const GROUP: Need = { helper: 'groupedSchema', property: canBeLeftOut, raw: isRawGroup }
/** A form with an optional checkbox that must be on: the form must know if it was on before. */
const TICK: Need = { helper: 'tickAdapter', property: isTick, raw: isRawTick }
/** A form with a value that a person can clear, and that the contract refuses when it is empty. */
const CLEARED: Need = { helper: 'clearedSchema', property: canBeCleared, raw: isRawCleared }

/** The comment of the function that makes a new model. */
function factoryDoc({ object, properties }: FormType): string[] {
  const text = `A new ${object.name} for a form: the defaults, and a value for each`
  if (!properties.some(isEmptyGroup)) return [`/** ${text} nested form and list. */`]
  return [
    '/**',
    ` * ${text} list and nested form,`,
    ' * less a nested form that can be empty.',
    ' */',
  ]
}

/** `true` for a required schema with logic that does not accept the `null` of the contract. */
function refusesNull({ field, edit }: Property): boolean {
  if (edit.kind !== 'schema' || !field.nullable || field.optional) return false
  return ![edit.schema['type']].flat().includes('null')
}

/** The rules of a value that the form does not check. An object has no such rules here. */
const uncheckedOf = ({ field, edit }: Property): readonly string[] =>
  ['constant', 'leaf', 'enum', 'list'].includes(edit.kind)
    ? (field.form?.merged?.unchecked ?? [])
    : []

/** Some names in a sentence: `"a", "b" and "c"`. */
function inSentence(texts: readonly string[]): string {
  const names = texts.map(text => `"${text}"`)
  const last = names.pop() ?? ''
  return names.length > 0 ? `${names.join(', ')} and ${last}` : last
}

/** The names of some properties, in a sentence. */
const namesOf = (properties: readonly Property[]) =>
  inSentence(properties.map(({ field }) => field.name))

/** `true` when the model of a type must have a value for a property. */
function needsValue(type: FormType, property: Property): boolean {
  const { field, edit } = property
  if (!isContainer(edit) || partOf(type, property) !== 'field') return false
  return !isEmptyGroup(property) || !field.optional
}

/** `true` when a field has the required mark. On a checkbox, the mark means "must be on". */
function isMarked({ field, edit }: Property): boolean {
  if (field.optional || field.nullable) return false
  return edit.kind !== 'leaf' || edit.json !== 'boolean' || edit.mustBeOn === true
}

/** `true` when the logic of a type touches an object or a list of objects. */
const hasLogicObject = (type: FormType): boolean =>
  type.properties.some(property => {
    const { edit } = property
    const isObject = isContainer(edit) || edit.kind === 'union' || edit.kind === 'schema'
    return isObject && partOf(type, property) === 'logic'
  })

/** The part of a form that renders a property. */
function partOf(type: FormType, { field, edit }: Property): 'field' | 'choice' | 'logic' {
  if (type.touched.has(field.name)) return 'logic'
  return edit.kind === 'union' || edit.kind === 'schema' ? 'choice' : 'field'
}

/** `true` when the default of the contract has the type of the field. */
function isStart(edit: Edit, value: unknown): boolean {
  if (edit.kind === 'enum') {
    const values: unknown[] = edit.choices.map(choice => choice.value)
    const isMember = (item: unknown) => values.includes(item)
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
