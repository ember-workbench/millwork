// Contracts with names, texts and rules that are valid but not usual.
import { transform } from 'esbuild'
import { describe, expect, test } from 'vitest'

import type { Config } from '../src/config.js'
import { generate, readContract } from '../src/generate.js'
import type { ObjectType } from '../src/ir.js'
import { sampleString } from '../src/sample.js'

type Json = Record<string, unknown>

/** An OpenAPI document with these schemas and paths. */
function openapi(schemas: Json, paths: Json = {}, version = '3.0.3'): string {
  return JSON.stringify({ openapi: version, info: { title: 't' }, paths, components: { schemas } })
}

/** The output files. Each one must be valid TypeScript. */
async function files(text: string, config: Partial<Config> = {}, path = 'api.json') {
  const out = await generate(
    { source: { path }, dates: '@millwork-ts/temporal', ...config },
    { read: () => text, format: source => source, warn: () => {} },
  )
  for (const [name, source] of out) {
    await expect(transform(source, { loader: 'ts' }), name).resolves.toBeDefined()
  }
  return Object.fromEntries(out)
}

/** A response with a schema. */
const ok = (schema: Json) => ({ 200: { content: { 'application/json': { schema } } } })
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })

test('quotes, line breaks and comment ends in the contract give valid source', async () => {
  const out = await files(
    openapi(
      {
        State: { type: 'string', enum: ["won't", 'a\\b'], description: 'x */ y' },
        Cat: { type: 'object', properties: { "it's": { type: 'string', const: "cat's" } } },
        Dog: { type: 'object', properties: { "it's": { type: 'string', const: 'dog' } } },
        Pet: {
          oneOf: [ref('Cat'), ref('Dog')],
          discriminator: { propertyName: "it's" },
        },
        Order: {
          type: 'object',
          description: 'a */ b',
          required: ['id', 'state', 'pet'],
          properties: {
            id: { type: 'string' },
            state: ref('State'),
            states: { type: 'array', items: ref('State') },
            pet: ref('Pet'),
            pets: { type: 'array', items: ref('Pet') },
            "customer's": { type: 'string', description: 'c */ d', example: 'one\ntwo\rthree' },
          },
        },
        Box: { type: 'object', properties: { pet: ref('Pet'), state: ref('State') } },
      },
      {
        "/o'x/*/{id}": { get: { responses: ok(ref('Order')) } },
        '/`${x}`': { get: { operationId: 'odd', responses: ok(ref('Order')) } },
      },
      '3.1.0',
    ),
  )
  expect(out['enums.ts']).toContain(String.raw`State.of('won\'t')`)
  expect(out['enums.ts']).toContain(String.raw`State.of('a\\b')`)
  expect(out['wire.ts']).toContain(String.raw`'won\'t' | 'a\\b'`)
  expect(out['mocks.ts']).toContain(String.raw`'one\ntwo\rthree'`)
  expect(out['mocks.ts']).toContain(String.raw`'cat\'s'`)
  expect(out['structures.ts']).toContain(String.raw`'it\'s'`)
})

test('two enum values with one member name stop the run, and x-enum-varnames gives the names', async () => {
  const vote = { type: 'string', enum: ['+1', '-1'] }
  await expect(files(openapi({ Vote: vote }))).rejects.toThrow(
    'the values "+1" and "-1" of the enum Vote give the same member name N1',
  )
  const named = { ...vote, 'x-enum-varnames': ['Up', 'Down'] }
  expect((await files(openapi({ Vote: named })))['enums.ts']).toContain(
    "static Down = Vote.of('-1')",
  )
  await expect(
    files('type Query { a: A }\nenum A { FOO_BAR foo_bar }', {}, 'api.graphql'),
  ).rejects.toThrow('the values "FOO_BAR" and "foo_bar" of the enum A')
})

