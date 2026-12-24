// The Formwright emitter: a Standard Schema validator for each shape, value and entity.
import type { CodecRef, Field, NamedType, ObjectType } from '../ir.js'
import {
  enumCodecName,
  fieldCodec,
  local,
  resourceType,
  unionClasses,
  type Context,
} from './context.js'
import { structuresOf } from './millwork.js'
import { Imports, literal, module } from './source.js'
import { entitiesOf, ID } from './warp-drive.js'

type Parts = Record<string, string>

/** The parts of a field that names an enum, a class or a union. An entity gives none. */
function namedParts(target: NamedType, imports: Imports): Parts {
  if (target.kind === 'enum') return { codec: `'${enumCodecName(target)}'` }
  if (target.kind === 'union') {
    return {
      shape: unionClasses(target, imports),
      discriminator: literal(target.discriminator),
    }
  }
  if (target.classified === 'entity') return {}
  imports.value(local('structures'), target.name)
  return { shape: target.name }
}

function codecParts(codec: CodecRef | undefined): Parts {
  if (!codec) return {}
  return {
    codec: literal(codec.name),
    ...(codec.options ? { options: literal(codec.options) } : {}),
  }
}

/** The parts that come from the type of a field. */
function typeParts(ctx: Context, owner: string, field: Field, imports: Imports): Parts {
  const { type } = field
  const inner = type.kind === 'array' ? type.of : type
  const target = inner.kind === 'ref' ? ctx.contract.types.get(inner.name) : undefined
  if (type.kind !== 'array') {
    if (target) return namedParts(target, imports)
    return type.kind === 'scalar' ? codecParts(fieldCodec(ctx, owner, field)) : {}
  }
  // A list of enums, codecs or entities has no check of its members.
  const parts = target && target.kind !== 'enum' ? namedParts(target, imports) : {}
  return 'shape' in parts ? { ...parts, array: 'true' } : {}
}

/** One field of the Millwork JSON form, as source. */
function jsonField(ctx: Context, owner: string, field: Field, imports: Imports): string {
  const out: Parts = {
    name: literal(field.name),
    ...typeParts(ctx, owner, field, imports),
    ...(field.optional || field.nullable ? { optional: 'true' } : {}),
    ...(field.rules ? { rules: literal(field.rules) } : {}),
  }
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
