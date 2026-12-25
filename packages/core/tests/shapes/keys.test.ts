import { describe, expect, test } from 'vitest'

import { Shape, Slot, field, rawOf, shape, type ShapeArray } from '../../src/index.js'
import { withinCpu } from '../cpu-time.js'

class Item extends Shape {
  static override type = 'keys-item'
  @field accessor sku!: string | undefined
  @field accessor name!: string
}

class Order extends Shape {
  static override type = 'keys-order'
  @field(Item, { array: true, key: 'sku' }) accessor items!: ShapeArray<Item>
}

describe('a keyed shape array with missing or duplicate keys', () => {
  test('members with no key are separate, and a write goes to its own member', () => {
    const o = Order.fromRaw({ items: [{ name: 'a' }, { name: 'b' }] })
    const [x, y] = o.items
    expect(x).not.toBe(y)
    expect(y!.name).toBe('b')
    y!.name = 'B'
    expect(rawOf(o)).toEqual({ items: [{ name: 'a' }, { name: 'B' }] })
    expect(o.items[1]).toBe(y)
  })

  test('members with a duplicate key are separate, and a write goes to its own member', () => {
    const o = Order.fromRaw({
      items: [
        { sku: 'S', name: 'a' },
        { sku: 'S', name: 'b' },
        { sku: 'T', name: 'c' },
      ],
    })
    const [x, y, z] = o.items
    expect(x).not.toBe(y)
    expect(y!.name).toBe('b')
    y!.name = 'B'
    expect(rawOf(o)).toEqual({
      items: [
        { sku: 'S', name: 'a' },
        { sku: 'S', name: 'B' },
        { sku: 'T', name: 'c' },
      ],
    })
    o.items.remove(z!)
    expect(o.items.map(item => item.name)).toEqual(['a', 'B'])
  })

  test('a server reload keeps the identity of the members with a unique key', () => {
    let local: unknown = [{ sku: 'A', name: 'a' }, { name: 'n' }, { sku: 'B', name: 'b' }]
    let remote: unknown = local
    const slot = new Slot(
      { shape: Item, array: true, key: 'sku' },
      { read: () => local, remote: () => remote, write: next => void (local = next) },
    )
    const [a, n, b] = slot.node() as Item[]
    expect(n!.name).toBe('n')
    local = remote = [{ sku: 'B', name: 'b2' }, { name: 'm' }, { sku: 'A', name: 'a2' }]
    const after = slot.node() as Item[]
    expect(after[0]).toBe(b)
    expect(after[2]).toBe(a)
    expect(after[0]!.name).toBe('b2')
    expect(after[1]!.name).toBe('m')
    expect(after[1]).not.toBe(a)
    expect(after[1]).not.toBe(b)
  })

  test('changes() names each member with no key by its own path', () => {
    const o = Order.fromRaw({ items: [{ name: 'a' }, { name: 'b' }] })
    o.items[1]!.name = 'B'
    expect(o.changes()).toHaveLength(1)
    expect(o.changes()[0]).toMatchObject({ kind: 'set', from: 'b', to: 'B' })
  })
})

describe('a member node keeps its row when keys change', () => {
  const two = () =>
    Order.fromRaw({
      items: [
        { sku: 'A', name: 'a' },
        { sku: 'B', name: 'b' },
      ],
    })

  test('a unique-key member still reads its row after another member takes its key', () => {
    const o = two()
    const [a, b] = o.items
    b!.sku = 'A'
    expect(a!.name).toBe('a')
    expect(b!.name).toBe('b')
    expect(o.items[0]).toBe(a)
    expect(o.items[1]).toBe(b)
    b!.sku = 'C'
    expect(a!.name).toBe('a')
    expect(b!.sku).toBe('C')
    expect(o.items[0]).toBe(a)
    expect(o.items[1]).toBe(b)
  })

  test('a member keeps its node when its own key changes', () => {
    const o = two()
    const [a] = o.items
    a!.sku = 'Z'
    expect(a!.name).toBe('a')
    a!.name = 'z'
    expect(rawOf(o)).toEqual({
      items: [
        { sku: 'Z', name: 'z' },
        { sku: 'B', name: 'b' },
      ],
    })
    expect(o.items[0]).toBe(a)
  })

  test('a removed member does not take the row of a new member', () => {
    const o = two()
    const [a] = o.items
    o.items.remove('A')
    o.items.add({ sku: 'C', name: 'c' }, 0)
    expect(a!.name).toBeUndefined()
    expect(o.items[0]).not.toBe(a)
  })
})

describe('a keyed shape array with 10k members', () => {
  const big = () =>
    Order.fromRaw({
      items: Array.from({ length: 10_000 }, (_, i) => ({ sku: `s${i}`, name: 'n' })),
    })

  // Each step was O(n²): 0.7 s for a write and 2.6 s for changes() at 10k members.
  test('a read of each member, a write, isDirty and changes() are fast', () => {
    const o = big()
    const timed = <T>(run: () => T): T => withinCpu(300, run)
    const count = timed(() => o.items.filter(item => item.name === 'n').length)
    expect(count).toBe(10_000)
    timed(() => (o.items[5000]!.name = 'x'))
    expect(timed(() => o.isDirty)).toBe(true)
    expect(timed(() => o.changes())).toEqual([
      { kind: 'set', path: ['items', 's5000', 'name'], from: 'n', to: 'x' },
    ])
    timed(() => o.items.move(0, 9999))
    expect(timed(() => o.changes())).toHaveLength(2)
  })
})

test('a move from an index that has no member changes nothing', () => {
  const Row = shape({ type: 'move-row', fields: [{ name: 'sku' }] })
  const Table = shape({
    type: 'move-table',
    fields: [{ name: 'rows', shape: Row, array: true, key: 'sku' }],
  })
  const raw = { rows: [{ sku: 'a' }, { sku: 'b' }] }
  const table = Table.fromRaw(raw) as Shape & { rows: ShapeArray<Shape> }
  table.rows.move(5, 0)
  expect(rawOf(table)).toEqual(raw)
  expect(table.isDirty).toBe(false)
})
