// The Real Enums emitter: one class for each enum, and the codec and name maps.
import { enumsOf } from '../ir.js'
import { camel } from '../names.js'
import { enumCodecName, legacyDecorators, type Context } from './context.js'
import { comment, Imports, literal, module } from './source.js'

export function emitEnums(ctx: Context): string | undefined {
  const enums = enumsOf(ctx.contract)
  if (enums.length === 0) return undefined
  const imports = new Imports()
  imports.value('@real-enums/core', 'Enum')
  imports.value('@millwork-ts/contract', 'enumCodec')
  const accessors = ctx.config.enumAccessors ?? true
  if (accessors) imports.value('@real-enums/core', 'is')
  const body = enums.map(type => {
    const lines = [
      ...(type.description ? [`/** ${comment(type.description)} */`] : []),
      `export class ${type.name} extends Enum {`,
      ...type.members.map(m => `  static ${m.name} = ${type.name}.of(${literal(m.value)})`),
      ...(accessors
        ? [
            '',
            ...type.members.map(m =>
              legacyDecorators(ctx)
                ? `  @is() declare is${m.name}: boolean`
                : `  @is() accessor is${m.name}!: boolean`,
            ),
          ]
        : []),
      '}',
    ]
    return lines.join('\n')
  })
  body.push(
    [
      '/** The Millwork codec of each enum, by its registered name. `registerContract` registers them. */',
      'export const enumCodecs = {',
      ...enums.map(t => `  '${enumCodecName(t)}': enumCodec(${t.name}, '${enumCodecName(t)}'),`),
      '}',
    ].join('\n'),
    [
      '/** Each enum class by its name, for `enumTransformations` from `@real-enums/warp-drive`. */',
      'export const enumClasses = {',
      ...enums.map(t => `  '${enumCodecName(t)}': ${t.name},`),
      '}',
    ].join('\n'),
    ...enums.map(t => `export const ${camel(t.name)}Codec = enumCodecs['${enumCodecName(t)}']`),
  )
  return module(ctx.contract.file, imports, body)
}
