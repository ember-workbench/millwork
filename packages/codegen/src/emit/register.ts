// The register module: one call that registers the codecs and the classes.
import { enumsOf } from '../ir.js'
import { local, type Context } from './context.js'
import { structuresOf } from './millwork.js'
import { Imports, module } from './source.js'
import { entitiesOf } from './warp-drive.js'

/** The spreads of `registerCodecs`: the date codecs and the enum codecs. */
function codecSpreads(ctx: Context, files: ReadonlySet<string>, imports: Imports): string[] {
  const codecs: string[] = []
  if (ctx.config.dates) {
    imports.value(ctx.config.dates, 'codecs as dates')
    codecs.push('...dates')
  }
  if (enumsOf(ctx.contract).length > 0 && files.has('enums')) {
    imports.value(local('enums'), 'enumCodecs')
    codecs.push('...enumCodecs')
  }
  return codecs
}

/** What the module registers, with the imports of each part. */
function registered(ctx: Context, files: ReadonlySet<string>, imports: Imports) {
  const hasSchemas = files.has('schemas') && entitiesOf(ctx).length > 0
  const hasShapes = files.has('structures') && structuresOf(ctx).length > 0
  if (hasSchemas) {
    imports.value('@millwork-ts/warp-drive', 'transformations')
    imports.value(local('schemas'), 'schemas')
  }
  if (hasShapes) {
    imports.value('@millwork-ts/core', 'registerShapes')
    imports.value(local('structures'), 'structures')
  }
  return { hasSchemas, hasShapes }
}

export function emitRegister(ctx: Context, files: ReadonlySet<string>): string {
  const imports = new Imports()
  imports.value('@millwork-ts/core', 'registerCodecs')
  const codecs = codecSpreads(ctx, files, imports)
  const { hasSchemas, hasShapes } = registered(ctx, files, imports)
  const lines = [
    '/**',
    ' * Registers the codecs and the shape and value classes of the contract. Call it once,',
    ' * before the first read.',
    ...(hasSchemas
      ? [' * It gives the `schemas` and the `transformations` for the store config.']
      : []),
    ' */',
    `export function registerContract() {`,
    `  registerCodecs({ ${codecs.join(', ')} })`,
    ...(hasShapes ? ['  registerShapes(...structures)'] : []),
    ...(hasSchemas ? ['  return { schemas, transformations: transformations() }'] : []),
    '}',
  ]
  return module(ctx.contract.file, imports, [lines.join('\n')])
}
