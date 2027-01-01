// Relative file refs and the file graph (PRD "JSON Schema input", WI-3). Each test is one
// acceptance criterion.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, test, vi } from 'vitest'

import { run } from '../src/cli.js'
import { readContract, sourceFiles } from '../src/generate.js'
import { ContractError, type ObjectType } from '../src/ir.js'
import { fixture } from './helpers.js'

const SCHEMA_2020 = 'https://json-schema.org/draft/2020-12/schema'

/** A `read` option that gives each file from a map, and counts each read. */
function files(map: Record<string, unknown>) {
  const reads: string[] = []
  const read = (path: string): string => {
    reads.push(path)
    const value = map[path]
    if (value === undefined) throw new Error(`no file ${path}`)
    return JSON.stringify(value)
  }
  return { read, reads }
}

/** The rejection of a promise, as a `ContractError`. */
async function failure(promise: Promise<unknown>): Promise<ContractError> {
  const error: unknown = await promise.then(
    () => undefined,
    (e: unknown) => e,
  )
  expect(error).toBeInstanceOf(ContractError)
  return error as ContractError
}

const graph = (warn = vi.fn()) =>
  readContract({ source: { path: 'graph/order.schema.json' } }, { read: fixture, warn })

describe('FR-8: follow relative file refs', () => {
  test('a type from another file gets a source with that file name', async () => {
    const contract = await graph()
    expect(contract.types.get('Address')?.source).toEqual({
      file: 'address.schema.json',
      pointer: '/$defs/Address',
    })
    const order = contract.types.get('Order') as ObjectType
    expect(order.fields.find(f => f.name === 'shipTo')?.type).toEqual({
      kind: 'ref',
      name: 'Address',
    })
  })

  const other = { $ref: 'other.json' }
  const places: Record<string, unknown> = {
    ...Object.fromEntries(
      ['properties', '$defs', 'definitions', 'patternProperties', 'dependentSchemas'].map(word => [
        word,
        { a: other },
      ]),
    ),
    ...Object.fromEntries(
      [
        'items',
        'additionalProperties',
        'not',
        'if',
        'then',
        'else',
        'contains',
        'propertyNames',
        'unevaluatedItems',
        'unevaluatedProperties',
      ].map(word => [word, other]),
    ),
    ...Object.fromEntries(
      ['allOf', 'anyOf', 'oneOf', 'prefixItems'].map(word => [word, [{}, other]]),
    ),
  }

  // `--watch` watches these files.
  test.each(Object.entries(places))(
    'a ref in %s names a file of the contract',
    async (word, value) => {
      const { read } = files({
        'root.json': { title: 'Root', type: 'object', $defs: { Part: { [word]: value } } },
        'other.json': { title: 'Other', type: 'string' },
      })
      const found = await sourceFiles({ source: { path: 'root.json' } }, { read })
      expect(found).toEqual(['root.json', 'other.json'])
    },
  )

  test('a ref to a whole file gives the root type of that file', async () => {
    const contract = await graph()
    expect(contract.types.get('LineItem')).toMatchObject({
      kind: 'object',
      source: { file: 'parts/line-item.schema.json', pointer: '' },
    })
    const item = contract.types.get('LineItem') as ObjectType
    expect(item.fields.find(f => f.name === 'sku')?.example).toBe('SKU-1')
  })

  test('two files that ref each other load one time each, and the run ends', async () => {
    const { read, reads } = files({
      'a.schema.json': {
        $schema: SCHEMA_2020,
        properties: { b: { $ref: './b.schema.json#/$defs/B' } },
        $defs: { Kind: { enum: ['x', 'y'] } },
      },
      'b.schema.json': {
        $defs: {
          B: { type: 'object', properties: { kind: { $ref: './a.schema.json#/$defs/Kind' } } },
        },
      },
    })
    const contract = await readContract({ source: { path: 'a.schema.json' } }, { read })
    expect(reads.sort()).toEqual(['a.schema.json', 'b.schema.json'])
    expect([...contract.types.keys()].sort()).toEqual(['A', 'B', 'Kind'])
  })

  test('a ref to an http(s) URL stops the run', async () => {
    const { read, reads } = files({
      'a.schema.json': {
        $schema: SCHEMA_2020,
        properties: { b: { $ref: 'https://example.com/a.json' } },
      },
    })
    const error = await failure(readContract({ source: { path: 'a.schema.json' } }, { read }))
    expect(error.message).toContain('only local and relative file $ref values are supported')
    expect(error.source).toEqual({ file: 'a.schema.json', pointer: '/properties/b' })
    expect(reads).toEqual(['a.schema.json'])
  })

  test('the file graph gives the read path of each file, for --watch', async () => {
    const paths = await sourceFiles(
      { source: { path: 'graph/order.schema.json' } },
      { read: fixture },
    )
    expect(paths.sort()).toEqual([
      'graph/address.schema.json',
      'graph/order.schema.json',
      'graph/parts/line-item.schema.json',
    ])
  })
})

