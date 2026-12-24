// The Millwork emitter: a shape or value class for each object that is not an entity.
import { DATE_CODECS } from '../codecs.js'
import {
  ContractError,
  objectsOf,
  type Field,
  type NamedType,
  type ObjectType,
  type TypeRef,
} from '../ir.js'
import { camel, key } from '../names.js'
import {
  CORE_CODECS,
  datesPackage,
  enumCodecName,
  enumOf,
  fieldCodec,
  legacyDecorators,
  local,
  objectOf,
  structureType,
  valueType,
  type Context,
} from './context.js'
import { comment, Imports, literal, module } from './source.js'

/** The objects that become shape or value classes. */
export function structuresOf(ctx: Context): ObjectType[] {
  return objectsOf(ctx.contract).filter(o => o.classified !== 'entity')
}

/** The object names that a type needs first. */
function dependencies(ctx: Context, object: ObjectType): string[] {
  const out: string[] = []
  const walk = (type: TypeRef): void => {
    if (type.kind === 'array') return walk(type.of)
    if (type.kind !== 'ref') return
    const target = ctx.contract.types.get(type.name)
    if (target?.kind === 'object' && target.classified !== 'entity') out.push(target.name)
    if (target?.kind === 'union') out.push(...Object.values(target.members))
  }
  object.fields.forEach(field => walk(field.type))
  return out
}

/** Sorts the classes so that each class comes after the classes its decorators name. */
export function ordered(ctx: Context, objects: ObjectType[]): ObjectType[] {
  const out: ObjectType[] = []
  const state = new Map<string, 'open' | 'done'>()
  const visit = (object: ObjectType): void => {
    if (state.has(object.name)) return
    state.set(object.name, 'open')
    for (const name of dependencies(ctx, object)) {
      const target = objectOf(ctx, name)
      if (target && state.get(name) !== 'open') visit(target)
    }
    state.set(object.name, 'done')
    out.push(object)
  }
  objects.forEach(visit)
  return out
}

/** What the decorator of one field needs. */
interface Decorated {
  readonly ctx: Context
  readonly owner: string
  readonly field: Field
  readonly imports: Imports
  /** The classes that the module declares before this one. */
  readonly declared: ReadonlySet<string>
}

/** The first argument of a decorator, and the options that come with it. */
interface Reference {
  readonly ref?: string
  readonly options?: Readonly<Record<string, unknown>>
}

/** The enum or codec of a list member as a value expression, for `arrayOf`. */
function memberCodec({ ctx, owner, field, imports }: Decorated, type: TypeRef): string {
  const target = enumOf(ctx, type)
  if (target) {
    imports.value(local('enums'), `${camel(target.name)}Codec`)
    return `${camel(target.name)}Codec`
  }
  const codec = fieldCodec(ctx, owner, field)
  if (codec && CORE_CODECS.has(codec.name)) {
    imports.value('@millwork-ts/core', camel(codec.name))
    return camel(codec.name)
  }
  if (codec && DATE_CODECS.has(codec.name)) {
    imports.value(datesPackage(ctx, codec), 'codecs as dates')
    return `dates.${codec.name}`
  }
  throw new ContractError(
    `${owner}.${field.name}: a list of the "${codec?.name}" codec is not supported in a shape`,
  )
}

/** A class by its name, or by its registered type when the module declares it later. */
function classRef({ ctx, declared }: Decorated, name: string): string {
  const target = objectOf(ctx, name)!
  return declared.has(name) ? name : `'${structureType(target)}'`
}

/** The reference of a union, a shape or a value. An enum and an entity give `undefined`. */
function shapeRef(at: Decorated, target: NamedType | undefined): Reference | undefined {
  if (target?.kind === 'union') {
    const classes = Object.entries(target.members).map(
      ([value, name]) => `${key(value)}: ${classRef(at, name)}`,
    )
    return {
      ref: `{ ${classes.join(', ')} }`,
      options: { discriminator: target.discriminator },
    }
  }
  if (target?.kind !== 'object' || target.classified === 'entity') return undefined
  return { ref: classRef(at, target.name) }
}