describe('rules and null', () => {
  const order = async (properties: Json, version?: string) => {
    const text = openapi(
      { A: { type: 'object' }, Order: { type: 'object', properties } },
      {},
      version,
    )
    const contract = await readContract(
      { source: { path: 'api.json' } },
      { read: () => text, warn: () => {} },
    )
    return (contract.types.get('Order') as ObjectType).fields
  }

  test('the boolean exclusiveMinimum and exclusiveMaximum of OpenAPI 3.0 become limits', async () => {
    const [a, b, c] = await order({
      a: { type: 'number', minimum: 0, exclusiveMinimum: true, maximum: 9, exclusiveMaximum: true },
      b: { type: 'number', minimum: 1, exclusiveMinimum: false },
      c: { type: 'number', exclusiveMinimum: true },
    })
    expect(a!.rules).toEqual({ exclusiveMinimum: 0, exclusiveMaximum: 9 })
    expect(b!.rules).toEqual({ minimum: 1 })
    expect(c!.rules).toBeUndefined()
  })

  test('a oneOf or anyOf with a null option is nullable', async () => {
    const fields = await order(
      {
        a: { oneOf: [ref('A'), { type: 'null' }] },
        b: { anyOf: [{ type: 'string' }, { type: 'null' }] },
        c: { anyOf: [{ type: 'string' }] },
      },
      '3.1.0',
    )
    expect(fields.map(f => f.nullable)).toEqual([true, true, false])
  })
})

test('a GraphQL type that holds itself ends the selection', async () => {
  const documents = async (sdl: string) => (await files(sdl, {}, 'api.graphql'))['requests.ts']
  expect(
    await documents(
      'type Query { c: Comment }\ntype Comment { text: String! replies: [Comment!]! }',
    ),
  ).toContain('query c { c { text } }')
  expect(
    await documents(
      'type Query { u: U }\nunion U = A | B\ntype A { u: U x: Int }\ntype B { a: A y: Int }',
    ),
  ).toContain(
    'query u { u { __typename ... on A { __typename x } ... on B { __typename a { __typename x } y } } }',
  )
})

describe('paths', () => {
  const Order = { type: 'object', required: ['id'], properties: { id: { type: 'string' } } }
  const get = { responses: ok(ref('Order')) }

  test('a parameter that is not an identifier gets a safe name in the mocks and the requests', async () => {
    const out = await files(
      openapi(
        { Order },
        { '/orders/{order-id}': { get, delete: { responses: {} } }, '/kinds/{class}': { get } },
      ),
    )
    expect(out['requests.ts']).toContain('(orderId: string)')
    expect(out['requests.ts']).toContain('`/orders/${encodeURIComponent(orderId)}`')
    expect(out['requests.ts']).toContain('(class_: string)')
    expect(out['requests.ts']).toContain('`/kinds/${encodeURIComponent(class_)}`')
    expect(out['mocks.ts']).toContain("@Get('/orders/:orderId')")
    expect(out['mocks.ts']).toContain('=== params.orderId)')
  })

  test('a colon in a path is not a parameter', async () => {
    const out = await files(
      openapi({ Order }, { '/orders:batchGet': { get }, '/orders/{id}:cancel': { post: get } }),
    )
    expect(out['requests.ts']).toContain('url: `/orders:batchGet`')
    expect(out['requests.ts']).toContain('url: `/orders/${encodeURIComponent(id)}:cancel`')
  })
})

test('the $ref of a response can name another $ref, but not itself', async () => {
  const responses = {
    First: { $ref: '#/components/responses/Second' },
    Second: { content: { 'application/json': { schema: ref('Order') } } },
    Loop: { $ref: '#/components/responses/Loop' },
  }
  const read = (name: string) => {
    const get = { responses: { 200: { $ref: `#/components/responses/${name}` } } }
    const schemas = { Order: { type: 'object', properties: { id: { type: 'string' } } } }
    const text = JSON.stringify({
      openapi: '3.0.3',
      paths: { '/orders': { get } },
      components: { schemas, responses },
    })
    return readContract({ source: { path: 'api.json' } }, { read: () => text })
  }
  const contract = await read('First')
  expect(contract.operations[0]!.response).toEqual({ kind: 'ref', name: 'Order' })
  await expect(read('Loop')).rejects.toThrow('$ref names itself: #/components/responses/Loop')
})

