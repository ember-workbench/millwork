// GraphQL output: a query document and a request for each root field, and a mock that runs
// each query against the schema over the mock state.
import type { ObjectType, Operation, TypeRef } from '../ir.js'
import { camel, key } from '../names.js'
import type { GraphqlDocument } from '../read/graphql.js'
import { legacyDecorators, local, objectOf, type Context } from './context.js'
import { factoryName, stateKey } from './harnessed.js'
import { Imports, literal, module } from './source.js'
import { wireName } from './wire.js'

/**
 * The selection set of a type. Relations go one level deep, with no relations below. `open` has
 * the types above this one: a type in it gives `undefined`, because its selection has no end.
 */
function selection(
  ctx: Context,
  type: TypeRef,
  depth: number,
  open: readonly string[] = [],
): string | undefined {
  const inner = type.kind === 'array' ? type.of : type
  if (inner.kind !== 'ref') return ''
  const target = ctx.contract.types.get(inner.name)
  if (target?.kind === 'enum' || !target) return ''
  if (open.includes(target.name)) return undefined
  const path = [...open, target.name]
  if (target.kind === 'union') {
    const parts = Object.values(target.members).flatMap(member => {
      const sub = selection(ctx, { kind: 'ref', name: member }, depth, path)
      return sub ? [`... on ${member} ${sub}`] : []
    })
    return `{ ${['__typename', ...parts].join(' ')} }`
  }
  const parts: string[] = []
  for (const field of target.fields) {
    if (field.relation) {
      if (depth === 0) parts.push(`${field.name} ${selection(ctx, field.type, depth + 1)}`)
      continue
    }
    const sub = selection(ctx, field.type, depth, path)
    if (sub !== undefined) parts.push(sub ? `${field.name} ${sub}` : field.name)
  }
  // A type with no field left still needs one.
  return `{ ${parts.length > 0 ? parts.join(' ') : '__typename'} }`
}

const SCALAR_ARGS: Readonly<Record<string, string>> = {
  ID: 'string',
  String: 'string',
  Int: 'number',
  Float: 'number',
  Boolean: 'boolean',
}

/** The TypeScript type of a GraphQL argument type such as `[ID!]!`. */
function argType(ctx: Context, gql: string): string {
  const list = gql.startsWith('[')
  const name = gql.replace(/[[\]!]/g, '')
  const target = ctx.contract.types.get(name)
  const base =
    SCALAR_ARGS[name] ??
    (target?.kind === 'enum'
      ? `${name}Raw`
      : target?.kind === 'object'
        ? wireName(name)
        : 'unknown')
  return list ? `${base}[]` : base
}

function documentOf(ctx: Context, op: Operation): string {
  const args = (ctx.contract.document as GraphqlDocument).args
  const vars = op.params.map(p => `$${p}: ${args[`${op.id}.${p}`]}`)
  const pass = op.params.map(p => `${p}: $${p}`)
  const kind = op.graphql!.root === 'Mutation' ? 'mutation' : 'query'
  const head = `${kind} ${op.id}${vars.length ? `(${vars.join(', ')})` : ''}`
  const call = `${op.id}${pass.length ? `(${pass.join(', ')})` : ''}`
  const sel = op.response ? selection(ctx, op.response, 0) : ''
  return `${head} { ${call}${sel ? ` ${sel}` : ''} }`
}

function entityOf(ctx: Context, type: TypeRef | undefined): ObjectType | undefined {
  const inner = type?.kind === 'array' ? type.of : type
  const target = inner?.kind === 'ref' ? objectOf(ctx, inner.name) : undefined
  return target?.classified === 'entity' ? target : undefined
}

export function emitGraphqlRequests(ctx: Context): string | undefined {
  const ops = ctx.contract.operations.filter(op => op.graphql)
  if (ops.length === 0) return undefined
  const imports = new Imports()
  const args = (ctx.contract.document as GraphqlDocument).args
  const url = `${ctx.config.baseUrl ?? ''}/graphql`
  const docs = ops.map(op => `  ${key(op.id)}: ${JSON.stringify(documentOf(ctx, op))},`)
  const requests = ops.map(op => {
    const vars = op.params.map(p => {
      const gql = args[`${op.id}.${p}`]!
      const type = argType(ctx, gql)
      const wire = type.replace(/\[\]$/, '')
      if (/(Wire|Raw)$/.test(wire)) imports.type(local('wire'), wire)
      return `${key(p)}${gql.endsWith('!') ? '' : '?'}: ${type}`
    })
    const entity = entityOf(ctx, op.response)
    const body = `JSON.stringify({ query: documents.${op.id}${vars.length ? ', variables' : ''} })`
    return [
      `  /** ${op.graphql!.root}.${op.id} */`,
      `  ${key(camel(op.id))}: (${vars.length ? `variables: { ${vars.join('; ')} }` : ''}) => ({`,
      `    url: ${literal(url)},`,
      `    method: 'POST' as const,`,
      `    headers: new Headers({ 'content-type': 'application/json' }),`,
      `    body: ${body},`,
      ...(entity ? [`    options: { contract: '${entity.name}', graphql: '${op.id}' },`] : []),
      '  }),',
    ].join('\n')
  })
  return module(ctx.contract.file, imports, [
    [
      '/** The GraphQL document of each root field. */',
      'export const documents = {',
      ...docs,
      '}',
    ].join('\n'),
    [
      '/** A request for each root field, for `store.request(...)`. */',
      'export const requests = {',
      ...requests,
      '}',
    ].join('\n'),
  ])
}

