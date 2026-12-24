// The Harnessed emitter: factories, mock state and an ApiHarness class for each group.
// It writes calls to @harnessed-ts/mock and adds no mock logic of its own (plan §5.5).
import { objectsOf, type Field, type ObjectType, type Operation, type TypeRef } from '../ir.js'
import { camel, key, pascal, plural } from '../names.js'
import {
  enumOf,
  fieldCodec,
  legacyDecorators,
  local,
  objectOf,
  resourceType,
  type Context,
} from './context.js'
import { sampleString } from '../sample.js'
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

/** A number that the rules of a field accept. */
function sampleNumber(field: Field): number {
  const rules = field.rules ?? {}
  if (rules.minimum !== undefined) return rules.minimum
  if (rules.exclusiveMinimum !== undefined) return rules.exclusiveMinimum + (rules.multipleOf ?? 1)
  if (rules.maximum !== undefined && rules.maximum < 1) return rules.maximum
  if (rules.exclusiveMaximum !== undefined && rules.exclusiveMaximum <= 1) {
    return rules.exclusiveMaximum - (rules.multipleOf ?? 1)
  }
  return 1
}

export function factoryName(name: string): string {
  return `${camel(name)}Factory`
}

/** The state key of an entity: `orders`. */
export function stateKey(entity: ObjectType): string {
  return plural(camel(entity.name))
}

function entityOfType(ctx: Context, type: TypeRef | undefined): ObjectType | undefined {
  const inner = type?.kind === 'array' ? type.of : type
  const target = inner?.kind === 'ref' ? objectOf(ctx, inner.name) : undefined
  return target?.classified === 'entity' ? target : undefined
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
  return typeDefault(ctx, owner, field, field.type, imports)
}

