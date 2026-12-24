// The errors of the readers, and the config that replaces parts of a contract.
import { buildSchema, introspectionFromSchema } from 'graphql'
import { describe, expect, test } from 'vitest'

import type { Config } from '../src/config.js'
import { Imports } from '../src/emit/source.js'
import { generate, readContract, sourceKind } from '../src/generate.js'
import type { ObjectType } from '../src/ir.js'
import { sampleString } from '../src/sample.js'
import { fixture } from './helpers.js'

type Json = Record<string, unknown>

const read = (text: string | Json, path = 'api.json', config: Partial<Config> = {}) =>
  readContract(
    { source: { path }, ...config },
    { read: () => (typeof text === 'string' ? text : JSON.stringify(text)), warn: () => {} },
  )

const openapi = (schemas: Json, paths: Json = {}): Json => ({
  openapi: '3.1.0',
  paths,
  components: { schemas },
})

const field = async (schema: Json) => {
  const contract = await read(openapi({ A: { type: 'object', properties: { x: schema } } }))
  return (contract.types.get('A') as ObjectType).fields[0]!
}

describe('the errors of a contract', () => {
  const object = { type: 'object', properties: { a: { type: 'string' } } }

  test.each<[string, Json | string, string]>([
    ['a version that is not 3.0 or 3.1', { openapi: '2.0' }, 'only OpenAPI 3.0 and 3.1'],
    ['a list', '[]', 'the contract is not an object (api.json#)'],
    [
      'a discriminator with no propertyName',
      openapi({ A: { oneOf: [], discriminator: {} } }),
      'a discriminator needs a propertyName (api.json#/components/schemas/A)',
    ],
    [
      'an inline union member',
      openapi({ A: { oneOf: [object], discriminator: { propertyName: 'a' } } }),
      'a union member must be a $ref (api.json#/components/schemas/A)',
    ],
    [
      'a oneOf with no discriminator',
      openapi({
        A: { type: 'object', properties: { x: { oneOf: [object, { type: 'string' }] } } },
      }),
      'A.x: a oneOf or anyOf needs a discriminator',
    ],
    [
      'a $ref to a part that is not there',
      openapi({ A: { type: 'object', properties: { x: { $ref: '#/components/schemas/B/x' } } } }),
      '$ref not found: #/components/schemas/B/x',
    ],
    [
      'a $ref to a file',
      openapi({ A: { type: 'object', properties: { x: { $ref: 'b.json' } } } }),
      'only local $ref values are supported: b.json',
    ],
  ])('%s', async (_name, contract, message) => {
    await expect(read(contract)).rejects.toThrow(message)
  })

  test('a GraphQL schema that is not valid, and a scalar with no codec', async () => {
    await expect(read('type Query {', 'a.graphql')).rejects.toThrow(
      'the GraphQL schema is not valid',
    )
    await expect(read('scalar S\ntype Query { a: S }', 'a.graphql')).rejects.toThrow(
      'the custom scalar S has no codec: add it to "scalars" in the config (a.graphql#Query.a)',
    )
  })

  test('a JSON:API kind with no resource object', async () => {
    const source = { kind: 'jsonapi', path: 'api.json' } as const
    await expect(read(openapi({ A: object }), 'api.json', { source })).rejects.toThrow(
      'no JSON:API resource object found',
    )
  })

  test('a date codec with no date package, and a list of a codec that has no value', async () => {
    const run = (config: Partial<Config>) =>
      generate(
        { source: { path: 'api.json' }, targets: ['millwork'], ...config },
        {
          read: () =>
            JSON.stringify(
              openapi({
                A: {
                  type: 'object',
                  properties: { x: { type: 'array', items: { type: 'string', format: 'date' } } },
                },
              }),
            ),
          format: text => text,
        },
      )
    await expect(run({})).rejects.toThrow('the contract uses the "date" codec: set "dates"')
    const dates = '@millwork-ts/temporal'
    await expect(run({ dates, codecs: { 'A.x': 'other' } })).rejects.toThrow(
      'A.x: a list of the "other" codec is not supported in a shape',
    )
  })
})

