// The Harnessed emitter: factories, mock state and an ApiHarness class for each group.
// It writes calls to @harnessed-ts/mock and adds no mock logic of its own (plan §5.5).
import {
  objectsOf,
  type CodecRef,
  type Field,
  type ObjectType,
  type Operation,
  type ScalarType,
  type TypeRef,
} from '../ir.js'
import { camel, key, pascal, plural } from '../names.js'
import {
  entityOf,
  enumOf,
  fieldCodec,
  legacyDecorators,
  local,
  objectOf,
  resourceType,
  type Context,
} from './context.js'
import { sampleNumber, sampleString } from '../sample.js'
import { graphqlMockBody } from './graphql.js'
import { comment, Imports, literal, module } from './source.js'
import { wireName } from './wire.js'

/** The default raw value of a codec in a factory, as source. */
const CODEC_DEFAULTS: Readonly<Record<string, string>> = {
  uuid: "seq(n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`)",
  ulid: "seq(n => `01ARZ3NDEKTSV4RRFFQ69G5F${String(n).padStart(2, '0')}`)",
  email: 'seq(n => `user${n}@example.com`)',
  url: "'https://example.com/'",
  datetime: "'2026-01-01T00:00:00Z'",
  date: "'2026-01-01'",
  time: "'12:00:00'",
  duration: "'PT1H'",
  decimal: "'1.00'",
  bigint: "'1'",
  country: "'US'",
  'currency-code': "'USD'",
  language: "'en'",
  locale: "'en-US'",
  'time-zone': "'UTC'",
  latlng: '{ lat: 0, lng: 0 }',
  percent: '0',
}

export function factoryName(name: string): string {
  return `${camel(name)}Factory`
}

/** The state key of an entity: `orders`. */
export function stateKey(entity: ObjectType): string {
  return plural(camel(entity.name))
}

/** The factory default of one field, as source, or `undefined` to leave it out. */
function fieldDefault(
  ctx: Context,
  owner: ObjectType,
  field: Field,
  imports: Imports,
): string | undefined {
  if (field.name === 'id' && owner.classified === 'entity') {
    const codec = fieldCodec(ctx, owner.name, field)
    if (codec?.name === 'uuid') return CODEC_DEFAULTS['uuid']
    imports.value('@harnessed-ts/mock', 'seq')
    return 'seq(n => String(n))'
  }
  if (field.example !== undefined) return literal(field.example)
  if (field.default !== undefined) return literal(field.default)
  if (field.constant !== undefined) return literal(field.constant)
  if (field.optional) return undefined
  return typeDefault({ ctx, owner, field, imports }, field.type)
}

/** What the default of one field needs. */
interface Defaulted {
  readonly ctx: Context
  readonly owner: ObjectType
  readonly field: Field
  readonly imports: Imports
}

function codecDefault(codec: CodecRef, imports: Imports): string | undefined {
  if (codec.name === 'money') {
    return codec.options?.['wire'] === 'minor'
      ? "{ amount: 100, currency: 'USD' }"
      : "{ amount: '1.00', currency: 'USD' }"
  }
  const known = CODEC_DEFAULTS[codec.name]
  if (known?.startsWith('seq(')) imports.value('@harnessed-ts/mock', 'seq')
  return known
}

function stringDefault({ ctx, owner, field }: Defaulted): string {
  const sample = sampleString(field.name, field.rules ?? {})
  if (sample === undefined) {
    ctx.warn?.(
      `${owner.name}.${field.name}: the factory cannot make a value for the pattern ${field.rules?.pattern}; add an "example" to the contract`,
    )
  }
  return literal(sample ?? field.name)
}

/** The default of a leaf with no codec, or with a codec that has no default. */
function leafDefault(at: Defaulted, { json, sample }: ScalarType): string {
  if (sample !== undefined) return literal(sample)
  if (json === 'string') return stringDefault(at)
  if (json === 'integer' || json === 'number') {
    return String(sampleNumber(at.field.rules ?? {}, json === 'integer'))
  }
  return json === 'boolean' ? 'false' : 'null'
}