test('a response and a request body can be a $ref', async () => {
  const Order = { type: 'object', required: ['id'], properties: { id: { type: 'string' } } }
  const content = { 'application/json': { schema: ref('Order') } }
  const text = JSON.stringify({
    openapi: '3.0.3',
    paths: {
      '/orders': {
        post: {
          requestBody: { $ref: '#/components/requestBodies/Order' },
          responses: { 201: { $ref: '#/components/responses/Order' } },
        },
      },
    },
    components: {
      schemas: { Order },
      requestBodies: { Order: { content } },
      responses: { Order: { content } },
    },
  })
  const contract = await readContract({ source: { path: 'a.json' } }, { read: () => text })
  expect(contract.operations[0]).toMatchObject({
    requestBody: { kind: 'ref', name: 'Order' },
    response: { kind: 'ref', name: 'Order' },
    status: 201,
  })
})

describe('sample values obey the rules of the field', () => {
  test.each([
    ['^a+?b$', undefined],
    ['^[a\\]b]$', undefined],
    ['^x{2}{3}$', undefined],
    ['^[a-z]*$', 'name'],
  ])('pattern %s gives %s', (pattern, sample) => {
    expect(sampleString('name', { pattern, minLength: 1 })).toBe(sample)
  })

  test('a pattern sample that breaks a length rule is not used', () => {
    expect(sampleString('name', { pattern: '^a$', minLength: 2 })).toBeUndefined()
    expect(sampleString('name', { pattern: '^[0-9]{5}$', maxLength: 5 })).toBe('00000')
  })

  test.each([
    [{ type: 'integer', multipleOf: 5 }, 5],
    [{ type: 'integer', minimum: 3, multipleOf: 5 }, 5],
    [{ type: 'integer', exclusiveMinimum: 3, multipleOf: 5 }, 10],
    [{ type: 'integer', minimum: 0.5 }, 1],
    [{ type: 'integer', maximum: 0, multipleOf: 5 }, 0],
    [{ type: 'number', exclusiveMinimum: 0, maximum: 0.5 }, 0.25],
    [{ type: 'number', multipleOf: 0.01 }, 1],
    [{ type: 'number', minimum: 0.3, multipleOf: 0.1 }, 0.3],
    [{ type: 'number', exclusiveMaximum: 1 }, 0],
    [{ type: 'number', maximum: -2 }, -2],
  ])('the number of %j is %d', async (n, sample) => {
    const Order = { type: 'object', required: ['n'], properties: { n } }
    const out = await files(openapi({ Order }, {}, '3.1.0'), { targets: ['harnessed'] })
    expect(out['mocks.ts']).toContain(`  n: ${sample},`)
  })
})

describe('the JSON:API profile', () => {
  const resource = (relationships?: Json) => ({
    type: 'object',
    required: ['type', 'id'],
    properties: {
      type: { type: 'string', const: 'orders' },
      id: { type: 'string' },
      attributes: { type: 'object', properties: { note: { type: 'string' } } },
      ...(relationships ? { relationships: { type: 'object', properties: relationships } } : {}),
    },
  })

  test('a response can be an enum or a union', async () => {
    const State = { type: 'string', enum: ['open', 'done'] }
    const text = openapi(
      { OrderResource: resource(), State },
      { '/state': { get: { responses: ok(ref('State')) } } },
      '3.1.0',
    )
    const contract = await readContract({ source: { path: 'a.json' } }, { read: () => text })
    expect(contract.kind).toBe('jsonapi')
    expect(contract.operations[0]!.response).toEqual({ kind: 'ref', name: 'State' })
  })

  test('a relationship that is not an object has no relation', async () => {
    const State = { type: 'string', enum: ['open', 'done'] }
    const text = openapi({ OrderResource: resource({ state: ref('State') }), State }, {}, '3.1.0')
    const contract = await readContract({ source: { path: 'a.json' } }, { read: () => text })
    const { fields } = contract.types.get('Order') as ObjectType
    expect(fields.map(f => f.name)).toEqual(['id', 'note'])
  })

  test('the error of a bad relationship names the source, also when it has a description', async () => {
    const link = {
      type: 'object',
      description: 'The buyer.',
      properties: { data: { type: 'object', properties: { id: { type: 'string' } } } },
    }
    const text = openapi({ OrderResource: resource({ buyer: link }) }, {}, '3.1.0')
    await expect(
      readContract({ source: { path: 'a.json' } }, { read: () => text }),
    ).rejects.toThrow(
      'OrderResource.relationships.buyer: the identifier needs a "type" constant that names a resource (a.json#/components/schemas/OrderResource)',
    )
  })
})

