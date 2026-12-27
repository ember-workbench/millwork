// The schema walker: it turns JSON Schema objects into IR types, fields and rules. The OpenAPI
// reader and the JSON Schema reader share it (ADR 0014).
import is from '@sindresorhus/is'
import { parse } from 'yaml'

import { codecForFormat, moneyPattern } from '../codecs.js'
import {
  ContractError,
  enumMembers,
  type EnumType,
  type Field,
  type NamedType,
  type ObjectKind,
  type ObjectType,
  type Rules,
  type ScalarType,
  type Source,
  type TypeRef,
  type UnionType,
} from '../ir.js'
import { pascal, singular } from '../names.js'
import { formFacts } from './form-facts.js'
import { hasRefLogic, inlineSchema, logicOf } from './inline.js'

/** A JSON Schema object, as the walker sees it. */
export type Schema = Record<string, unknown>

/** A named schema: the target of a `$ref` that gives a named type. */
export interface Definition {
  /** The `$ref` text. */
  readonly ref: string
  /** The name in the definitions, before PascalCase. */
  readonly name: string
  /** The schema, or `undefined` when the definitions do not have the name. */
  readonly schema: Schema | undefined
  /** The file and the pointer of the schema. */
  readonly source: Source
}

/** How a walker finds the schemas that `$ref` values name. */
export interface RefResolver {
  /** The file of the root document. */
  readonly file: string
  /** Each named schema, in document order. */
  definitions(): Definition[]
  /** The named schema of a `$ref`, or `undefined` when the `$ref` does not name one. */
  named(ref: string, at: Source): Definition | undefined
  /**
   * The schema of any `$ref`, and where it is. The `$ref` values in the schema are relative to
   * that place. It stops the run when the target is not there.
   */
  resolve(ref: string, at: Source): Located
}

/** A schema and its file and pointer. */
export interface Located {
  readonly schema: Schema
  readonly source: Source
}

/** Each rule of a field, in the order of the output. */
export const RULE_KEYS: ReadonlyArray<keyof Rules> = [
  'minLength',
  'maxLength',
  'pattern',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'minItems',
  'maxItems',
]
const MARKS: ReadonlySet<string> = new Set(['entity', 'shape', 'value'])

/** The limit that each boolean flag of OpenAPI 3.0 changes. */
const EXCLUSIVE = [
  ['exclusiveMinimum', 'minimum'],
  ['exclusiveMaximum', 'maximum'],
] as const

/** The rules of a schema. `minimum: 0` with `exclusiveMinimum: true` is `exclusiveMinimum: 0`. */
export function rulesOf(schema: Schema): Rules {
  const rules: Schema = {}
  for (const rule of RULE_KEYS) if (!is.undefined(schema[rule])) rules[rule] = schema[rule]
  for (const [flag, limit] of EXCLUSIVE) {
    if (!is.boolean(rules[flag])) continue
    const exclusive = rules[flag] && !is.undefined(rules[limit])
    delete rules[flag]
    if (!exclusive) continue
    rules[flag] = rules[limit]
    delete rules[limit]
  }
  return rules as Rules
}

/** `true` when the value can be `null`: by `nullable`, by the `type` or by an option. */
function isNullable(schema: Schema): boolean {
  if (schema['nullable'] === true) return true
  const type = schema['type']
  if (is.array(type) && type.includes('null')) return true
  const options = schema['oneOf'] ?? schema['anyOf']
  return is.array(options) && (options as Schema[]).some(option => option['type'] === 'null')
}

/** The description of a schema, when it has one. */
function descriptionOf(schema: Schema): { description?: string } {
  return is.string(schema['description']) ? { description: schema['description'] } : {}
}

/** The kind that the `x-millwork` of an object schema gives, when it gives one. */
function markOf(schema: Schema): { mark?: ObjectKind } {
  const mark = schema['x-millwork']
  return is.string(mark) && MARKS.has(mark) ? { mark: mark as ObjectKind } : {}
}

/** The properties of a schema, or an empty object. */
function propertiesOf(schema: Schema): Record<string, Schema> {
  const properties = schema['properties']
  return is.plainObject(properties) ? (properties as Record<string, Schema>) : {}
}

