// The Formwright emitter: a Standard Schema validator for each shape, value and entity.
import type { Field, ObjectType, TypeRef } from '../ir.js'
import { key } from '../names.js'
import { enumCodecName, fieldCodec, local, resourceType, type Context } from './context.js'
import { structuresOf } from './millwork.js'
import { Imports, literal, module } from './source.js'
import { entitiesOf, ID } from './warp-drive.js'

/** One field of the Millwork JSON form, as source. */
function jsonField(ctx: Context, owner: string, field: Field, imports: Imports): string {
  const out: Record<string, string> = { name: literal(field.name) }
  const one = (type: TypeRef): void => {
    if (type.kind === 'scalar') {
      const codec = fieldCodec(ctx, owner, field)
      if (codec) {
        out['codec'] = literal(codec.name)
        if (codec.options) out['options'] = literal(codec.options)
      }
      return
    }
    if (type.kind !== 'ref') return
    const target = ctx.contract.types.get(type.name)
    if (target?.kind === 'enum') out['codec'] = `'${enumCodecName(target)}'`
    if (target?.kind === 'object' && target.classified !== 'entity') {
      imports.value(local('structures'), target.name)
      out['shape'] = target.name
    }
    if (target?.kind === 'union') {
      Object.values(target.members).forEach(m => imports.value(local('structures'), m))
      out['shape'] = `{ ${Object.entries(target.members)
        .map(([v, m]) => `${key(v)}: ${m}`)
        .join(', ')} }`
      out['discriminator'] = literal(target.discriminator)
    }
  }
  if (field.type.kind === 'array') {
    const of = field.type.of
    const target = of.kind === 'ref' ? ctx.contract.types.get(of.name) : undefined
    if ((target?.kind === 'object' && target.classified !== 'entity') || target?.kind === 'union') {
      one(of)
      out['array'] = 'true'
    }
  } else {
    one(field.type)
  }
  if (field.optional || field.nullable) out['optional'] = 'true'
  if (field.rules) out['rules'] = literal(field.rules)
  return `{ ${Object.entries(out)
    .map(([k, v]) => `${k}: ${v}`)
    .join(', ')} }`
}

function entityForm(ctx: Context, entity: ObjectType, imports: Imports): string {
  imports.value('@millwork-ts/core', 'shape')
  const fields = entity.fields.filter(f => f.name !== ID && !f.relation)
  return [
    `/** The form fields of a ${entity.name} record: each attribute, with no relations. */`,
    `const ${entity.name}Form = shape({`,
    `  type: ${literal(`${resourceType(entity)}~form`)},`,
    `  fields: [`,
    ...fields.map(f => `    ${jsonField(ctx, entity.name, f, imports)},`),
    `  ],`,
    `})`,
  ].join('\n')
}

export function emitValidators(ctx: Context): string | undefined {
  const structures = structuresOf(ctx)
  const entities = entitiesOf(ctx)
  if (structures.length + entities.length === 0) return undefined
  const imports = new Imports()
  imports.value('@millwork-ts/contract', 'modelSchema')
  const body: string[] = entities.map(entity => entityForm(ctx, entity, imports))
  structures.forEach(s => imports.value(local('structures'), s.name))
  body.push(
    [
      '/**',
      ' * A Standard Schema for each type, for the Formwright `@validator` argument. Each one checks',
      ' * raw JSON, a shape or value, or a record with the same fields.',
      ' */',
      'export const validators = {',
      ...entities.map(e => `  ${e.name}: modelSchema(${e.name}Form),`),
      ...structures.map(s => `  ${s.name}: modelSchema(${s.name}),`),
      '}',
    ].join('\n'),
  )
  return module(ctx.contract.file, imports, body)
}