function scalarDefault(at: Defaulted, type: ScalarType): string {
  const codec = fieldCodec(at.ctx, at.owner.name, at.field) ?? type.codec
  return (codec && codecDefault(codec, at.imports)) || leafDefault(at, type)
}

function refDefault(ctx: Context, name: string): string {
  const target = ctx.contract.types.get(name)
  if (target?.kind === 'enum') return literal(target.members[0]!.value)
  const built = target?.kind === 'union' ? Object.values(target.members)[0]! : name
  return `() => ${factoryName(built)}.build()`
}

/** A JSON:API relation is the id (or the ids) of the target. */
function typeDefault(at: Defaulted, type: TypeRef): string {
  const { ctx, field } = at
  const relation = ctx.contract.kind === 'jsonapi' ? field.relation : undefined
  if (relation) return relation.kind === 'hasMany' ? '[]' : "'1'"
  if (type.kind === 'scalar') return scalarDefault(at, type)
  if (type.kind === 'ref') return refDefault(ctx, type.name)
  if (!field.rules?.minItems) return '[]'
  const item = typeDefault({ ...at, field: { ...field, rules: {} } }, type.of)
  return `() => [${item.replace(/^\(\) => /, '')}]`
}

function factorySource(ctx: Context, object: ObjectType, imports: Imports): string {
  imports.value('@harnessed-ts/mock', 'defineFactory')
  imports.type(local('wire'), wireName(object.name))
  const entries = object.fields
    .map(field => [field, fieldDefault(ctx, object, field, imports)] as const)
    .filter(([, value]) => value !== undefined)
    .map(([field, value]) => `  ${key(field.name)}: ${value},`)
  const enumField =
    object.classified === 'entity' ? object.fields.find(f => enumOf(ctx, f.type)) : undefined
  const target = enumField ? enumOf(ctx, enumField.type) : undefined
  const traits = target
    ? `, {\n  traits: {\n${target.members.map(m => `    ${key(m.value)}: { ${key(enumField!.name)}: ${literal(m.value)} as const },`).join('\n')}\n  },\n}`
    : ''
  const traitType = target ? `, ${target.members.map(m => literal(m.value)).join(' | ')}` : ''
  return [
    `/** Builds ${object.name} wire data. Each build has the next sequence number. */`,
    `export const ${factoryName(object.name)} = defineFactory<${wireName(object.name)}${traitType}>({`,
    ...entries,
    `}${traits})`,
  ].join('\n')
}

/** The arguments and the body lines of one mock route. */
interface Route {
  /** The members that the route takes from the request, or none. */
  readonly takes: readonly string[]
  readonly lines: readonly string[]
}

/** What the routes of one operation on an entity need. */
interface EntityRoute {
  readonly ctx: Context
  readonly op: Operation
  readonly entity: ObjectType
  readonly imports: Imports
  /** The state list of the entity: `state.orders`. */
  readonly list: string
}

/** The reply with an entity record or a list: JSON, or a JSON:API document. */
function reply({ ctx, entity, imports }: EntityRoute, value: string, isNew = false): string {
  if (ctx.contract.kind === 'jsonapi') {
    imports.value('@harnessed-ts/mock', 'json')
    const status = isNew ? ', status: 201' : ''
    return `json(jsonApiDocument('${entity.name}', ${value}), { headers: JSON_API${status} })`
  }
  const helper = isNew ? 'created' : 'json'
  imports.value('@harnessed-ts/mock', helper)
  return `${helper}(${value})`
}

/** The request body as the fields of a record. */
function bodyFields({ ctx }: EntityRoute): string {
  return ctx.contract.kind === 'jsonapi' ? 'attributesOf(body)' : '(body as object)'
}