test('a format that is not known gives no codec, also when it is a name of each object', async () => {
  const text = openapi({
    Order: { type: 'object', properties: { a: { type: 'string', format: 'constructor' } } },
  })
  const contract = await readContract({ source: { path: 'a.json' } }, { read: () => text })
  const [field] = (contract.types.get('Order') as ObjectType).fields
  expect(field!.type).toEqual({ kind: 'scalar', json: 'string' })
})

test('a codec from the config gives the type of a list too', async () => {
  const x = { type: 'array', minItems: 1, items: { type: 'string', format: 'date' } }
  const out = await files(openapi({ A: { type: 'object', required: ['x'], properties: { x } } }), {
    codecs: { 'A.x': 'decimal' },
  })
  expect(out['structures.ts']).toContain('@field(arrayOf(decimal)')
  expect(out['structures.ts']).toContain('accessor x!: ValueOf<typeof decimal>[]')
  expect(out['wire.ts']).toContain('x: RawOf<typeof decimal>[]')
  expect(out['mocks.ts']).toContain("x: () => ['1.00'],")
})

test('a quote in the base URL gives valid GraphQL requests and mocks', async () => {
  const sdl = 'type Query { a: Int }\ntype A { x: Int }'
  for (const decorators of ['standard', 'legacy'] as const) {
    const out = await files(
      sdl,
      { baseUrl: "/it's", decorators, targets: ['harnessed', 'warp-drive'] },
      'api.graphql',
    )
    expect(out['requests.ts']).toContain(String.raw`url: '/it\'s/graphql'`)
    expect(out['mocks.ts']).toContain(String.raw`'/it\'s`)
  }
})

test('an enum with no text and no type is a plain value, and the mocks use its first value', async () => {
  const properties = {
    level: { enum: [10, 20] },
    rate: { enum: [0.5, 2] },
    done: { enum: [true] },
    none: { enum: [null, 3] },
    kind: ref('Kind'),
    kinds: { type: 'array', minItems: 1, items: ref('Kind') },
    mixed: { enum: [1, true] },
    state: { enum: ['open', 1] },
    nothing: { type: 'string', enum: [null], nullable: true },
  }
  const Box = { type: 'object', required: Object.keys(properties), properties }
  const text = openapi(
    { Kind: { enum: [7, 8] }, Box },
    { '/b': { get: { responses: ok(ref('Box')) } } },
  )
  const out = await files(text)
  expect(out['structures.ts']).toContain('accessor level!: number')
  expect(out['structures.ts']).toContain('accessor rate!: number')
  expect(out['structures.ts']).toContain('accessor done!: boolean')
  expect(out['structures.ts']).toContain('accessor kinds!: number[]')
  expect(out['structures.ts']).toContain('accessor state!: BoxState')
  expect(out['enums.ts']!.match(/extends Enum/g)).toHaveLength(1)
  const [factory] = /boxFactory = [\s\S]*?\n\}/.exec(out['mocks.ts']!)!
  expect(factory.replace(/\s+/g, ' ')).toContain(
    "level: 10, rate: 0.5, done: true, none: 3, kind: 7, kinds: () => [7], mixed: 1, state: 'open', nothing: 'nothing',",
  )
})