/** The names in the `required` list of a schema. */
function requiredOf(schema: Schema): readonly unknown[] {
  return (schema['required'] as unknown[] | undefined) ?? []
}

/** The options of a `oneOf` or an `anyOf`. */
function optionsOf(schema: Schema): readonly Schema[] | undefined {
  const options = schema['oneOf'] ?? schema['anyOf']
  return is.array(options) ? (options as Schema[]) : undefined
}

/** The first type of a schema that is not `null`. */
function typeName(schema: Schema): unknown {
  const type = schema['type']
  return (is.array(type) ? type : [type]).find(name => name !== 'null')
}

const LEAVES: ReadonlySet<unknown> = new Set(['string', 'integer', 'number', 'boolean'])

/** The test of each leaf type that is not text, the smallest type first. */
const LEAF_TESTS: ReadonlyArray<readonly [ScalarType['json'], (value: unknown) => boolean]> = [
  ['integer', is.integer],
  ['number', is.number],
  ['boolean', is.boolean],
]

/** The leaf of an `enum` with no `type` and no text: the type of its values, and the first one. */
function enumLeaf(schema: Schema): ScalarType | undefined {
  const values = schema['enum']
  if (!is.array(values) || !is.undefined(schema['type'])) return undefined
  const sample = values.find(value => is.number(value) || is.boolean(value))
  if (is.undefined(sample)) return undefined
  const real = values.filter(value => value !== null)
  const json = LEAF_TESTS.find(([, test]) => real.every(test))?.[0] ?? 'unknown'
  return { kind: 'scalar', json, sample: sample as number | boolean }
}

/** The leaf type of a schema, with the codec of its `format`. */
function leafOf(schema: Schema): ScalarType {
  const type = typeName(schema)
  if (!LEAVES.has(type)) return enumLeaf(schema) ?? { kind: 'scalar', json: 'unknown' }
  const json = type as Exclude<ScalarType['json'], 'unknown'>
  const codec = codecForFormat(json, is.string(schema['format']) ? schema['format'] : undefined)
  return codec ? { kind: 'scalar', json, codec } : { kind: 'scalar', json }
}

/**
 * What `typeOf` does next. `done` has the type. Each other kind needs a call that reads more of
 * the contract, and `typeOf` makes that call: so a level of the contract needs no more stack.
 */
type Step =
  | { readonly kind: 'done'; readonly type: TypeRef }
  | { readonly kind: 'named'; readonly definition: Definition }
  | { readonly kind: 'schema'; readonly to: Located }
  | { readonly kind: 'array'; readonly items: Schema }
  | { readonly kind: 'object' }

/** Parses YAML or JSON text. */
export function parseDocument(text: string, file: string): Schema {
  const document: unknown = parse(text)
  if (!is.plainObject(document))
    throw new ContractError('the contract is not an object', { file, pointer: '' })
  return document as Schema
}

/** The node at a JSON pointer (`/a/b`), or `undefined`. */
export function atPointer(document: unknown, pointer: string): unknown {
  let node: unknown = document
  for (const part of pointer.split('/').slice(1)) {
    node = (node as Schema | undefined)?.[part.replaceAll('~1', '/').replaceAll('~0', '~')]
  }
  return node
}

/** A source with more pointer segments. */
export function child(at: Source, suffix: string): Source {
  return { file: at.file, pointer: `${at.pointer}${suffix}` }
}

/**
 * The resolver of one document with local `$ref` values only. `prefix` is the location of the
 * named schemas: `#/components/schemas/`, `#/$defs/` or `#/definitions/`.
 */
export function localResolver(document: Schema, file: string, prefix: string): RefResolver {
  const node = atPointer(document, prefix.slice(1, -1))
  const definitions = is.plainObject(node) ? (node as Schema) : {}
  const definition = (name: string): Definition => ({
    ref: `${prefix}${name}`,
    name,
    schema: definitions[name] as Schema | undefined,
    source: { file, pointer: `${prefix.slice(1)}${name}` },
  })
  return {
    file,
    definitions: () => Object.keys(definitions).map(definition),
    // A ref to a part of a named schema (`#/$defs/A/properties/b`) is not a named schema.
    named: ref =>
      ref.startsWith(prefix) && !ref.slice(prefix.length).includes('/')
        ? definition(ref.slice(prefix.length))
        : undefined,
    resolve(ref, at) {
      if (!ref.startsWith('#/')) {
        throw new ContractError(`only local $ref values are supported: ${ref}`, at)
      }
      const target = atPointer(document, ref.slice(1))
      if (!is.plainObject(target)) throw new ContractError(`$ref not found: ${ref}`, at)
      return { schema: target as Schema, source: { file, pointer: ref.slice(1) } }
    },
  }
}

