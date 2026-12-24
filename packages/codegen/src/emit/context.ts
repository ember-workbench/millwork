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
  type TypeRef,
} from '../ir.js'
import { camel, kebab } from '../names.js'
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

/** The TypeScript type of a hydrated field (on a shape or a record). */
export function valueType(
  ctx: Context,
  owner: string,
  field: Field,
  imports: Imports,
  here: keyof typeof FILES,
): string {
  const use = (name: string): string => {
    const target = ctx.contract.types.get(name)
    const file: keyof typeof FILES =
      target?.kind === 'enum'
        ? 'enums'
        : target?.kind === 'object' && target.classified === 'entity'
          ? 'schemas'
          : 'structures'
    if (file !== here) imports.type(local(file), name)
    return name
  }
  const inner = (type: TypeRef): string => {
    if (type.kind === 'array') {
      const of = inner(type.of)
      const target = type.of.kind === 'ref' ? objectOf(ctx, type.of.name) : undefined
      if (target && target.classified !== 'entity') {
        imports.type('@millwork-ts/core', 'ShapeArray')
        return `ShapeArray<${of}>`
      }
      return `${of.includes('|') ? `(${of})` : of}[]`
    }
    if (type.kind === 'scalar') {
      const codec = fieldCodec(ctx, owner, field) ?? type.codec
      if (codec) return codecType(ctx, codec, imports, 'ValueOf')
      return type.json === 'integer' ? 'number' : type.json
    }
    const target = ctx.contract.types.get(type.name)
    if (target?.kind === 'union') return Object.values(target.members).map(use).join(' | ')
    return use(type.name)
  }
  const base = inner(field.type)
  return field.optional || field.nullable ? `${base} | undefined` : base
}
