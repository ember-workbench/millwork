import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { Money, Shape, codecs, field, money, type ShapeArray } from '@millwork-ts/core'
import { withDefaults } from '@warp-drive/legacy/model/migration-support'
import { build } from 'esbuild'
import { describe, expect, test, vi } from 'vitest'

import {
  CodecTransform,
  codecTransform,
  modelSchema,
  registerTransforms,
  shape,
  shapeArray,
  transforms,
  value,
} from '../src/legacy.js'
import { legacy, push, resource } from './-helpers.js'

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), 'utf8')
const runtimeImports = (path: string) =>
  [...read(path).matchAll(/^(?:import|export) (?!type )[^;]*? from '([^']+)'/gm)].map(m => m[1])

/** The packages that an entry of `src/` imports at run time, also through its other modules. */
async function runtimePackages(entry: string): Promise<string[]> {
  const found = new Set<string>()
  await build({
    entryPoints: [fileURLToPath(new URL(`../src/${entry}`, import.meta.url))],
    bundle: true,
    write: false,
    format: 'esm',
    logLevel: 'silent',
    plugins: [
      {
        name: 'record-packages',
        setup({ onResolve }) {
          onResolve({ filter: /^[^.]/ }, ({ path, kind }) => {
            if (kind === 'entry-point') return undefined
            found.add(path)
            return { path, external: true }
          })
        },
      },
    ],
  })
  return [...found].sort()
}

describe('the legacy entry', () => {
  // An app on ember-data 5.8 can have a second @warp-drive/core installed. If a transform
  // loaded it, WarpDrive would throw "Multiple versions of WarpDrive detected".
  test('loads no WarpDrive code at run time', async () => {
    // The control: the main entry loads WarpDrive, through transformation.ts.
    expect(await runtimePackages('index.ts')).toContain('@warp-drive/core')
    expect(await runtimePackages('legacy.ts')).toEqual(['@millwork-ts/core', '@sindresorhus/is'])
  })

  test('each core codec has an app-js transform, and the map names each file', () => {
    const files = readdirSync(fileURLToPath(new URL('../app/transforms', import.meta.url)))
    const names = Object.keys(codecs).sort()
    expect(files.map(file => file.replace(/\.js$/, '')).sort()).toEqual(names)
    const appJs = JSON.parse(read('package.json'))['ember-addon']['app-js']
    expect(appJs).toEqual(
      Object.fromEntries(
        names.map(name => [`./transforms/${name}.js`, `./app/transforms/${name}.js`]),
      ),
    )
    for (const name of names) {
      expect(runtimeImports(`app/transforms/${name}.js`)).toEqual([
        '@millwork-ts/warp-drive/legacy',
      ])
    }
  })
})

describe('transforms', () => {
  test('codecTransform(codec) is created the way ember-data creates transforms', () => {
    const transform = codecTransform(money).create()
    const options = { wire: 'decimal' as const }
    const value = transform.deserialize({ amount: '1.50', currency: 'USD' }, options)
    expect(value).toBeInstanceOf(Money)
    expect(transform.serialize(value, options)).toEqual({ amount: '1.50', currency: 'USD' })
    expect(transform.deserialize(null, options)).toBeUndefined()
    expect(transform.serialize(null, options)).toBeNull()
  })

  test('a bad raw value gives undefined', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(
      transforms.money.create().deserialize({ amount: 'x', currency: 'USD' }, {}),
    ).toBeUndefined()
    warn.mockRestore()
  })

  test('transforms has one transform for each core codec, and it is a CodecTransform', () => {
    expect(Object.keys(transforms).sort()).toEqual(Object.keys(codecs).sort())
    expect(transforms.money.create()).toBeInstanceOf(CodecTransform)
  })

  test('registerTransforms registers an adapter codec on the owner by name', () => {
    const registered = new Map<string, unknown>()
    const owner = { register: (name: string, factory: unknown) => registered.set(name, factory) }
    registerTransforms(owner, { price: money })
    const Transform = registered.get('transform:price') as ReturnType<typeof codecTransform>
    expect(Transform.create().deserialize({ amount: 1, currency: 'USD' }, {})).toBeInstanceOf(Money)
  })
})

class Address extends Shape {
  static override type = 'address'
  @field accessor city!: string
}

class LineItem extends Shape {
  static override type = 'line-item'
  @field accessor sku!: string
}

describe('the class form for a legacy-mode record', () => {
  // Ember compiles decorators with legacy semantics: (prototype, key). This calls them so.
  class Order {
    declare note: string
    declare total: Money
    declare shipTo: Address
    declare items: ShapeArray<LineItem>
  }
  const decorations: Array<[unknown, string]> = [
    [value(), 'note'],
    [value('money', { wire: 'decimal' }), 'total'],
    [shape(Address), 'shipTo'],
    [shapeArray(LineItem, { key: 'sku' }), 'items'],
  ]
  for (const [decorator, key] of decorations) {
    ;(decorator as (prototype: object, key: string) => void)(Order.prototype, key)
  }

  test('modelSchema gives the input of withDefaults', () => {
    expect(modelSchema('order', Order)).toEqual({
      type: 'order',
      fields: [
        { kind: 'field', name: 'note' },
        {
          kind: 'field',
          name: 'total',
          type: 'money',
          options: { wire: 'decimal', field: 'total' },
        },
        {
          kind: 'field',
          name: 'shipTo',
          type: 'millwork:shape',
          options: { field: 'shipTo', shape: 'address' },
        },
        {
          kind: 'field',
          name: 'items',
          type: 'millwork:shape',
          options: { field: 'items', shape: 'line-item', array: true, key: 'sku' },
        },
      ],
    })
  })

  test('the schema works on a legacy store', () => {
    const store = legacy([withDefaults(modelSchema('order', Order))])
    const order = push<Order & { hasDirtyAttributes: boolean }>(
      store,
      resource('order', '1', {
        note: 'n',
        total: { amount: '2.00', currency: 'USD' },
        shipTo: { city: 'A' },
        items: [{ sku: 'a' }],
      }),
    )
    expect(order.total.toDecimalString()).toBe('2.00')
    order.shipTo.city = 'B'
    expect(order.hasDirtyAttributes).toBe(true)
    expect(order.items[0]).toBeInstanceOf(LineItem)
  })
})