function findRoute(at: EntityRoute, id: string): Route {
  at.imports.value('@harnessed-ts/mock', 'notFound')
  return {
    takes: ['params', 'state'],
    lines: [
      `const record = ${at.list}.find(item => String(item.id) === params.${id})`,
      `return record ? ${reply(at, 'record')} : notFound()`,
    ],
  }
}

function createRoute(at: EntityRoute): Route {
  const build = `${factoryName(at.entity.name)}.build()`
  return {
    takes: ['body', 'state'],
    lines: [
      `const record = { ...${build}, ...${bodyFields(at)}, id: String(${at.list}.length + 1) }`,
      `${at.list}.push(record)`,
      `return ${reply(at, 'record', true)}`,
    ],
  }
}

/** The lines that find the index of a record, or stop with a 404. */
function indexLines({ imports, list }: EntityRoute, id: string): string[] {
  imports.value('@harnessed-ts/mock', 'notFound')
  return [
    `const at = ${list}.findIndex(item => String(item.id) === params.${id})`,
    `if (at === -1) return notFound()`,
  ]
}

function updateRoute(at: EntityRoute, id: string): Route {
  return {
    takes: ['body', 'params', 'state'],
    lines: [
      ...indexLines(at, id),
      `const record = { ...${at.list}[at]!, ...${bodyFields(at)} }`,
      `${at.list}[at] = record`,
      `return ${reply(at, 'record')}`,
    ],
  }
}

function deleteRoute(at: EntityRoute, id: string): Route {
  at.imports.value('@harnessed-ts/mock', 'noContent')
  return {
    takes: ['params', 'state'],
    lines: [...indexLines(at, id), `${at.list}.splice(at, 1)`, 'return noContent()'],
  }
}

/** The routes that name one record with a path parameter. */
const RECORD_ROUTES: ReadonlyMap<Operation['method'], (at: EntityRoute, id: string) => Route> =
  new Map([
    ['GET', findRoute],
    ['PUT', updateRoute],
    ['PATCH', updateRoute],
    ['DELETE', deleteRoute],
  ])

function entityRoute(at: EntityRoute): Route {
  const { op } = at
  const many = op.response?.kind === 'array'
  if (op.method === 'POST') return createRoute(at)
  const id = op.params.at(-1)
  const route = op.method === 'GET' && many ? undefined : RECORD_ROUTES.get(op.method)
  if (route && id) return route(at, id)
  return many
    ? { takes: ['state'], lines: [`return ${reply(at, at.list)}`] }
    : { takes: [], lines: [`return ${reply(at, `${factoryName(at.entity.name)}.build()`)}`] }
}

/** A route with no entity: it builds the response object, or it has no content. */
function plainRoute(ctx: Context, op: Operation, imports: Imports): Route {
  const target = op.response?.kind === 'ref' ? objectOf(ctx, op.response.name) : undefined
  imports.value('@harnessed-ts/mock', target ? 'json' : 'noContent')
  const value = target ? `json(${factoryName(target.name)}.build())` : 'noContent()'
  return { takes: [], lines: [`return ${value}`] }
}

/** The one parameter of a route function, with its type. */
function routeSignature(op: Operation, { takes }: Route): string {
  const params =
    op.params.length > 0
      ? `{ ${op.params.map(p => `${key(p)}: string`).join('; ')} }`
      : 'Record<string, string>'
  const name = takes.length > 0 ? `{ ${takes.join(', ')} }` : '_request'
  return `${name}: MockRequest<${params}, MockState>`
}