describe('the forms of a field', () => {
  test('a constant, an alias, one allOf member and a schema with a nullable flag', async () => {
    expect(await field({ type: 'string', const: 'a' })).toMatchObject({ constant: 'a' })
    expect(await field({ type: 'string', nullable: true })).toMatchObject({ nullable: true })
    expect(await field({ type: ['integer', 'null'] })).toMatchObject({
      nullable: true,
      type: { json: 'integer' },
    })
    expect(await field({ anyOf: [{ type: 'number' }, { type: 'null' }] })).toMatchObject({
      type: { json: 'number' },
    })
    expect(await field({ type: 'array' })).toMatchObject({
      type: { kind: 'array', of: { json: 'unknown' } },
    })
    expect(await field({ allOf: [{ type: 'object', properties: {} }] })).toMatchObject({
      type: { kind: 'ref', name: 'AX' },
    })
    expect(await field({ type: 'null' })).toMatchObject({ type: { json: 'unknown' } })
  })

  test('the mapping of a discriminator gives the union members', async () => {
    const member = (kind: string) => ({ type: 'object', properties: { k: { const: kind } } })
    const contract = await read(
      openapi({
        B: member('b'),
        C: { type: 'object', properties: { k: { type: 'string' } } },
        U: {
          oneOf: [{ $ref: '#/components/schemas/B' }],
          discriminator: {
            propertyName: 'k',
            mapping: { one: '#/components/schemas/B', two: 'other-thing' },
          },
        },
        V: {
          anyOf: [{ $ref: '#/components/schemas/B' }, { $ref: '#/components/schemas/C' }],
          discriminator: { propertyName: 'k' },
        },
      }),
    )
    expect(contract.types.get('U')).toMatchObject({ members: { one: 'B', two: 'OtherThing' } })
    expect(contract.types.get('V')).toMatchObject({ members: { b: 'B', C: 'C' } })
  })

  test('a GraphQL mark, and an introspection result', async () => {
    const sdl = `directive @millwork(kind: String) on OBJECT
      type Query { a: A b: B }
      type A @millwork(kind: "value") { x: Int }
      type B { id: ID! }`
    const marked = await read(sdl, 'a.graphql')
    expect(marked.types.get('A')).toMatchObject({ classified: 'value', rule: 'mark: contract' })
    const result = introspectionFromSchema(buildSchema(sdl))
    for (const json of [{ data: result }, result]) {
      const contract = await read(json as unknown as Json, 'schema.json')
      expect(contract.kind).toBe('graphql')
      expect(contract.types.get('B')).toMatchObject({ classified: 'entity' })
      expect((contract.document as { sdl: string }).sdl).toContain('type Query {')
    }
  })
})

describe('the kind of a source', () => {
  test.each([
    ['a.yaml', undefined, 'openapi'],
    ['a.gql', undefined, 'graphql'],
    ['schema.json', undefined, 'graphql'],
    ['schema.json', '{ not json', 'graphql'],
    ['schema.json', '{ "openapi": "3.0.0" }', 'openapi'],
    ['a.json', '{ "data": { "__schema": {} } }', 'graphql'],
    ['a.json', '{ "data": 1 }', 'openapi'],
    ['a.yaml', 'definitions: {}', 'json-schema'],
  ])('%s with %j is %s', (path, text, kind) => {
    expect(sourceKind({ source: { path } }, text)).toBe(kind)
  })
})

test('the config replaces a codec and a class', async () => {
  const files = await generate(
    {
      source: { path: 'orders.openapi.yaml' },
      dates: '@millwork-ts/temporal',
      targets: ['millwork', 'warp-drive', 'formwright'],
      codecs: {
        'Order.note': 'email',
        'LineItem.qty': { name: 'percent', options: { unit: 'bps' } },
      },
      extend: { Address: '../address.js' },
    },
    { read: fixture, format: text => text },
  )
  expect(files.get('schemas.ts')).toContain("valueField('note', 'email')")
  expect(files.get('structures.ts')).toContain("@field('percent', { unit: 'bps', rules")
  expect(files.get('structures.ts')).toContain("import { Address } from '../address.js'")
  expect(files.get('structures.ts')).toContain('export { Address }')
  expect(files.get('validators.ts')).toContain("{ name: 'note', codec: 'email'")
})

describe('the forms of a pattern', () => {
  test.each([
    ['^\\d\\w\\.\\-$', '0a.-'],
    ['^[\\d]{2}$', '00'],
    ['^a{2,4}b+$', 'aab'],
    ['^\\s$', ' '],
    ['ab', 'ab'],
  ])('%s gives %j', (pattern, sample) => {
    expect(sampleString('?', { pattern })).toBe(sample)
  })

  test.each(['^[^a]$', '^[a$', '^\\D$', '^.$', '^a{x}$', '^a{1$', '^(a)$', '^\\b$', '['])(
    '%s gives no sample',
    pattern => {
      expect(sampleString('', { pattern })).toBeUndefined()
    },
  )
})