/** The dialect rules of a walker. The defaults are the rules of the OpenAPI reader. */
export interface WalkerOptions {
  /**
   * `false` for draft-07: a schema with a `$ref` ignores its other keywords. The default is
   * `true`, as in 2020-12 and OpenAPI 3.1.
   */
  readonly refSiblings?: boolean
  /**
   * `false` for OpenAPI 3.0: the rules next to a `$ref` do not count in a form. The default is
   * `true`, as in OpenAPI 3.1. `nullable` next to a `$ref` counts in each version.
   */
  readonly refRules?: boolean
  /**
   * `true` makes a union of a `oneOf` or `anyOf` of named schemas with no `discriminator`, when
   * one property is required in each member and has a different string `const` in each.
   */
  readonly inferDiscriminator?: boolean
  /** `true` gives a named schema the name in its `x-millwork-name`, when it has one. */
  readonly definitionNames?: boolean
  /**
   * `true` keeps the parts of the contract that the IR has no form for, as JSON Schema: `logic`
   * of an object and `schema` of a codec. The Formwright forms need them.
   */
  readonly keepSchemas?: boolean | undefined
}

/**
 * Adds a schema to the open ones. A `$ref` that leads back to an open one, with no object between
 * them, has no end.
 */
function enter(open: Set<Schema>, schema: Schema, at: Source): void {
  if (open.has(schema)) throw new ContractError(`$ref names itself: #${at.pointer}`, at)
  open.add(schema)
}

/** The state of one walk: the named types that it found. */
export class SchemaWalker {
  readonly types = new Map<string, NamedType>()
  /** The source of each property that `flatten` took from a schema in another file. */
  private readonly propertySources = new WeakMap<object, Source>()
  /** The schemas that `typeOf` is in, from the last object on. */
  private typing = new Set<Schema>()
  /** The inline objects that `typeOf` is in: the name of each one, and the number of types before. */
  private readonly inlined = new Map<Schema, { name: string; count: number }>()
  /** The type names that a `$ref` asked for. Only a new type with such a name ends a walk. */
  private readonly asked = new Set<string>()
  /** The schemas that `flatten` is in. */
  private readonly flattening = new Set<Schema>()

  constructor(
    readonly resolver: RefResolver,
    readonly options: WalkerOptions = {},
  ) {}

  /** The schema as the dialect sees it: in draft-07, only the `$ref` of a schema with one. */
  view(schema: Schema): Schema {
    const ref = schema['$ref']
    return this.options.refSiblings === false && is.string(ref) ? { $ref: ref } : schema
  }

  /** The schema with the rules that count. OpenAPI 3.0 has none next to a `$ref`. */
  ruled(input: Schema): Schema {
    const schema = this.view(input)
    const { $ref, nullable } = schema
    return this.options.refRules === false && is.string($ref) ? { $ref, nullable } : schema
  }

  /** The file of the root document. */
  get file(): string {
    return this.resolver.file
  }

  source(pointer: string): Source {
    return { file: this.file, pointer }
  }

  /** Follows a `$ref`. */
  resolve(ref: string, at: Source): Located {
    return this.resolver.resolve(ref, at)
  }

  /** The named schema of a `$ref`, or `undefined`. */
  named(schema: Schema, at: Source): Definition | undefined {
    const ref = schema['$ref']
    return is.string(ref) ? this.resolver.named(ref, at) : undefined
  }

  /** Reads each named schema of the definitions. */
  readDefinitions(): void {
    for (const definition of this.resolver.definitions()) {
      if (definition.schema) this.readNamed(definition.name, definition.schema, definition.source)
    }
  }