/** The resolver of one root field, over the mock state. */
function resolver(ctx: Context, op: Operation): string {
  const entity = entityOf(ctx, op.response)
  const many = op.response?.kind === 'array'
  const name = key(op.id)
  const root = op.graphql!.root
  if (entity) {
    const list = `state.${stateKey(entity)}`
    if (root === 'Query' && many) return `    ${name}: () => ${list},`
    if (root === 'Query' && op.params.includes('id')) {
      return `    ${name}: ({ id }: { id: string }) => ${list}.find(item => String(item.id) === id) ?? null,`
    }
    if (root === 'Mutation') {
      const input = op.params[0]
      return [
        `    ${name}: (${input ? 'args: Record<string, unknown>' : ''}) => {`,
        `      const record = { ...${factoryName(entity.name)}.build(), ...(${input ? `args['${input}']` : '{}'} as object), id: String(${list}.length + 1) }`,
        `      ${list}.push(record)`,
        '      return record',
        '    },',
      ].join('\n')
    }
    return `    ${name}: () => ${many ? list : `${factoryName(entity.name)}.build()`},`
  }
  const inner = op.response?.kind === 'array' ? op.response.of : op.response
  const object = inner?.kind === 'ref' ? objectOf(ctx, inner.name) : undefined
  if (object) {
    const build = `${factoryName(object.name)}.build()`
    return `    ${name}: () => ${many ? `[${build}]` : build},`
  }
  return `    ${name}: () => null,`
}

/** The GraphQL part of the mocks module: the SDL, the root value and an API harness. */
export function graphqlMockBody(ctx: Context, imports: Imports): string[] {
  const legacy = legacyDecorators(ctx)
  if (legacy) imports.value('@harnessed-ts/mock', 'http', 'json')
  else imports.value('@harnessed-ts/mock', 'Api', 'ApiHarness', 'Post', 'json')
  imports.type('@harnessed-ts/mock', 'MockRequest')
  imports.value('graphql', 'buildSchema', 'graphql')
  const sdl = (ctx.contract.document as GraphqlDocument).sdl
  const ops = ctx.contract.operations.filter(op => op.graphql)
  const base = ctx.config.baseUrl ?? ''
  const run = [
    '    const { query, variables } = body as { query: string; variables?: Record<string, unknown> }',
    '    const root = rootValue(state)',
    '    return json(await graphql({ schema, source: query, variableValues: variables, rootValue: root }))',
  ]
  const harness = legacy
    ? [
        '/** One handler that runs each GraphQL request against the schema, over the mock state. */',
        'export const harnesses = [',
        `  http.post(${literal(`${base}/graphql`)}, async ({ body, state }: MockRequest<Record<string, string>, MockState>) => {`,
        ...run.map(line => `  ${line}`),
        '  }),',
        ']',
      ]
    : [
        '/** Runs each GraphQL request against the schema, with the mock state as the root value. */',
        `@Api({ base: ${literal(base)} })`,
        'export class GraphqlApi extends ApiHarness<MockState> {',
        "  @Post('/graphql') async execute({ body, state }: MockRequest<Record<string, string>, MockState>) {",
        ...run,
        '  }',
        '}',
        '',
        '/** Each API harness: `await api.use(...harnesses)`. */',
        'export const harnesses = [GraphqlApi] as const',
      ]
  return [
    [
      '/** The GraphQL schema of the contract, for `graphqlSchema(sdl)` from `@harnessed-ts/mock/graphql`. */',
      `export const sdl = ${JSON.stringify(sdl)}`,
      '',
      'const schema = buildSchema(sdl)',
    ].join('\n'),
    [
      '/** The resolvers of the root fields, over the mock state. */',
      'function rootValue(state: MockState) {',
      '  return {',
      ...ops.map(op => resolver(ctx, op)),
      '  }',
      '}',
    ].join('\n'),
    harness.join('\n'),
  ]
}
