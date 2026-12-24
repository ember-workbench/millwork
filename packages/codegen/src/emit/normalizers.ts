// The normalizers (ADR 0017) and the request builders.
import type { Operation, TypeRef } from '../ir.js'
import { camel, identifier, key } from '../names.js'
import { local, objectOf, resourceType, type Context } from './context.js'
import { emitGraphqlRequests } from './graphql.js'
import { comment, Imports, literal, module } from './source.js'
import { entitiesOf } from './warp-drive.js'
import { wireName } from './wire.js'

/** The entity map: the data that `toJsonApi` walks. */
export function emitNormalizers(ctx: Context): string | undefined {
  const entities = entitiesOf(ctx)
  if (entities.length === 0) return undefined
  const imports = new Imports()
  imports.value('@millwork-ts/contract', 'contractHandler')
  imports.type('@millwork-ts/contract', 'EntityMap')
  const map = Object.fromEntries(
    entities.map(entity => [
      entity.name,
      {
        type: resourceType(entity),
        relations: Object.fromEntries(
          entity.fields
            .filter(f => f.relation)
            .map(f => [
              f.name,
              { target: f.relation!.target, many: f.relation!.kind === 'hasMany' },
            ]),
        ),
      },
    ]),
  )
  return module(ctx.contract.file, imports, [
    [
      '/** Each entity: its resource type and its relations. `toJsonApi` walks a response with it. */',
      `export const entities: EntityMap = ${literal(map)}`,
    ].join('\n'),
    [
      '/**',
      ' * The RequestManager handler that turns a response into a JSON:API document. Put it before',
      ' * `Fetch`: `manager.use([contractRequests, Fetch])`.',
      ' */',
      'export const contractRequests = contractHandler(entities)',
    ].join('\n'),
  ])
}

function entityName(ctx: Context, type: TypeRef | undefined): string | undefined {
  const inner = type?.kind === 'array' ? type.of : type
  const target = inner?.kind === 'ref' ? objectOf(ctx, inner.name) : undefined
  return target?.classified === 'entity' ? target.name : undefined
}

function requestSource(ctx: Context, op: Operation, imports: Imports): string {
  const args = op.params.map(p => `${identifier(p)}: string`)
  const body = op.requestBody?.kind === 'ref' ? op.requestBody.name : undefined
  if (body) {
    imports.type(local('wire'), wireName(body))
    args.push(`body: ${wireName(body)}`)
  } else if (op.requestBody) {
    args.push('body: unknown')
  }
  const base = ctx.config.baseUrl ?? ''
  // Only a name in `params` is a parameter: `/orders:batchGet` has none.
  const path = op.path
    .replace(/[`\\]|\$\{/g, '\\$&')
    .replace(/:([A-Za-z0-9_]+)/g, (text, name: string) =>
      op.params.includes(name) ? `\${encodeURIComponent(${identifier(name)})}` : text,
    )
  const entity = entityName(ctx, op.response)
  const jsonapi = ctx.contract.kind === 'jsonapi'
  const contentType = jsonapi ? 'application/vnd.api+json' : 'application/json'
  const fields = [
    `url: \`${base}${path}\``,
    `method: '${op.method}' as const`,
    ...(op.requestBody
      ? [
          `headers: new Headers({ 'content-type': '${contentType}' })`,
          `body: JSON.stringify(${body || op.requestBody ? 'body' : 'undefined'})`,
        ]
      : []),
    ...(entity && !jsonapi ? [`options: { contract: '${entity}' }`] : []),
  ]
  return [
    `  /** ${comment(`${op.method} ${op.path}`)} */`,
    `  ${key(camel(op.id))}: (${args.join(', ')}) => ({`,
    ...fields.map(f => `    ${f},`),
    '  }),',
  ].join('\n')
}

/** A request builder for each operation: `store.request(requests.getOrder('1'))`. */
export function emitRequests(ctx: Context): string | undefined {
  if (ctx.contract.kind === 'graphql') return emitGraphqlRequests(ctx)
  const ops = ctx.contract.operations.filter(op => !op.graphql)
  if (ops.length === 0) return undefined
  const imports = new Imports()
  return module(ctx.contract.file, imports, [
    [
      '/** A request for each operation of the contract, for `store.request(...)`. */',
      'export const requests = {',
      ...ops.map(op => requestSource(ctx, op, imports)),
      '}',
    ].join('\n'),
  ])
}