  /** Reads one named schema. A scalar alias or the money pattern gives no named type. */
  readNamed(name: string, named: Schema, at: Source): void {
    const typeName = this.typeName(name, named)
    if (this.isRead(typeName, at)) return
    const schema = this.view(named)
    const union = this.unionOf(schema, at)
    if (this.isEnum(schema)) {
      this.addEnum(typeName, schema, at)
    } else if (union) {
      this.addUnion(typeName, union, at)
    } else if (this.isObject(schema) && !this.codecOf(schema)) {
      this.addObject(typeName, schema, at)
    }
  }

  /** `true` when the types have the name. A name from two files stops the run. */
  private isRead(typeName: string, at: Source): boolean {
    const existing = this.types.get(typeName)
    if (existing && existing.source.file !== at.file) {
      const first = `${existing.source.file}#${existing.source.pointer}`
      throw new ContractError(
        `two files give the type name ${typeName}: ${first} and ${at.file}#${at.pointer}; give one an "x-millwork-name"`,
        at,
      )
    }
    return !!existing
  }

  /** `true` for a list with text. A list with no text gives no class: it is a plain value. */
  isEnum(schema: Schema): boolean {
    const { type, enum: values } = schema
    return is.array(values) && values.some(is.string) && (type === 'string' || is.undefined(type))
  }

  isUnion(schema: Schema): boolean {
    return is.array(schema['oneOf'] ?? schema['anyOf']) && is.plainObject(schema['discriminator'])
  }

  /** The type name of a named schema: its `x-millwork-name` (with `definitionNames`), or its name. */
  typeName(name: string, schema: Schema): string {
    const custom = this.options.definitionNames ? schema['x-millwork-name'] : undefined
    return pascal(is.string(custom) ? custom : name)
  }

  /** The union schema with its discriminator (given or inferred), or `undefined`. */
  unionOf(schema: Schema, at: Source): Schema | undefined {
    if (this.isUnion(schema)) return schema
    return this.options.inferDiscriminator ? this.inferUnion(schema, at) : undefined
  }

  /**
   * A `oneOf` or `anyOf` of named schemas, with a discriminator from the first property that is
   * required in each member and has a different string `const` in each. Else `undefined`.
   */
  inferUnion(schema: Schema, at: Source): Schema | undefined {
    const options = schema['oneOf'] ?? schema['anyOf']
    if (!is.array(options)) return undefined
    const members = (options as Schema[])
      .filter(option => option['type'] !== 'null')
      .map(option => this.named(this.view(option), at))
    if (members.length < 2) return undefined
    const flats: Schema[] = []
    for (const member of members) {
      if (!member?.schema) return undefined
      flats.push(this.flatten(this.view(member.schema), member.source))
    }
    for (const property of Object.keys(propertiesOf(flats[0]!))) {
      const values = this.tagsOf(flats, property)
      if (!values) continue
      const mapping = Object.fromEntries(values.map((value, i) => [value, members[i]!.ref]))
      return { ...schema, discriminator: { propertyName: property, mapping } }
    }
    return undefined
  }

  /** The constant of a property in each schema, when each one requires it and all are different. */
  private tagsOf(schemas: readonly Schema[], property: string): string[] | undefined {
    const values = schemas.map(schema =>
      requiredOf(schema).includes(property) ? this.constantOf(schema, property) : undefined,
    )
    return values.every(is.string) && new Set(values).size === values.length ? values : undefined
  }

  isObject(schema: Schema): boolean {
    return (
      is.plainObject(schema['properties']) ||
      is.array(schema['allOf']) ||
      schema['type'] === 'object'
    )
  }

  /** An explicit codec (`x-millwork: codec:<name>`), or the money pattern. */
  codecOf(schema: Schema): ScalarType | undefined {
    const mark = schema['x-millwork']
    if (is.string(mark) && mark.startsWith('codec:')) {
      return { kind: 'scalar', json: 'unknown', codec: { name: mark.slice('codec:'.length) } }
    }
    const properties = schema['properties']
    if (!is.plainObject(properties)) return undefined
    const codec = moneyPattern(properties as Record<string, { type?: unknown }>)
    return codec ? { kind: 'scalar', json: 'unknown', codec } : undefined
  }

