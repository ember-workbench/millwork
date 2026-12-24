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

const RULE_KEYS: ReadonlyArray<keyof Rules> = [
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
function rulesOf(schema: Schema): Rules {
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
   * `true` makes a union of a `oneOf` or `anyOf` of named schemas with no `discriminator`, when
   * one property is required in each member and has a different string `const` in each.
   */
  readonly inferDiscriminator?: boolean
  /** `true` gives a named schema the name in its `x-millwork-name`, when it has one. */
  readonly definitionNames?: boolean
}

/** The state of one walk: the named types that it found. */
export class SchemaWalker {
  readonly types = new Map<string, NamedType>()
  /** The source of each property that `flatten` took from a schema in another file. */
  private readonly propertySources = new WeakMap<object, Source>()

  constructor(
    readonly resolver: RefResolver,
    readonly options: WalkerOptions = {},
  ) {}

  /** The schema as the dialect sees it: in draft-07, only the `$ref` of a schema with one. */
  view(schema: Schema): Schema {
    const ref = schema['$ref']
    return this.options.refSiblings === false && is.string(ref) ? { $ref: ref } : schema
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
    const existing = this.types.get(typeName)
    if (existing && existing.source.file !== at.file) {
      const first = `${existing.source.file}#${existing.source.pointer}`
      throw new ContractError(
        `two files give the type name ${typeName}: ${first} and ${at.file}#${at.pointer}; give one an "x-millwork-name"`,
        at,
      )
    }
    if (existing) return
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

  isEnum(schema: Schema): boolean {
    return is.array(schema['enum']) && (schema['type'] === 'string' || is.undefined(schema['type']))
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
    const first = flats[0]!['properties']
    for (const property of is.plainObject(first) ? Object.keys(first) : []) {
      const values = flats.map(flat =>
        ((flat['required'] as unknown[] | undefined) ?? []).includes(property)
          ? this.constantOf(flat, property)
          : undefined,
      )
      if (values.every(is.string) && new Set(values).size === values.length) {
        const mapping = Object.fromEntries(values.map((value, i) => [value, members[i]!.ref]))
        return { ...schema, discriminator: { propertyName: property, mapping } }
      }
    }
    return undefined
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
      ...(is.string(schema['description']) ? { description: schema['description'] } : {}),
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
    const members: Record<string, string> = {}
    const mapping = discriminator['mapping']
    if (is.plainObject(mapping)) {
      for (const [value, ref] of Object.entries(mapping as Record<string, string>)) {
        const target = this.resolver.named(ref, at)
        members[value] = target?.schema
          ? this.typeName(target.name, target.schema)
          : pascal(ref.slice(ref.lastIndexOf('/') + 1))
      }
    } else {
      for (const option of (schema['oneOf'] ?? schema['anyOf']) as Schema[]) {
        const target = this.named(option, at)
        if (!target) throw new ContractError('a union member must be a $ref', at)
        const constant = this.constantOf(target.schema, property)
        members[constant ?? target.name] = target.schema
          ? this.typeName(target.name, target.schema)
          : pascal(target.name)
      }
    }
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
    return { ...schema, allOf: undefined, type: 'object', properties, required: [...required] }
  }

  addObject(name: string, schema: Schema, at: Source, input = false): ObjectType {
    const flat = this.flatten(schema, at)
    const required = new Set((flat['required'] as string[] | undefined) ?? [])
    const mark = flat['x-millwork']
    const type: ObjectType = {
      kind: 'object',
      name,
      fields: [],
      source: at,
      hints: {
        ...(is.string(mark) && MARKS.has(mark) ? { mark: mark as ObjectKind } : {}),
        ...(input ? { input } : {}),
      },
      ...(is.string(flat['description']) ? { description: flat['description'] } : {}),
    }
    this.types.set(name, type)
    const properties = (flat['properties'] as Record<string, Schema> | undefined) ?? {}
    for (const [prop, propSchema] of Object.entries(properties)) {
      type.fields.push(
        this.field(
          name,
          prop,
          propSchema,
          required.has(prop),
          this.propertySources.get(propSchema) ?? child(at, `/properties/${prop}`),
        ),
      )
    }
    return type
  }

  field(parent: string, name: string, property: Schema, required: boolean, at: Source): Field {
    const schema = this.view(property)
    const ref = schema['$ref']
    const { schema: target, source } =
      is.string(ref) && !this.named(schema, at) ? this.resolve(ref, at) : { schema, source: at }
    const rules = rulesOf(target)
    const constant = is.string(target['const']) ? target['const'] : undefined
    return {
      name,
      type: this.typeOf(target, parent, name, source),
      optional: !required,
      nullable: isNullable(target),
      readOnly: target['readOnly'] === true,
      ...(Object.keys(rules).length > 0 ? { rules } : {}),
      ...(is.string(target['description']) ? { description: target['description'] } : {}),
      ...this.exampleOf(target),
      ...(is.undefined(target['default']) ? {} : { default: target['default'] }),
      ...(constant ? { constant } : {}),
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
    const schema = this.view(input)
    const named = this.named(schema, at)
    if (named) return this.refTo(named, at)
    if (is.string(schema['$ref'])) {
      const target = this.resolve(schema['$ref'], at)
      return this.typeOf(target.schema, parent, prop, target.source)
    }
    const codec = this.codecOf(schema)
    if (codec) return codec
    const inlineName = is.string(schema['x-millwork-name'])
      ? pascal(schema['x-millwork-name'])
      : is.string(schema['title'])
        ? pascal(schema['title'])
        : `${parent}${pascal(prop)}`
    if (this.isEnum(schema)) return { kind: 'ref', name: this.addEnum(inlineName, schema, at).name }
    const union = this.unionOf(schema, at)
    if (union) return { kind: 'ref', name: this.addUnion(inlineName, union, at).name }
    const options = schema['oneOf'] ?? schema['anyOf']
    if (is.array(options)) {
      const real = (options as Schema[]).filter(option => option['type'] !== 'null')
      if (real.length === 1) return this.typeOf(real[0]!, parent, prop, at)
      throw new ContractError(
        `${parent}.${prop}: a oneOf or anyOf needs a discriminator; or mark it "x-millwork: codec:<name>"`,
        at,
      )
    }
    if (is.array(schema['allOf'])) {
      const parts = schema['allOf'] as Schema[]
      const only = parts.length === 1 ? this.named(parts[0]!, at) : undefined
      if (only) return this.refTo(only, at)
    }
    const types = is.array(schema['type']) ? (schema['type'] as string[]) : [schema['type']]
    const type = types.find(t => t !== 'null')
    if (type === 'array') {
      const items = (schema['items'] as Schema | undefined) ?? {}
      return { kind: 'array', of: this.typeOf(items, parent, singular(prop), child(at, '/items')) }
    }
    if (this.isObject(schema)) {
      if (!is.plainObject(schema['properties']) && !is.array(schema['allOf'])) {
        return { kind: 'scalar', json: 'unknown' }
      }
      return { kind: 'ref', name: this.addObject(inlineName, schema, at).name }
    }
    if (type === 'string' || type === 'integer' || type === 'number' || type === 'boolean') {
      const codec = codecForFormat(type, is.string(schema['format']) ? schema['format'] : undefined)
      return codec ? { kind: 'scalar', json: type, codec } : { kind: 'scalar', json: type }
    }
    return { kind: 'scalar', json: 'unknown' }
  }

  /** A `$ref` to a named schema: a named type, or the scalar of an alias. */
  refTo(definition: Definition, at: Source): TypeRef {
    const { schema, name } = definition
    if (!schema) throw new ContractError(`$ref not found: ${definition.ref}`, at)
    const codec = this.codecOf(schema)
    if (codec) return codec
    this.readNamed(name, schema, definition.source)
    const typeName = this.typeName(name, schema)
    if (this.types.has(typeName)) return { kind: 'ref', name: typeName }
    return this.typeOf(schema, typeName, '', definition.source)
  }
}