describe('FR-9: keep refs in the root folder, and stop on name collisions', () => {
  test('a ref out of the folder of the source file stops the run and reads no file', async () => {
    const { read, reads } = files({
      'schemas/a.schema.json': {
        $schema: SCHEMA_2020,
        properties: { b: { $ref: '../../secrets/x.json' } },
      },
    })
    const error = await failure(
      readContract({ source: { path: 'schemas/a.schema.json' } }, { read }),
    )
    expect(error.message).toContain('a $ref must stay in the folder of the source file')
    expect(reads).toEqual(['schemas/a.schema.json'])
  })

  test('an absolute file path stops the run', async () => {
    const { read } = files({
      'a.schema.json': { $schema: SCHEMA_2020, properties: { b: { $ref: '/etc/x.json' } } },
    })
    const error = await failure(readContract({ source: { path: 'a.schema.json' } }, { read }))
    expect(error.message).toContain('a $ref must stay in the folder of the source file')
  })

  test('two files that each define a type with the same name stop the run', async () => {
    const { read } = files({
      'order.schema.json': {
        $schema: SCHEMA_2020,
        properties: {
          home: { $ref: './a.json#/$defs/Address' },
          work: { $ref: './b.json#/$defs/Address' },
        },
      },
      'a.json': { $defs: { Address: { type: 'object', properties: { a: { type: 'string' } } } } },
      'b.json': { $defs: { Address: { type: 'object', properties: { b: { type: 'string' } } } } },
    })
    const error = await failure(readContract({ source: { path: 'order.schema.json' } }, { read }))
    expect(error.message).toContain('a.json#/$defs/Address')
    expect(error.message).toContain('b.json#/$defs/Address')
    expect(error.message).toContain('x-millwork-name')
  })

  test('x-millwork-name on a definition gives its type name, and removes the collision', async () => {
    const { read } = files({
      'order.schema.json': {
        $schema: SCHEMA_2020,
        properties: {
          home: { $ref: './a.json#/$defs/Address' },
          work: { $ref: './b.json#/$defs/Address' },
        },
      },
      'a.json': { $defs: { Address: { type: 'object', properties: { a: { type: 'string' } } } } },
      'b.json': {
        $defs: {
          Address: {
            'x-millwork-name': 'WorkAddress',
            type: 'object',
            properties: { b: { type: 'string' } },
          },
        },
      },
    })
    const contract = await readContract({ source: { path: 'order.schema.json' } }, { read })
    const order = contract.types.get('Order') as ObjectType
    expect(order.fields.map(f => f.type)).toEqual([
      { kind: 'ref', name: 'Address' },
      { kind: 'ref', name: 'WorkAddress' },
    ])
  })
})

describe('FR-10: warn on keywords that the IR cannot hold, and watch the file graph', () => {
  test('a property with if and then gives one warning with the pointer', async () => {
    const warn = vi.fn()
    const contract = await graph(warn)
    expect(warn.mock.calls).toEqual([
      [
        'order.schema.json#/properties/billing: "if" and "then" are not supported; the field keeps its other rules',
      ],
    ])
    const billing = contract.types.get('OrderBilling') as ObjectType
    expect(billing.fields[0]).toMatchObject({ name: 'vat', rules: { maxLength: 20 } })
  })

  test('each keyword of the list gives a warning, and a property with a keyword name does not', async () => {
    const warn = vi.fn()
    const { read } = files({
      'a.schema.json': {
        $schema: SCHEMA_2020,
        properties: {
          if: { type: 'string' },
          map: { type: 'object', patternProperties: { '^x': { type: 'string' } } },
          pair: { type: 'array', prefixItems: [{ type: 'string' }] },
          tree: { $dynamicRef: '#node' },
        },
      },
    })
    await readContract({ source: { path: 'a.schema.json' } }, { read, warn })
    expect(warn.mock.calls.map(([message]) => message as string)).toEqual([
      'a.schema.json#/properties/map: "patternProperties" is not supported; the field keeps its other rules',
      'a.schema.json#/properties/pair: "prefixItems" is not supported; the field keeps its other rules',
      'a.schema.json#/properties/tree: "$dynamicRef" is not supported; the field keeps its other rules',
    ])
  })

  test('--watch writes the files again when the second file changes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'millwork-codegen-'))
    const from = (name: string) =>
      fileURLToPath(new URL(`./fixtures/graph/${name}`, import.meta.url))
    mkdirSync(join(dir, 'parts'))
    for (const name of ['order.schema.json', 'address.schema.json', 'parts/line-item.schema.json'])
      copyFileSync(from(name), join(dir, name))
    writeFileSync(
      join(dir, 'millwork.config.json'),
      JSON.stringify({ source: { path: 'order.schema.json' }, out: 'generated' }),
    )
    const out: string[] = []
    const controller = new AbortController()
    const io = {
      cwd: dir,
      stdout: (s: string) => out.push(s),
      stderr: () => {},
      signal: controller.signal,
    }
    try {
      expect(await run(['--watch'], io)).toBe(0)
      expect(out.join('\n')).toContain('address.schema.json')
      const structures = join(dir, 'generated/structures.ts')
      expect(readFileSync(structures, 'utf8')).not.toContain('zip')
      const address = JSON.parse(readFileSync(join(dir, 'address.schema.json'), 'utf8')) as {
        $defs: { Address: { properties: Record<string, unknown> } }
      }
      address.$defs.Address.properties['zip'] = { type: 'string' }
      await vi.waitFor(
        () => {
          // On macOS, fs.watch starts some ms after run() returns, so the test writes again until the watcher sees a write.
          writeFileSync(join(dir, 'address.schema.json'), JSON.stringify(address))
          expect(existsSync(structures) && readFileSync(structures, 'utf8')).toContain('zip')
        },
        { timeout: 5000, interval: 50 },
      )
    } finally {
      controller.abort()
    }
  })
})