  /** The leaf of `codecOf`, with the JSON Schema of the raw value: the codec does not have it. */
  private codecLeaf(schema: Schema, at: Source): ScalarType | undefined {
    const codec = this.codecOf(schema)
    if (!codec || !this.options.keepSchemas) return codec
    const raw = inlineSchema(this, schema, at)
    return raw && Object.keys(raw).length > 0 ? { ...codec, schema: raw } : codec
  }

  addEnum(name: string, schema: Schema, at: Source): EnumType {
    const values = (schema['enum'] as unknown[]).filter(is.string)
    const names = schema['x-enum-varnames']
    const type: EnumType = {
      kind: 'enum',
      name,
      members: enumMembers(
        name,
        values.map((value, i) => ({
          name: is.array(names) && is.string(names[i]) ? pascal(names[i]) : pascal(value),
          value,
        })),
        at,
      ),
      source: at,
      ...descriptionOf(schema),
    }
    this.types.set(name, type)
    return type
  }

  addUnion(name: string, schema: Schema, at: Source): UnionType {
    const discriminator = schema['discriminator'] as Schema
    const property = discriminator['propertyName']
    if (!is.string(property)) {
      throw new ContractError('a discriminator needs a propertyName', at)
    }
    const mapping = discriminator['mapping']
    const members = is.plainObject(mapping)
      ? this.mappedMembers(mapping as Record<string, string>, at)
      : this.listedMembers(optionsOf(schema) ?? [], property, at)
    const type: UnionType = {
      kind: 'union',
      name,
      discriminator: property,
      members,
      source: at,
    }
    this.types.set(name, type)
    return type
  }

  /** The type name of a definition. One with no schema has its own name. */
  private definedName({ name, schema }: Pick<Definition, 'name' | 'schema'>): string {
    return schema ? this.typeName(name, schema) : pascal(name)
  }

  /** The members of a union from the `mapping` of its discriminator. */
  private mappedMembers(mapping: Record<string, string>, at: Source): Record<string, string> {
    const members: Record<string, string> = {}
    for (const [value, ref] of Object.entries(mapping)) {
      const target = this.resolver.named(ref, at)
      const name = ref.slice(ref.lastIndexOf('/') + 1)
      members[value] = target?.schema ? this.definedName(target) : pascal(name)
    }
    return members
  }

  /** The members of a union from its options: each constant, or the name of the schema. */
  private listedMembers(
    options: readonly Schema[],
    property: string,
    at: Source,
  ): Record<string, string> {
    const members: Record<string, string> = {}
    for (const option of options.filter(option => option['type'] !== 'null')) {
      const target = this.named(option, at)
      if (!target) throw new ContractError('a union member must be a $ref', at)
      const constant = this.constantOf(target.schema, property)
      members[constant ?? target.name] = this.definedName(target)
    }
    return members
  }

  constantOf(schema: Schema | undefined, property: string): string | undefined {
    const prop = (schema?.['properties'] as Schema | undefined)?.[property] as Schema | undefined
    if (is.string(prop?.['const'])) return prop['const']
    const values = prop?.['enum']
    return is.array(values) && values.length === 1 && is.string(values[0]) ? values[0] : undefined
  }

  /** Keeps the source of each property of a schema at `source`, for the walk of its `$ref`s. */
  private keepSources(properties: Record<string, Schema>, source: Source): void {
    for (const [name, property] of Object.entries(properties)) {
      if (is.plainObject(property) && !this.propertySources.has(property)) {
        this.propertySources.set(property, child(source, `/properties/${name}`))
      }
    }
  }

  /** Merges `allOf` members into one object schema. */
  flatten(schema: Schema, at: Source): Schema {
    const parts = schema['allOf']
    if (!is.array(parts)) return schema
    enter(this.flattening, schema, at)
    const properties: Schema = {}
    const required = new Set<string>()
    for (const part of [...(parts as Schema[]), { ...schema, allOf: undefined }]) {
      const ref = part['$ref']
      const { schema: resolved, source } = is.string(ref)
        ? this.resolve(ref, at)
        : { schema: part, source: at }
      const flat = this.flatten(resolved, source)
      const own = (flat['properties'] as Record<string, Schema> | undefined) ?? {}
      if (source.file !== at.file) this.keepSources(own, source)
      Object.assign(properties, own)
      for (const name of (flat['required'] as string[] | undefined) ?? []) required.add(name)
    }
    this.flattening.delete(schema)
    return { ...schema, allOf: undefined, type: 'object', properties, required: [...required] }
  }