function codecReference({ ctx, owner, field }: Decorated): Reference {
  const codec = fieldCodec(ctx, owner, field)
  return codec ? { ref: literal(codec.name), options: codec.options } : {}
}

function listReference(at: Decorated, of: TypeRef): Reference {
  const target = of.kind === 'ref' ? at.ctx.contract.types.get(of.name) : undefined
  const shape = shapeRef(at, target)
  if (shape) return { ref: shape.ref, options: { ...shape.options, array: true } }
  const codec = fieldCodec(at.ctx, at.owner, at.field)
  if (target?.kind !== 'enum' && (of.kind !== 'scalar' || !codec)) return {}
  at.imports.value('@millwork-ts/core', 'arrayOf')
  return { ref: `arrayOf(${memberCodec(at, of)})`, options: codec?.options }
}

function reference(at: Decorated): Reference {
  const { type } = at.field
  if (type.kind === 'array') return listReference(at, type.of)
  if (type.kind === 'scalar') return codecReference(at)
  const target = at.ctx.contract.types.get(type.name)
  if (target?.kind === 'enum') return { ref: `'${enumCodecName(target)}'` }
  return shapeRef(at, target) ?? {}
}

/** The `@field(...)` decorator of one field. */
export function decorator(
  ctx: Context,
  owner: string,
  field: Field,
  imports: Imports,
  declared: ReadonlySet<string>,
): string {
  const { ref, options: own } = reference({ ctx, owner, field, imports, declared })
  const options = {
    ...(field.optional || field.nullable ? { optional: true } : {}),
    ...own,
    ...(field.rules ? { rules: field.rules } : {}),
  }
  if (Object.keys(options).length > 0) return `@field(${ref ?? 'undefined'}, ${literal(options)})`
  return ref ? `@field(${ref})` : '@field'
}

/** The description and the declaration of one field. */
function fieldSource(
  ctx: Context,
  object: ObjectType,
  field: Field,
  { imports, declared }: Pick<Decorated, 'imports' | 'declared'>,
): string[] {
  const type = valueType(ctx, object.name, field, imports, 'structures')
  const head = `  ${decorator(ctx, object.name, field, imports, declared)}`
  const mark = field.optional || field.nullable ? '' : '!'
  return [
    ...(field.description ? [`  /** ${comment(field.description)} */`] : []),
    legacyDecorators(ctx)
      ? `${head} declare ${key(field.name)}: ${type}`
      : `${head} accessor ${key(field.name)}${mark}: ${type}`,
  ]
}

function classSource(
  ctx: Context,
  object: ObjectType,
  imports: Imports,
  declared: Set<string>,
): string {
  const base = object.classified === 'value' ? 'Value' : 'Shape'
  imports.value('@millwork-ts/core', base, 'field')
  const lines = [
    ...(object.description ? [`/** ${comment(object.description)} */`] : []),
    `export class ${object.name} extends ${base} {`,
    `  static override type = '${structureType(object)}'`,
  ]
  for (const field of object.fields)
    lines.push(...fieldSource(ctx, object, field, { imports, declared }))
  lines.push('}')
  declared.add(object.name)
  return lines.join('\n')
}

export function emitStructures(ctx: Context): string | undefined {
  const objects = ordered(ctx, structuresOf(ctx))
  if (objects.length === 0) return undefined
  const imports = new Imports()
  const declared = new Set<string>()
  const body: string[] = []
  for (const object of objects) {
    const own = ctx.config.extend?.[object.name]
    if (own) {
      body.push(`export { ${object.name} }`)
      imports.value(own, object.name)
      declared.add(object.name)
      continue
    }
    body.push(classSource(ctx, object, imports, declared))
  }
  body.push(
    [
      '/** Each shape and value class. `registerContract` registers them. */',
      `export const structures = [${objects.map(o => o.name).join(', ')}] as const`,
    ].join('\n'),
  )
  return module(ctx.contract.file, imports, body)
}
