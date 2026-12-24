// The WarpDrive emitter: a resource schema and a record type for each entity (ADR 0014).
import { objectsOf, type Field, type ObjectType } from '../ir.js'
import { key } from '../names.js'
import {
  enumCodecName,
  fieldCodec,
  local,
  objectOf,
  resourceType,
  valueType,
  type Context,
} from './context.js'
import { comment, Imports, literal, module } from './source.js'

export function entitiesOf(ctx: Context): ObjectType[] {
  return objectsOf(ctx.contract).filter(o => o.classified === 'entity')
}

/** The id field of an entity. It is the identity, not a schema field. */
export const ID = 'id'

/** One schema field expression. */
function schemaField(ctx: Context, entity: ObjectType, field: Field, imports: Imports): string {
  const name = literal(field.name)
  if (field.relation) {
    const target = objectOf(ctx, field.relation.target)!
    const legacy = ctx.config.door === 'legacy'
    const options = {
      async: false,
      inverse: field.relation.inverse,
      ...(legacy ? {} : { linksMode: true }),
    }
    return `{ kind: '${field.relation.kind}', name: ${name}, type: ${literal(resourceType(target))}, options: ${literal(options)} }`
  }
  const wd = '@millwork-ts/warp-drive'
  const type = field.type
  if (type.kind === 'array') {
    const of = type.of
    const target = of.kind === 'ref' ? ctx.contract.types.get(of.name) : undefined
    if (target?.kind === 'object') {
      imports.value(wd, 'shapeArrayField')
      imports.value(local('structures'), target.name)
      return `shapeArrayField(${name}, ${target.name})`
    }
    if (target?.kind === 'union') {
      imports.value(wd, 'shapeArrayField')
      Object.values(target.members).forEach(m => imports.value(local('structures'), m))
      const map = Object.entries(target.members)
        .map(([v, m]) => `${key(v)}: ${m}`)
        .join(', ')
      return `shapeArrayField(${name}, { ${map} }, { discriminator: ${literal(target.discriminator)} })`
    }
    if (target?.kind === 'enum') {
      imports.value(wd, 'valueArrayField')
      return `valueArrayField(${name}, '${enumCodecName(target)}')`
    }
    const codec = fieldCodec(ctx, entity.name, field)
    if (codec) {
      imports.value(wd, 'valueArrayField')
      return `valueArrayField(${name}, ${literal(codec.name)}${codec.options ? `, ${literal(codec.options)}` : ''})`
    }
    imports.value(wd, 'valueField')
    return `valueField(${name})`
  }
  if (type.kind === 'ref') {
    const target = ctx.contract.types.get(type.name)
    if (target?.kind === 'enum') {
      imports.value(wd, 'valueField')
      return `valueField(${name}, '${enumCodecName(target)}')`
    }
    if (target?.kind === 'union') {
      imports.value(wd, 'shapeField')
      Object.values(target.members).forEach(m => imports.value(local('structures'), m))
      const map = Object.entries(target.members)
        .map(([v, m]) => `${key(v)}: ${m}`)
        .join(', ')
      return `shapeField(${name}, { ${map} }, { discriminator: ${literal(target.discriminator)} })`
    }
    if (target?.kind === 'object') {
      imports.value(local('structures'), target.name)
      if (target.classified === 'value') {
        imports.value(wd, 'valueField')
        return `valueField(${name}, ${target.name})`
      }
      imports.value(wd, 'shapeField')
      return `shapeField(${name}, ${target.name})`
    }
  }
  const codec = fieldCodec(ctx, entity.name, field)
  imports.value(wd, 'valueField')
  if (!codec) return `valueField(${name})`
  return `valueField(${name}, ${literal(codec.name)}${codec.options ? `, ${literal(codec.options)}` : ''})`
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
    const fields = entity.fields.filter(f => f.name !== ID)
    body.push(
      [
        ...(entity.description ? [`/** ${comment(entity.description)} */`] : []),
        `export const ${entity.name}Schema = withDefaults({`,
        `  type: ${literal(resourceType(entity))},`,
        `  fields: [`,
        ...fields.map(f => `    ${schemaField(ctx, entity, f, imports)},`),
        `  ],`,
        `})`,
      ].join('\n'),
    )
    body.push(
      [
        `/** The record type of ${entity.name}. */`,
        `export interface ${entity.name} {`,
        `  readonly id: string`,
        ...fields.map(f => `  ${key(f.name)}: ${recordFieldType(ctx, entity, f, imports)}`),
        `  [Type]: ${literal(resourceType(entity))}`,
        `}`,
      ].join('\n'),
    )
  }
  body.push(
    [
      '/** Each resource schema, for the store `schemas` (see `registerContract`). */',
      `export const schemas = [${entities.map(e => `${e.name}Schema`).join(', ')}]`,
    ].join('\n'),
  )
  return module(ctx.contract.file, imports, body)
}