  addObject(name: string, schema: Schema, at: Source, input = false): ObjectType {
    const flat = this.flatten(schema, at)
    const required = new Set(requiredOf(flat))
    const logic = this.options.keepSchemas ? logicOf(this, schema, at) : []
    const type: ObjectType = {
      kind: 'object',
      name,
      fields: [],
      source: at,
      hints: { ...markOf(flat), ...(input ? { input } : {}) },
      ...descriptionOf(flat),
      ...(logic.length > 0 ? { logic } : {}),
    }
    this.types.set(name, type)
    // The object has its name now. So a `$ref` in a field that leads back to it has an end.
    const outer = this.typing
    this.typing = new Set()
    for (const [prop, property] of Object.entries(propertiesOf(flat))) {
      const source = this.propertySources.get(property) ?? child(at, `/properties/${prop}`)
      type.fields.push(this.field(name, prop, { schema: property, source }, required.has(prop)))
    }
    this.typing = outer
    return type
  }

  /** The field of a property. `property` has the schema of the property and its place. */
  field(parent: string, name: string, property: Located, required: boolean): Field {
    const { schema, source } = this.targetOf(property)
    return {
      name,
      type: this.typeOf(schema, parent, name, source),
      optional: !required,
      nullable: isNullable(schema),
      readOnly: schema['readOnly'] === true,
      ...this.factsOf(schema),
      ...(this.options.keepSchemas ? this.formOnly(property, { schema, source }) : {}),
    }
  }

  /** What only the Formwright forms read. `target` is the schema that describes the property. */
  private formOnly(property: Located, target: Located): Pick<Field, 'schema' | 'form'> {
    const { schema, source } = target
    return {
      ...(hasRefLogic(schema) ? { schema: inlineSchema(this, schema, source) } : {}),
      form: formFacts(this, property),
    }
  }

  /** The schema that describes a property: the target of its `$ref`, when that has no name. */
  private targetOf({ schema: property, source }: Located): Located {
    const schema = this.view(property)
    const ref = schema['$ref']
    return is.string(ref) && !this.named(schema, source)
      ? this.resolve(ref, source)
      : { schema, source }
  }

  /** What a schema says of a field, next to its type. */
  private factsOf(
    schema: Schema,
  ): Pick<Field, 'rules' | 'title' | 'description' | 'example' | 'default' | 'constant'> {
    const rules = rulesOf(schema)
    const constant = schema['const']
    return {
      ...(Object.keys(rules).length > 0 ? { rules } : {}),
      ...(is.string(schema['title']) ? { title: schema['title'] } : {}),
      ...descriptionOf(schema),
      ...this.exampleOf(schema),
      ...(is.undefined(schema['default']) ? {} : { default: schema['default'] }),
      ...(is.nonEmptyString(constant) ? { constant } : {}),
    }
  }

  /** The `example`, else the first item of the JSON Schema `examples`. */
  exampleOf(schema: Schema): { example?: unknown } {
    if (!is.undefined(schema['example'])) return { example: schema['example'] }
    const examples = schema['examples']
    return is.array(examples) && examples.length > 0 ? { example: examples[0] } : {}
  }

  /** The IR type of a schema. Inline enums, unions and objects get a name from the parent. */
  typeOf(input: Schema, parent: string, prop: string, at: Source): TypeRef {
    enter(this.typing, input, at)
    const schema = this.view(input)
    const inlineName = this.inlineName(schema, parent, prop)
    const step = this.stepOf(schema, inlineName, `${parent}.${prop}`, at)
    let type: TypeRef
    switch (step.kind) {
      case 'done':
        type = step.type
        break
      case 'named':
        type = this.refTo(step.definition, at)
        break
      case 'schema':
        type = this.typeOf(step.to.schema, parent, prop, step.to.source)
        break
      case 'array':
        type = {
          kind: 'array',
          of: this.typeOf(step.items, parent, singular(prop), child(at, '/items')),
        }
        break
      case 'object': {
        const open = this.inlined.get(input)
        type = { kind: 'ref', name: open?.name ?? inlineName }
        if (open && this.isRepeated(open.count, inlineName)) break
        this.inlined.set(input, { name: inlineName, count: this.types.size })
        type = { kind: 'ref', name: this.addObject(inlineName, schema, at).name }
        if (open) this.inlined.set(input, open)
        else this.inlined.delete(input)
      }
    }
    this.typing.delete(input)
    return type
  }

