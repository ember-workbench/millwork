// The wire types: the raw JSON of each object, for the mocks, the factories and the normalizers.
import { enumsOf, objectsOf, type Field, type TypeRef } from '../ir.js'
import { key } from '../names.js'
import { codecType, fieldCodec, type Context } from './context.js'
import { Imports, literal, module } from './source.js'

export function wireName(name: string): string {
  return `${name}Wire`
}

/** The raw JSON type of a field. A JSON:API relation is the id (or the ids) of the target. */
export function wireType(ctx: Context, owner: string, field: Field, imports: Imports): string {
  if (field.relation && ctx.contract.kind === 'jsonapi') {
    return field.relation.kind === 'hasMany' ? 'string[]' : 'string'
  }
  const inner = (type: TypeRef, top: boolean): string => {
    if (type.kind === 'array') {
      const of = inner(type.of, false)
      return `${of.includes('|') ? `(${of})` : of}[]`
    }
    if (type.kind === 'scalar') {
      const codec = top ? fieldCodec(ctx, owner, field) : type.codec
      if (codec) return codecType(ctx, codec, imports, 'RawOf')
      return type.json === 'integer' ? 'number' : type.json
    }
    const target = ctx.contract.types.get(type.name)
    if (target?.kind === 'enum') return `${target.name}Raw`
    if (target?.kind === 'union') return Object.values(target.members).map(wireName).join(' | ')
    return wireName(type.name)
  }
  const base = inner(field.type, true)
  return field.nullable ? `${base} | null` : base
}

export function emitWire(ctx: Context): string | undefined {
  const objects = objectsOf(ctx.contract)
  const enums = enumsOf(ctx.contract)
  if (objects.length + enums.length === 0) return undefined
  const imports = new Imports()
  const body: string[] = []
  for (const type of enums) {
    body.push(
      `export type ${type.name}Raw = ${type.members.map(m => literal(m.value)).join(' | ')}`,
    )
  }
  for (const object of objects) {
    body.push(
      [
        `/** The raw JSON of ${object.name}. */`,
        `export interface ${wireName(object.name)} {`,
        ...object.fields.map(
          f =>
            `  ${key(f.name)}${f.optional ? '?' : ''}: ${wireType(ctx, object.name, f, imports)}`,
        ),
        '}',
      ].join('\n'),
    )
  }
  return module(ctx.contract.file, imports, body)
}
