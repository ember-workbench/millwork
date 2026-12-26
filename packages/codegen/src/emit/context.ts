// What every emitter shares: the contract, the config, and the TypeScript types of fields.
import is from '@sindresorhus/is'

import { DATE_CODECS } from '../codecs.js'
import type { Config } from '../config.js'
import {
  ContractError,
  type CodecRef,
  type Contract,
  type EnumType,
  type Field,
  type ObjectType,
  type ScalarType,
  type TypeRef,
  type UnionType,
} from '../ir.js'
import { camel, kebab, key } from '../names.js'
import type { Imports } from './source.js'

/** The codec names of `@millwork-ts/core`, from its `codecs` registry. */
export const CORE_CODECS: ReadonlySet<string> = new Set([
  'bigint',
  'bitflags',
  'boolean-ish',
  'byte-size',
  'bytes',
  'country',
  'currency-code',
  'decimal',
  'email',
  'geojson',
  'i18n-text',
  'language',
  'latlng',
  'locale',
  'mime-type',
  'money',
  'number-string',
  'percent',
  'ratio',
  'snowflake',
  'time-zone',
  'ulid',
  'url',
  'uuid',
])

export interface Context {
  readonly contract: Contract
  readonly config: Config
  /** Reports a problem that does not stop the run. */
  readonly warn?: (message: string) => void
}

/** The file names of the output, without `.ts`. */
export const FILES = {
  enums: 'enums',
  structures: 'structures',
  schemas: 'schemas',
  wire: 'wire',
  validators: 'validators',
  forms: 'forms',
  mocks: 'mocks',
  normalizers: 'normalizers',
  requests: 'requests',
  register: 'register',
} as const

/** `true` when the app compiles legacy decorators (Ember). */
export function legacyDecorators(ctx: Context): boolean {
  return ctx.config.decorators === 'legacy'
}

export function local(name: keyof typeof FILES): string {
  return `./${FILES[name]}.js`
}

/** The date package, or a clear error when the contract needs one. */
export function datesPackage(ctx: Context, codec: CodecRef): string {
  if (!ctx.config.dates) {
    throw new ContractError(
      `the contract uses the "${codec.name}" codec: set "dates" in the config (for example "@millwork-ts/temporal")`,
    )
  }
  return ctx.config.dates
}

/** The type expression of a codec's value or raw form, and its imports. */
export function codecType(
  ctx: Context,
  codec: CodecRef,
  imports: Imports,
  form: 'ValueOf' | 'RawOf',
): string {
  if (CORE_CODECS.has(codec.name)) {
    const name = camel(codec.name)
    imports.type('@millwork-ts/core', form, name)
    return `${form}<typeof ${name}>`
  }
  if (DATE_CODECS.has(codec.name)) {
    imports.type(datesPackage(ctx, codec), 'codecs as dates')
    imports.type('@millwork-ts/core', form)
    return `${form}<(typeof dates)['${codec.name}']>`
  }
  return 'unknown'
}

export function enumOf(ctx: Context, type: TypeRef): EnumType | undefined {
  const target = type.kind === 'ref' ? ctx.contract.types.get(type.name) : undefined
  return target?.kind === 'enum' ? target : undefined
}

export function objectOf(ctx: Context, name: string): ObjectType | undefined {
  const target = ctx.contract.types.get(name)
  return target?.kind === 'object' ? target : undefined
}

/** The entity of a type (`Order` or a list of `Order`), or `undefined`. */
export function entityOf(ctx: Context, type: TypeRef | undefined): ObjectType | undefined {
  const inner = type?.kind === 'array' ? type.of : type
  const target = inner?.kind === 'ref' ? objectOf(ctx, inner.name) : undefined
  return target?.classified === 'entity' ? target : undefined
}

/** The class map of a union as source: `{ card: Card, bank: Bank }`. It imports each class. */
export function unionClasses(union: UnionType, imports: Imports): string {
  Object.values(union.members).forEach(name => imports.value(local('structures'), name))
  const entries = Object.entries(union.members).map(([value, name]) => `${key(value)}: ${name}`)
  return `{ ${entries.join(', ')} }`
}

/** The registered codec name of an enum: `order-state`. */
export function enumCodecName(type: EnumType): string {
  return kebab(type.name)
}

/** The resource type of an entity: the JSON:API type when there is one, else `order`. */
export function resourceType(object: ObjectType): string {
  return object.hints.resourceType ?? kebab(object.name)
}

/** The registered type of a shape or value class. */
export function structureType(object: ObjectType): string {
  return kebab(object.name)
}

/** The codec of a field: the config `codecs` map wins over the contract. */
export function fieldCodec(ctx: Context, owner: string, field: Field): CodecRef | undefined {
  const override = ctx.config.codecs?.[`${owner}.${field.name}`]
  if (override) return is.string(override) ? { name: override } : override
  const inner = field.type.kind === 'array' ? field.type.of : field.type
  return inner.kind === 'scalar' ? inner.codec : undefined
}

/** The output file that has the class or the record type of a named type. */
function typeFile(ctx: Context, name: string): keyof typeof FILES {
  const target = ctx.contract.types.get(name)
  if (target?.kind === 'enum') return 'enums'
  return target?.kind === 'object' && target.classified === 'entity' ? 'schemas' : 'structures'
}

/** `true` for an object that becomes a shape or a value class. */
function isStructure(ctx: Context, type: TypeRef): boolean {
  const target = type.kind === 'ref' ? objectOf(ctx, type.name) : undefined
  return target !== undefined && target.classified !== 'entity'
}

function shapeArray(of: string, imports: Imports): string {
  imports.type('@millwork-ts/core', 'ShapeArray')
  return `ShapeArray<${of}>`
}

/** The TypeScript type of a list: `string[]` or `(A | B)[]`. */
export function listType(of: string): string {
  return `${of.includes('|') ? `(${of})` : of}[]`
}

/** The TypeScript type of a JSON leaf. */
export function jsonType(type: ScalarType): string {
  return type.json === 'integer' ? 'number' : type.json
}

/** The place of a field type: its owner, its field and the module that uses it. */
interface TypeSite {
  readonly ctx: Context
  readonly owner: string
  readonly field: Field
  readonly imports: Imports
  readonly here: keyof typeof FILES
}

/** The class or the record type of a named type, with its import from another module. */
function namedType({ ctx, imports, here }: TypeSite, name: string): string {
  const file = typeFile(ctx, name)
  if (file !== here) imports.type(local(file), name)
  return name
}

/** The TypeScript type of a hydrated value. */
function hydratedType(site: TypeSite, type: TypeRef): string {
  const { ctx, imports } = site
  if (type.kind === 'array') {
    const of = hydratedType(site, type.of)
    return isStructure(ctx, type.of) ? shapeArray(of, imports) : listType(of)
  }
  if (type.kind === 'scalar') {
    const codec = fieldCodec(ctx, site.owner, site.field) ?? type.codec
    return codec ? codecType(ctx, codec, imports, 'ValueOf') : jsonType(type)
  }
  const target = ctx.contract.types.get(type.name)
  const names = target?.kind === 'union' ? Object.values(target.members) : [type.name]
  return names.map(name => namedType(site, name)).join(' | ')
}

/** The TypeScript type of a hydrated field (on a shape or a record). */
export function valueType(
  ctx: Context,
  owner: string,
  field: Field,
  imports: Imports,
  here: keyof typeof FILES,
): string {
  const base = hydratedType({ ctx, owner, field, imports, here }, field.type)
  return field.optional || field.nullable ? `${base} | undefined` : base
}