function typeDefault(
  ctx: Context,
  owner: ObjectType,
  field: Field,
  type: TypeRef,
  imports: Imports,
): string {
  if (field.relation && ctx.contract.kind === 'jsonapi') {
    return field.relation.kind === 'hasMany' ? '[]' : "'1'"
  }
  if (type.kind === 'array') {
    const min = field.rules?.minItems ?? 0
    if (min === 0) return '[]'
    const item = typeDefault(ctx, owner, { ...field, rules: {} }, type.of, imports)
    return `() => [${item.startsWith('() => ') ? item.slice('() => '.length) : item}]`
  }
  if (type.kind === 'scalar') {
    const codec = type === field.type ? fieldCodec(ctx, owner.name, field) : type.codec
    if (codec?.name === 'money') {
      return codec.options?.['wire'] === 'minor'
        ? "{ amount: 100, currency: 'USD' }"
        : "{ amount: '1.00', currency: 'USD' }"
    }
    const known = codec ? CODEC_DEFAULTS[codec.name] : undefined
    if (known) {
      if (known.startsWith('seq(')) imports.value('@harnessed-ts/mock', 'seq')
      return known
    }
    if (type.json === 'integer' || type.json === 'number') return String(sampleNumber(field))
    if (type.json === 'boolean') return 'false'
    if (type.json === 'string') {
      const sample = sampleString(field.name, field.rules ?? {})
      if (sample === undefined) {
        ctx.warn?.(
          `${owner.name}.${field.name}: the factory cannot make a value for the pattern ${field.rules?.pattern}; add an "example" to the contract`,
        )
      }
      return literal(sample ?? field.name)
    }
    return 'null'
  }
  const target = ctx.contract.types.get(type.name)
  if (target?.kind === 'enum') return literal(target.members[0]!.value)
  if (target?.kind === 'union') {
    const first = Object.values(target.members)[0]!
    return `() => ${factoryName(first)}.build()`
  }
  return `() => ${factoryName(type.name)}.build()`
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

/** The route path with `:param` segments. */
function routeOf(op: Operation): string {
  return op.path
}

/** One route method of an API harness. */
function routeSource(ctx: Context, op: Operation, imports: Imports): string {
  const decorator = pascal(op.method.toLowerCase())
  if (legacyDecorators(ctx)) imports.value('@harnessed-ts/mock', 'http')
  else imports.value('@harnessed-ts/mock', decorator)
  imports.type('@harnessed-ts/mock', 'MockRequest')
  const params =
    op.params.length > 0
      ? `{ ${op.params.map(p => `${key(p)}: string`).join('; ')} }`
      : 'Record<string, string>'
  const request = `MockRequest<${params}, MockState>`
  const entity =
    entityOfType(ctx, op.response) ?? (op.method === 'DELETE' ? entityOfPath(ctx, op) : undefined)
  const id = op.params.at(-1)
  const jsonapi = ctx.contract.kind === 'jsonapi'
  const many = op.response?.kind === 'array'
  const lines: string[] = []
  let args = '{ state }'
  if (entity) {
    const list = `state.${stateKey(entity)}`
    const reply = (value: string, status?: 'created'): string => {
      if (jsonapi) {
        imports.value('@harnessed-ts/mock', 'json')
        const created = status ? ', status: 201' : ''
        return `json(jsonApiDocument('${entity.name}', ${value}), { headers: JSON_API${created} })`
      }
      if (status) {
        imports.value('@harnessed-ts/mock', 'created')
        return `created(${value})`
      }
      imports.value('@harnessed-ts/mock', 'json')
      return `json(${value})`
    }
    if (op.method === 'GET' && many) {
      lines.push(`return ${reply(list)}`)
    } else if (op.method === 'GET' && id) {
      imports.value('@harnessed-ts/mock', 'notFound')
      args = '{ params, state }'
      lines.push(`const record = ${list}.find(item => String(item.id) === params.${id})`)
      lines.push(`return record ? ${reply('record')} : notFound()`)
    } else if (op.method === 'POST') {
      args = '{ body, state }'
      lines.push(
        `const record = { ...${factoryName(entity.name)}.build(), ...${jsonapi ? 'attributesOf(body)' : '(body as object)'}, id: String(${list}.length + 1) }`,
      )
      lines.push(`${list}.push(record)`)
      lines.push(`return ${reply('record', 'created')}`)
    } else if ((op.method === 'PUT' || op.method === 'PATCH') && id) {
      imports.value('@harnessed-ts/mock', 'notFound')
      args = '{ body, params, state }'
      lines.push(`const at = ${list}.findIndex(item => String(item.id) === params.${id})`)
      lines.push(`if (at === -1) return notFound()`)
      lines.push(
        `const record = { ...${list}[at]!, ...${jsonapi ? 'attributesOf(body)' : '(body as object)'} }`,
      )
      lines.push(`${list}[at] = record`)
      lines.push(`return ${reply('record')}`)
    } else if (op.method === 'DELETE' && id) {
      imports.value('@harnessed-ts/mock', 'noContent', 'notFound')
      args = '{ params, state }'
      lines.push(`const at = ${list}.findIndex(item => String(item.id) === params.${id})`)
      lines.push(`if (at === -1) return notFound()`)
      lines.push(`${list}.splice(at, 1)`)
      lines.push('return noContent()')
    } else {
      lines.push(`return ${reply(many ? list : `${factoryName(entity.name)}.build()`)}`)
    }
  } else {
    const target = op.response?.kind === 'ref' ? objectOf(ctx, op.response.name) : undefined
    if (target) {
      imports.value('@harnessed-ts/mock', 'json')
      lines.push(`return json(${factoryName(target.name)}.build())`)
    } else {
      imports.value('@harnessed-ts/mock', 'noContent')
      lines.push('return noContent()')
    }
    args = '_request'
  }
  const signature = args === '_request' ? `_request: ${request}` : `${args}: ${request}`
  if (legacyDecorators(ctx)) {
    return [
      `  // ${op.method} ${op.path} (${op.id})`,
      `  http.${op.method.toLowerCase()}(${literal((ctx.config.baseUrl ?? '') + routeOf(op))}, (${signature}) => {`,
      ...lines.map(line => `    ${line}`),
      '  }),',
    ].join('\n')
  }
  return [
    `  /** ${comment(`${op.method} ${op.path} (${op.id})`)} */`,
    `  @${decorator}(${literal(routeOf(op))}) ${camel(op.id)}(${signature}) {`,
    ...lines.map(line => `    ${line}`),
    '  }',
  ].join('\n')
}

/** The entity of a path such as `/orders/:id`, from the GET of the same path. */
function entityOfPath(ctx: Context, op: Operation): ObjectType | undefined {
  const get = ctx.contract.operations.find(o => o.path === op.path && o.method === 'GET')
  return entityOfType(ctx, get?.response)
}

export function emitMocks(ctx: Context): string | undefined {
  const objects = objectsOf(ctx.contract)
  if (objects.length === 0) return undefined
  const imports = new Imports()
  if (!legacyDecorators(ctx)) imports.value('@harnessed-ts/mock', 'Api', 'ApiHarness')
  const entities = objects.filter(o => o.classified === 'entity')
  const body: string[] = []
  body.push(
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
  )
  entities.forEach(e => imports.type(local('wire'), wireName(e.name)))
  if (ctx.contract.kind === 'jsonapi') body.push(jsonApiHelpers(ctx, entities))
  if (ctx.contract.kind === 'json-schema') {
    // A JSON Schema has no operations: the mocks are the factories only (FR-6).
    const factories = new Imports()
    return module(
      ctx.contract.file,
      factories,
      objects.map(object => factorySource(ctx, object, factories)),
    )
  }
  for (const object of objects) body.push(factorySource(ctx, object, imports))
  if (ctx.contract.kind === 'graphql') {
    body.push(...graphqlMockBody(ctx, imports))
    return module(ctx.contract.file, imports, body)
  }
  imports.type('@harnessed-ts/mock', 'OpenApiDocument')
  const groups = new Map<string, Operation[]>()
  for (const op of ctx.contract.operations)
    groups.set(op.group, [...(groups.get(op.group) ?? []), op])
  const harnesses: string[] = []
  if (legacyDecorators(ctx)) {
    const handlers = [...groups.values()].flat().map(op => routeSource(ctx, op, imports))
    body.push(
      [
        '/** A handler for each operation of the contract, over the mock state: `await api.use(...harnesses)`. */',
        'export const harnesses = [',
        ...handlers,
        ']',
      ].join('\n'),
    )
  }
  for (const [group, ops] of legacyDecorators(ctx) ? [] : groups) {
    const name = `${pascal(group)}Api`
    harnesses.push(name)
    body.push(
      [
        `/** The ${comment(group)} routes of the contract, over the mock state. */`,
        `@Api({ base: ${literal(ctx.config.baseUrl ?? '')} })`,
        `export class ${name} extends ApiHarness<MockState> {`,
        ops.map(op => routeSource(ctx, op, imports)).join('\n\n'),
        '}',
      ].join('\n'),
    )
  }
  if (!legacyDecorators(ctx)) {
    body.push(
      [
        '/** Each API harness: `await api.use(...harnesses)`. */',
        `export const harnesses = [${harnesses.join(', ')}] as const`,
      ].join('\n'),
    )
  }
  body.push(
    [
      `const document = ${JSON.stringify(ctx.contract.document)}`,
      '',
      '/** The contract document, for `mock(env, { openapi })`: each exchange is checked against it. */',
      'export const openapi: OpenApiDocument = document',
    ].join('\n'),
  )
  return module(ctx.contract.file, imports, body)
}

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
    ...(writes
      ? [
          '',
          '/** The attributes of a JSON:API request body. */',
          'function attributesOf(body: unknown): Record<string, unknown> {',
          '  const data = (body as { data?: { attributes?: Record<string, unknown> } } | null)?.data',
          '  return data?.attributes ?? {}',
          '}',
        ]
      : []),
  ].join('\n')
}
