// The WarpDrive emitter: a resource schema and a record type for each entity (ADR 0014).
import {
  objectsOf,
  type CodecRef,
  type Field,
  type NamedType,
  type ObjectType,
  type Relation,
  type UnionType,
} from '../ir.js'
import { key } from '../names.js'
import {
  enumCodecName,
  fieldCodec,
  local,
  objectOf,
  resourceType,
  unionClasses,
  valueType,
  type Context,
} from './context.js'
import { comment, Imports, literal, module } from './source.js'

export function entitiesOf(ctx: Context): ObjectType[] {
  return objectsOf(ctx.contract).filter(o => o.classified === 'entity')
}

/** The id field of an entity. It is the identity, not a schema field. */
export const ID = 'id'

const WARP_DRIVE = '@millwork-ts/warp-drive'

type FieldFunction = 'valueField' | 'valueArrayField' | 'shapeField' | 'shapeArrayField'

/** A call of one field function, with its import. */
function call(imports: Imports, name: FieldFunction, ...args: string[]): string {
  imports.value(WARP_DRIVE, name)
  return `${name}(${args.join(', ')})`
}

function relationField(ctx: Context, name: string, relation: Relation): string {
  const target = objectOf(ctx, relation.target)!
  const options = {
    async: false,
    inverse: relation.inverse,
    ...(ctx.config.door === 'legacy' ? {} : { linksMode: true }),
  }
  return `{ kind: '${relation.kind}', name: ${name}, type: ${literal(resourceType(target))}, options: ${literal(options)} }`
}

/** The arguments of a codec: its name, and its options when it has them. */
function codecArgs(codec: CodecRef): string[] {
  return [literal(codec.name), ...(codec.options ? [literal(codec.options)] : [])]
}

function unionArgs(union: UnionType, imports: Imports): string[] {
  return [unionClasses(union, imports), `{ discriminator: ${literal(union.discriminator)} }`]
}

/** A field of one named type, or of a list of it. */
function namedField(name: string, target: NamedType, list: boolean, imports: Imports): string {
  if (target.kind === 'enum') {
    const codec = `'${enumCodecName(target)}'`
    return call(imports, list ? 'valueArrayField' : 'valueField', name, codec)
  }
  if (target.kind === 'union') {
    const shapes = list ? 'shapeArrayField' : 'shapeField'
    return call(imports, shapes, name, ...unionArgs(target, imports))
  }
  imports.value(local('structures'), target.name)
  if (list) return call(imports, 'shapeArrayField', name, target.name)
  const single = target.classified === 'value' ? 'valueField' : 'shapeField'
  return call(imports, single, name, target.name)
}

/** One schema field expression. */
function schemaField(ctx: Context, entity: ObjectType, field: Field, imports: Imports): string {
  const name = literal(field.name)
  if (field.relation) return relationField(ctx, name, field.relation)
  const list = field.type.kind === 'array'
  const type = field.type.kind === 'array' ? field.type.of : field.type
  const target = type.kind === 'ref' ? ctx.contract.types.get(type.name) : undefined
  if (target) return namedField(name, target, list, imports)
  const codec = fieldCodec(ctx, entity.name, field)
  if (!codec) return call(imports, 'valueField', name)
  return call(imports, list ? 'valueArrayField' : 'valueField', name, ...codecArgs(codec))
}

/** The record type of a field: a relation is the target record type. */
function recordFieldType(ctx: Context, entity: ObjectType, field: Field, imports: Imports): string {
  if (field.relation) {
    const target = field.relation.target
    const base = field.relation.kind === 'hasMany' ? `${target}[]` : target
    return field.optional || field.nullable ? `${base} | null` : base
  }
  return valueType(ctx, entity.name, field, imports, 'schemas')
}

function schemaSource(ctx: Context, entity: ObjectType, imports: Imports): string {
  return [
    ...(entity.description ? [`/** ${comment(entity.description)} */`] : []),
    `export const ${entity.name}Schema = withDefaults({`,
    `  type: ${literal(resourceType(entity))},`,
    `  fields: [`,
    ...schemaFields(entity).map(f => `    ${schemaField(ctx, entity, f, imports)},`),
    `  ],`,
    `})`,
  ].join('\n')
}

function recordSource(ctx: Context, entity: ObjectType, imports: Imports): string {
  return [
    `/** The record type of ${entity.name}. */`,
    `export interface ${entity.name} {`,
    `  readonly id: string`,
    ...schemaFields(entity).map(
      f => `  ${key(f.name)}: ${recordFieldType(ctx, entity, f, imports)}`,
    ),
    `  [Type]: ${literal(resourceType(entity))}`,
    `}`,
  ].join('\n')
}

const schemaFields = (entity: ObjectType) => entity.fields.filter(f => f.name !== ID)

export function emitSchemas(ctx: Context): string | undefined {
  const entities = entitiesOf(ctx)
  if (entities.length === 0) return undefined
  const imports = new Imports()
  const legacy = ctx.config.door === 'legacy'
  imports.value(
    legacy ? '@warp-drive/legacy/model/migration-support' : '@warp-drive/core/reactive',
    'withDefaults',
  )
  imports.type('@warp-drive/core/types/symbols', 'Type')
  const body: string[] = []
  for (const entity of entities) {
    body.push(schemaSource(ctx, entity, imports), recordSource(ctx, entity, imports))
  }
  body.push(
    [
      '/** Each resource schema, for the store `schemas` (see `registerContract`). */',
      `export const schemas = [${entities.map(e => `${e.name}Schema`).join(', ')}]`,
    ].join('\n'),
  )
  return module(ctx.contract.file, imports, body)
}