describe('a $ref in another file resolves in that file', () => {
  test('a field of an allOf part from another file follows the local refs of that file', async () => {
    const { read } = files({
      'a.schema.json': {
        $schema: SCHEMA_2020,
        title: 'A',
        allOf: [{ $ref: 'base.schema.json' }, { properties: { name: { type: 'string' } } }],
        'x-parts': { id: { enum: ['WRONG'] } },
      },
      'base.schema.json': {
        $schema: SCHEMA_2020,
        title: 'Base',
        properties: { id: { $ref: '#/x-parts/id' } },
        'x-parts': { id: { type: 'string', format: 'uuid' } },
      },
    })
    const contract = await readContract({ source: { path: 'a.schema.json' } }, { read })
    const a = contract.types.get('A') as ObjectType
    expect(a.fields.find(f => f.name === 'id')?.type).toMatchObject({ kind: 'scalar' })
    expect(JSON.stringify([...contract.types.values()])).not.toContain('WRONG')
  })

  test('a $ref to a part of a schema in another file follows the local refs of that file', async () => {
    const { read } = files({
      'm.schema.json': {
        $schema: SCHEMA_2020,
        title: 'M',
        properties: { addr: { $ref: 'n.schema.json#/$defs/Holder/properties/addr' } },
      },
      'n.schema.json': {
        $schema: SCHEMA_2020,
        $defs: {
          Holder: { properties: { addr: { $ref: '#/$defs/Addr' } } },
          Addr: { properties: { street: { type: 'string' } } },
        },
      },
    })
    const contract = await readContract({ source: { path: 'm.schema.json' } }, { read })
    const m = contract.types.get('M') as ObjectType
    expect(m.fields.find(f => f.name === 'addr')?.type).toEqual({ kind: 'ref', name: 'Addr' })
  })
})

describe('a $ref that the reader cannot follow stops the run with a ContractError', () => {
  const one = (schema: Record<string, unknown>) =>
    readContract(
      { source: { path: 'a.schema.json' } },
      { read: files({ 'a.schema.json': { $schema: SCHEMA_2020, title: 'A', ...schema } }).read },
    )

  test('a $ref to the root of the root file', async () => {
    const error = await failure(
      one({ properties: { kids: { type: 'array', items: { $ref: '#' } } } }),
    )
    expect(error.message).toContain('#')
  })

  test('a $ref to an $anchor', async () => {
    const error = await failure(
      one({ properties: { a: { $ref: '#addr' } }, $defs: { X: { $anchor: 'addr' } } }),
    )
    expect(error.message).toContain('#addr')
  })

  test('a bad percent escape', async () => {
    const error = await failure(one({ properties: { a: { $ref: '#/$defs/Bad%' } } }))
    expect(error.message).toContain('#/$defs/Bad%')
  })

  test('a backslash in a file path', async () => {
    const error = await failure(one({ properties: { a: { $ref: '..\\..\\x.schema.json' } } }))
    expect(error.message).toContain('x.schema.json')
  })
})

describe('NFR-1: no network', () => {
  test('a schema with refs reads files only through the read option', async () => {
    const fetch = vi.fn(() => {
      throw new Error('the network is blocked')
    })
    vi.stubGlobal('fetch', fetch)
    try {
      await graph()
      expect(fetch).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
