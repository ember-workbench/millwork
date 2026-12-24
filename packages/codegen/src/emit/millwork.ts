// The Millwork emitter: a shape or value class for each object that is not an entity.
import { DATE_CODECS } from '../codecs.js'
import { ContractError, objectsOf, type Field, type ObjectType, type TypeRef } from '../ir.js'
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

/** A codec as a value expression, for `arrayOf`. */
function codecValue(
  ctx: Context,
  type: TypeRef,
  owner: string,
  field: Field,
  imports: Imports,
): string {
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

/** The `@field(...)` decorator of one field. */
export function decorator(
  ctx: Context,
  owner: string,
  field: Field,
  imports: Imports,
  declared: ReadonlySet<string>,
): string {
  const options: Record<string, unknown> = {}
  if (field.optional || field.nullable) options['optional'] = true
  let ref: string | undefined
  const classRef = (name: string): string => {
    const target = objectOf(ctx, name)!
    return declared.has(name) ? name : `'${structureType(target)}'`
  }
  const single = (type: TypeRef): string | undefined => {
    if (type.kind === 'scalar') {
      const codec = fieldCodec(ctx, owner, field)
      if (!codec) return undefined
      Object.assign(options, codec.options)
      return literal(codec.name)
    }
    if (type.kind !== 'ref') return undefined
    const target = ctx.contract.types.get(type.name)
    if (target?.kind === 'enum') return `'${enumCodecName(target)}'`
    if (target?.kind === 'union') {
      options['discriminator'] = target.discriminator
      return `{ ${Object.entries(target.members)
        .map(([value, name]) => `${key(value)}: ${classRef(name)}`)
        .join(', ')} }`
    }
    if (target?.kind === 'object' && target.classified !== 'entity') return classRef(target.name)
    return undefined
  }
  if (field.type.kind === 'array') {
    const of = field.type.of
    const target = of.kind === 'ref' ? ctx.contract.types.get(of.name) : undefined
    if ((target?.kind === 'object' && target.classified !== 'entity') || target?.kind === 'union') {
      ref = single(of)
      options['array'] = true
    } else if (target?.kind === 'enum' || (of.kind === 'scalar' && fieldCodec(ctx, owner, field))) {
      imports.value('@millwork-ts/core', 'arrayOf')
      ref = `arrayOf(${codecValue(ctx, of, owner, field, imports)})`
      const codec = fieldCodec(ctx, owner, field)
      if (codec?.options) Object.assign(options, codec.options)
    }
  } else {
    ref = single(field.type)
  }
  if (field.rules) options['rules'] = field.rules
  const hasOptions = Object.keys(options).length > 0
  if (!ref && !hasOptions) return '@field'
  return `@field(${ref ?? 'undefined'}${hasOptions ? `, ${literal(options)}` : ''})`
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
  for (const field of object.fields) {
    const type = valueType(ctx, object.name, field, imports, 'structures')
    const optional = field.optional || field.nullable
    if (field.description) lines.push(`  /** ${comment(field.description)} */`)
    const head = `  ${decorator(ctx, object.name, field, imports, declared)}`
    lines.push(
      legacyDecorators(ctx)
        ? `${head} declare ${key(field.name)}: ${type}`
        : `${head} accessor ${key(field.name)}${optional ? '' : '!'}: ${type}`,
    )
  }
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