describe('the small rules of the readers and the classifier', () => {
  const props = (properties: Json, required: string[] = []) => ({
    type: 'object',
    required,
    properties,
  })
  const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
  const id = { type: 'string' }
  const json = (schema: Json) => ({ content: { 'application/json': { schema } } })
  const type = async (contract: Json, name: string, path?: string) =>
    (await read(contract, path)).types.get(name) as ObjectType

  test('an object with no fields is a shape', async () => {
    expect(await type(openapi({ A: props({}) }), 'A')).toMatchObject({ classified: 'shape' })
  })

  test('two fields to one entity have no inverse', async () => {
    const paths = {
      '/a': { get: { responses: { 200: json(ref('A')) } } },
      '/b': { get: { responses: { 200: json(ref('B')) } } },
    }
    const contract = openapi(
      { A: props({ id, one: ref('B'), two: ref('B') }), B: props({ id, back: ref('A') }) },
      paths,
    )
    expect((await type(contract, 'A')).fields.map(f => f.relation?.inverse)).toEqual([
      undefined,
      null,
      null,
    ])
    expect((await type(contract, 'B')).fields[1]!.relation).toMatchObject({ inverse: null })
  })

  test('an operation has the group of its tag, and its first 2xx response', async () => {
    const responses = { 101: json({ type: 'integer' }), 202: json({ type: 'boolean' }) }
    const contract = await read(
      openapi({}, { '/x/y': { get: { tags: ['t'], responses }, put: { tags: [], responses } } }),
    )
    expect(contract.operations).toMatchObject([
      { group: 't', status: 202, response: { json: 'boolean' } },
      { group: 'x' },
    ])
  })

  test('only id: ID! gives the GraphQL rule of an entity', async () => {
    const sdl = 'type Query { a: A b: B }\ntype A { id: String! }\ntype B { id: ID }'
    const contract = await read(sdl, 'a.graphql')
    for (const name of ['A', 'B']) {
      expect(contract.types.get(name)).toMatchObject({ rule: 'entity: response id' })
    }
  })

  test('a JSON:API resource can have the name of its entity', async () => {
    const Order = props({ type: { const: 'orders', type: 'string' }, id, attributes: props({}) })
    expect(await type(openapi({ Order }), 'Order')).toMatchObject({ classified: 'entity' })
  })

  test('a oneOf with one member, or with one constant two times, is not a union', async () => {
    const member = props({ kind: { const: 'same' } }, ['kind'])
    const schema = (names: string[]) => ({
      $defs: {
        A: member,
        B: member,
        X: props({ x: { oneOf: names.map(name => ({ $ref: `#/$defs/${name}` })) } }),
      },
    })
    expect((await type(schema(['A']), 'X', 'x.json')).fields[0]!.type).toEqual({
      kind: 'ref',
      name: 'A',
    })
    await expect(read(schema(['A', 'B']), 'x.json')).rejects.toThrow('needs a discriminator')
  })

  test('an allOf with two parts is a new type', async () => {
    const A = props({ a: id })
    const contract = openapi({ A, B: props({ x: { allOf: [ref('A'), props({ b: id })] } }) })
    expect((await type(contract, 'BX')).fields.map(f => f.name)).toEqual(['a', 'b'])
  })

  test('the types of nested lists and of a list with codec options', async () => {
    const list = (items: Json) => ({ type: 'array', items })
    const date = { type: 'string', format: 'date' }
    const files = await generate(
      {
        source: { path: 'api.json' },
        dates: '@millwork-ts/temporal',
        codecs: { 'A.rates': { name: 'percent', options: { unit: 'bps' } } },
      },
      {
        read: () =>
          JSON.stringify(
            openapi({ A: props({ grid: list(list(date)), rates: list({ type: 'number' }) }) }),
          ),
        format: text => text,
      },
    )
    expect(files.get('structures.ts')).toContain("ValueOf<(typeof dates)['date']>[][]")
    expect(files.get('structures.ts')).toContain('@field(arrayOf(percent), { optional: true, unit:')
  })

  test('a list below a record gives the state list, not one record', async () => {
    const Order = props({ id })
    const responses = { 200: json({ type: 'array', items: ref('Order') }) }
    const files = await generate(
      { source: { path: 'api.json' }, targets: ['harnessed'] },
      {
        read: () =>
          JSON.stringify(openapi({ Order }, { '/shops/{id}/orders': { get: { responses } } })),
        format: text => text,
      },
    )
    expect(files.get('mocks.ts')).toContain('return json(state.orders)')
  })
})

test('the imports of a module: an empty line only between packages and local files', () => {
  const imports = new Imports()
  imports.type('./b.js', 'B')
  imports.effect('./a.js')
  expect(String(imports)).toBe("import './a.js'\nimport type { B } from './b.js'")
  imports.value('z', 'z')
  expect(String(imports)).toBe(
    "import { z } from 'z'\n\nimport './a.js'\nimport type { B } from './b.js'",
  )
})