  /**
   * `true` when a walk that comes back to an inline object only comes back to it again: no `$ref`
   * asked for a type that is new since the last time.
   */
  private isRepeated(count: number, name: string): boolean {
    const names = [...this.types.keys()]
    const added = this.types.has(name) ? names.slice(count) : [...names.slice(count), name]
    return !added.some(type => this.asked.has(type))
  }

  /** The name of an inline type: `x-millwork-name`, then `title`, then the parent and the field. */
  private inlineName(schema: Schema, parent: string, prop: string): string {
    const name = [schema['x-millwork-name'], schema['title']].find(is.string)
    return is.undefined(name) ? `${parent}${pascal(prop)}` : pascal(name)
  }

  /** The step for a `$ref`, a codec, an enum or a union. It reads the other forms with `formOf`. */
  private stepOf(schema: Schema, name: string, where: string, at: Source): Step {
    const definition = this.named(schema, at)
    if (definition) return { kind: 'named', definition }
    if (is.string(schema['$ref'])) {
      return { kind: 'schema', to: this.resolve(schema['$ref'], at) }
    }
    const codec = this.codecLeaf(schema, at)
    if (codec) return { kind: 'done', type: codec }
    if (this.isEnum(schema)) {
      return { kind: 'done', type: { kind: 'ref', name: this.addEnum(name, schema, at).name } }
    }
    const union = this.unionOf(schema, at)
    if (union) {
      return { kind: 'done', type: { kind: 'ref', name: this.addUnion(name, union, at).name } }
    }
    return this.optionStep(schema, where, at) ?? this.formOf(schema, at)
  }

  /** The step for a `oneOf` or an `anyOf` with one real option. More options need a union. */
  private optionStep(schema: Schema, where: string, at: Source): Step | undefined {
    const options = optionsOf(schema)
    if (!options) return undefined
    const real = options.filter(option => option['type'] !== 'null')
    if (real.length === 1) return { kind: 'schema', to: { schema: real[0]!, source: at } }
    throw new ContractError(
      `${where}: a oneOf or anyOf needs a discriminator; or mark it "x-millwork: codec:<name>"`,
      at,
    )
  }

  /** The named schema of an `allOf` with one part. */
  private onlyPart(schema: Schema, at: Source): Definition | undefined {
    const parts = schema['allOf']
    if (!is.array(parts) || parts.length !== 1) return undefined
    return this.named(parts[0] as Schema, at)
  }

  /** The step for a list, an object or a leaf. */
  private formOf(schema: Schema, at: Source): Step {
    const only = this.onlyPart(schema, at)
    if (only) return { kind: 'named', definition: only }
    if (typeName(schema) === 'array') {
      return { kind: 'array', items: (schema['items'] as Schema | undefined) ?? {} }
    }
    if (!this.isObject(schema)) return { kind: 'done', type: leafOf(schema) }
    // An object with no fields is JSON with no known form.
    const known = is.plainObject(schema['properties']) || is.array(schema['allOf'])
    return known ? { kind: 'object' } : { kind: 'done', type: { kind: 'scalar', json: 'unknown' } }
  }

  /** A `$ref` to a named schema: a named type, or the scalar of an alias. */
  refTo(definition: Definition, at: Source): TypeRef {
    const { schema, name } = definition
    if (!schema) throw new ContractError(`$ref not found: ${definition.ref}`, at)
    const codec = this.codecLeaf(schema, definition.source)
    if (codec) return codec
    const typeName = this.typeName(name, schema)
    this.asked.add(typeName)
    this.readNamed(name, schema, definition.source)
    if (this.types.has(typeName)) return { kind: 'ref', name: typeName }
    return this.typeOf(schema, typeName, '', definition.source)
  }
}