/** One route method of an API harness, or one `http` handler. */
function routeSource(ctx: Context, op: Operation, imports: Imports): string {
  const decorator = pascal(op.method.toLowerCase())
  const legacy = legacyDecorators(ctx)
  imports.value('@harnessed-ts/mock', legacy ? 'http' : decorator)
  imports.type('@harnessed-ts/mock', 'MockRequest')
  const entity =
    entityOf(ctx, op.response) ?? (op.method === 'DELETE' ? entityOfPath(ctx, op) : undefined)
  const route = entity
    ? entityRoute({ ctx, op, entity, imports, list: `state.${stateKey(entity)}` })
    : plainRoute(ctx, op, imports)
  const signature = routeSignature(op, route)
  const lines = route.lines.map(line => `    ${line}`)
  if (legacy) {
    return [
      `  // ${op.method} ${op.path} (${op.id})`,
      `  http.${op.method.toLowerCase()}(${literal((ctx.config.baseUrl ?? '') + op.path)}, (${signature}) => {`,
      ...lines,
      '  }),',
    ].join('\n')
  }
  return [
    `  /** ${comment(`${op.method} ${op.path} (${op.id})`)} */`,
    `  @${decorator}(${literal(op.path)}) ${camel(op.id)}(${signature}) {`,
    ...lines,
    '  }',
  ].join('\n')
}

/** The entity of a path such as `/orders/:id`, from the GET of the same path. */
function entityOfPath(ctx: Context, op: Operation): ObjectType | undefined {
  const get = ctx.contract.operations.find(o => o.path === op.path && o.method === 'GET')
  return entityOf(ctx, get?.response)
}

/** The mock state: a list of wire records for each entity. */
function stateSource(entities: ObjectType[], imports: Imports): string[] {
  entities.forEach(e => imports.type(local('wire'), wireName(e.name)))
  return [
    [
      '/** The mock state: the wire records of each entity. Pass it as `mock(env, { state })`. */',
      'export interface MockState {',
      ...entities.map(e => `  ${stateKey(e)}: ${wireName(e.name)}[]`),
      '}',
    ].join('\n'),
    [
      '/** An empty mock state. */',
      'export function emptyState(): MockState {',
      `  return { ${entities.map(e => `${stateKey(e)}: []`).join(', ')} }`,
      '}',
    ].join('\n'),
  ]
}

/** The operations of each group, in the order of the first operation of the group. */
function groupsOf(ctx: Context): Map<string, Operation[]> {
  const groups = new Map<string, Operation[]>()
  for (const op of ctx.contract.operations)
    groups.set(op.group, [...(groups.get(op.group) ?? []), op])
  return groups
}

/** One list of `http` handlers, for an app with legacy decorators. */
function handlerSource(ctx: Context, imports: Imports): string {
  const ops = [...groupsOf(ctx).values()].flat()
  return [
    '/** A handler for each operation of the contract, over the mock state: `await api.use(...harnesses)`. */',
    'export const harnesses = [',
    ...ops.map(op => routeSource(ctx, op, imports)),
    ']',
  ].join('\n')
}

/** One API harness class for each group, and the list of the classes. */
function harnessSource(ctx: Context, imports: Imports): string[] {
  const groups = groupsOf(ctx)
  const className = (group: string) => `${pascal(group)}Api`
  const classes = [...groups].map(([group, ops]) =>
    [
      `/** The ${comment(group)} routes of the contract, over the mock state. */`,
      `@Api({ base: ${literal(ctx.config.baseUrl ?? '')} })`,
      `export class ${className(group)} extends ApiHarness<MockState> {`,
      ops.map(op => routeSource(ctx, op, imports)).join('\n\n'),
      '}',
    ].join('\n'),
  )
  return [
    ...classes,
    [
      '/** Each API harness: `await api.use(...harnesses)`. */',
      `export const harnesses = [${[...groups.keys()].map(className).join(', ')}] as const`,
    ].join('\n'),
  ]
}

function documentSource(ctx: Context, imports: Imports): string {
  imports.type('@harnessed-ts/mock', 'OpenApiDocument')
  return [
    `const document = ${JSON.stringify(ctx.contract.document)}`,
    '',
    '/** The contract document, for `mock(env, { openapi })`: each exchange is checked against it. */',
    'export const openapi: OpenApiDocument = document',
  ].join('\n')
}

/** The routes over the mock state, and the contract document. */
function apiSource(ctx: Context, imports: Imports): string[] {
  if (ctx.contract.kind === 'graphql') return graphqlMockBody(ctx, imports)
  const routes = legacyDecorators(ctx) ? [handlerSource(ctx, imports)] : harnessSource(ctx, imports)
  return [...routes, documentSource(ctx, imports)]
}

export function emitMocks(ctx: Context): string | undefined {
  const objects = objectsOf(ctx.contract)
  if (objects.length === 0) return undefined
  const imports = new Imports()
  const factories = () => objects.map(object => factorySource(ctx, object, imports))
  // A JSON Schema has no operations: the mocks are the factories only (FR-6).
  if (ctx.contract.kind === 'json-schema') return module(ctx.contract.file, imports, factories())
  if (!legacyDecorators(ctx)) imports.value('@harnessed-ts/mock', 'Api', 'ApiHarness')
  const entities = objects.filter(o => o.classified === 'entity')
  return module(ctx.contract.file, imports, [
    ...stateSource(entities, imports),
    ...(ctx.contract.kind === 'jsonapi' ? [jsonApiHelpers(ctx, entities)] : []),
    ...factories(),
    ...apiSource(ctx, imports),
  ])
}

const RESOURCE_HELPERS = [
  'type WireRecord = { id: string | number } & Record<string, unknown>',
  '',
  'function resource(entity: string, wire: object) {',
  '  const record = wire as WireRecord',
  '  const { type, relations } = resources[entity]!',
  '  const attributes: Record<string, unknown> = {}',
  '  const relationships: Record<string, { data: unknown }> = {}',
  '  for (const [name, value] of Object.entries(record)) {',
  "    if (name === 'id') continue",
  '    const target = relations[name]',
  '    if (!target) attributes[name] = value',
  '    else if (Array.isArray(value)) relationships[name] = { data: value.map(id => ({ type: target, id: String(id) })) }',
  '    else relationships[name] = { data: value == null ? null : { type: target, id: String(value) } }',
  '  }',
  '  return { type, id: String(record.id), attributes, relationships }',
  '}',
  '',
  '/** A JSON:API document for one wire record or a list. */',
  'function jsonApiDocument(entity: string, records: object | readonly object[]) {',
  '  const data = Array.isArray(records)',
  '    ? records.map(record => resource(entity, record as object))',
  '    : resource(entity, records)',
  '  return { data }',
  '}',
]

const ATTRIBUTES_HELPER = [
  '',
  '/** The attributes of a JSON:API request body. */',
  'function attributesOf(body: unknown): Record<string, unknown> {',
  '  const data = (body as { data?: { attributes?: Record<string, unknown> } } | null)?.data',
  '  return data?.attributes ?? {}',
  '}',
]

/** The JSON:API helpers of the mocks: a document for wire records, and the attributes of a body. */
function jsonApiHelpers(ctx: Context, entities: ObjectType[]): string {
  const writes = ctx.contract.operations.some(op => ['POST', 'PUT', 'PATCH'].includes(op.method))
  const relations = Object.fromEntries(
    entities.map(e => [
      e.name,
      {
        type: resourceType(e),
        relations: Object.fromEntries(
          e.fields
            .filter(f => f.relation)
            .map(f => [f.name, resourceType(objectOf(ctx, f.relation!.target)!)]),
        ),
      },
    ]),
  )
  return [
    "const JSON_API = { 'content-type': 'application/vnd.api+json' }",
    '',
    '/** The resource type and the relations (field to resource type) of each entity. */',
    `const resources: Record<string, { type: string; relations: Record<string, string> }> = ${literal(relations)}`,
    '',
    ...RESOURCE_HELPERS,
    ...(writes ? ATTRIBUTES_HELPER : []),
  ].join('\n')
}
