import { beforeEach, describe, expect, test } from 'vitest'

import {
  RawWrite,
  Shape,
  Slot,
  Value,
  field,
  rawOf,
  registerShapes,
  shape,
  shapeSchema,
  valueCodec,
  type Binding,
  type ShapeArray,
} from '../../src/index.js'

class Card extends Shape {
  static override type = 'raw-card'
  @field accessor last4!: string
}

class Iban extends Value {
  static override type = 'raw-iban'
  @field accessor code!: string
  @field('decimal', { optional: true }) accessor limit!: unknown
}

class Line extends Shape {
  static override type = 'raw-line'
  @field accessor sku!: string
  @field('decimal', { optional: true }) accessor qty!: unknown
}

class Doc extends Shape {
  static override type = 'raw-doc'
  @field(undefined, { optional: true }) accessor meta!: unknown
  @field({ card: Card, iban: Iban }, { optional: true }) accessor pay!: Card | Iban | object
  @field(Line, { array: true, key: 'sku', optional: true }) accessor lines!: ShapeArray<Line>
  @field(Line, { array: true, optional: true }) accessor plain!: ShapeArray<Line>
  @field(Line, { optional: true }) accessor first!: Line | object | undefined
}

type Raw = Record<string, unknown>

/** A shape whose remote raw is `remote` and whose local raw is `local`. */
function slot(remote: unknown, local: unknown) {
  let current = local
  const binding: Binding = {
    read: () => current,
    remote: () => remote,
    write: next => {
      current = next
    },
  }
  const doc = new Slot({ shape: Doc }, binding).node() as Doc
  return { doc, read: () => current as Raw }
}

const dirty = (remote: unknown, local: unknown) => slot(remote, local).doc.isDirty

describe('the equality of raw forms', () => {
  test('null and a missing field are equal, and they are not equal to a value', () => {
    expect(dirty({ first: null }, {})).toBe(false)
    expect(dirty({ first: null }, { first: { sku: 'a' } })).toBe(true)
    expect(dirty({ first: { sku: 'a' } }, { first: null })).toBe(true)
  })

  test('a field with no codec compares its JSON', () => {
    expect(dirty({ meta: [1, { a: [2] }] }, { meta: [1, { a: [2] }] })).toBe(false)
    expect(dirty({ meta: [1, 2] }, { meta: [1] })).toBe(true)
    expect(dirty({ meta: [1, 2] }, { meta: [1, 3] })).toBe(true)
    expect(dirty({ meta: { a: 1 } }, { meta: { a: 1, b: 2 } })).toBe(true)
    expect(dirty({ meta: [1] }, { meta: { 0: 1 } })).toBe(true)
    expect(dirty({ meta: 'a' }, { meta: 'b' })).toBe(true)
  })

  test('a codec field compares its value, and bad raw compares its JSON', () => {
    const qty = (value: unknown) => ({ first: { sku: 'a', qty: value } })
    expect(dirty(qty('1.0'), qty('1.00'))).toBe(false)
    expect(dirty(qty('1.0'), qty('2'))).toBe(true)
    expect(dirty(qty('bad'), qty('bad'))).toBe(false)
    expect(dirty(qty(['bad']), qty(['bad']))).toBe(false)
    expect(dirty(qty(['bad']), qty('1'))).toBe(true)
  })

  test('a polymorphic field compares the fields of its class', () => {
    const iban = (limit: string) => ({ pay: { $type: 'iban', code: 'X', limit } })
    expect(dirty(iban('1.0'), iban('1'))).toBe(false)
    expect(dirty(iban('1.0'), iban('2'))).toBe(true)
    expect(dirty(iban('1'), { pay: { $type: 'card', code: 'X', limit: '1' } })).toBe(true)
    expect(dirty({ pay: { $type: 'x', a: 1 } }, { pay: { $type: 'x', a: 1 } })).toBe(false)
    expect(dirty({ pay: 'bad' }, { pay: 'bad!' })).toBe(true)
  })

  test('a shape array compares its members, and a raw of another form compares its JSON', () => {
    const lines = (...qty: string[]) => ({ lines: qty.map((q, i) => ({ sku: `${i}`, qty: q })) })
    expect(dirty(lines('1', '2'), lines('1.0', '2.0'))).toBe(false)
    expect(dirty(lines('1', '2'), lines('1'))).toBe(true)
    expect(dirty({ lines: 'bad' }, lines('1'))).toBe(true)
    expect(dirty(lines('1'), { lines: 'bad' })).toBe(true)
    expect(dirty({ first: 'bad' }, { first: { sku: 'a' } })).toBe(true)
    expect(dirty({ first: ['bad'] }, { first: ['bad'] })).toBe(false)
  })

  test('a field that the class does not have compares its JSON', () => {
    expect(dirty({ other: { a: 1 } }, { other: { a: 1 } })).toBe(false)
    expect(dirty({ other: { a: 1 } }, { other: { a: 2 } })).toBe(true)
  })
})

describe('changes', () => {
  test('a raw with another form gives one change for the whole field', () => {
    const at = (remote: Raw, local: Raw) => slot(remote, local).doc.changes()
    expect(at({ first: 'bad' }, { first: { sku: 'a' } })).toEqual([
      { kind: 'set', path: ['first'], from: 'bad', to: { sku: 'a' } },
    ])
    expect(at({ first: { sku: 'a' } }, { first: 5 })).toEqual([
      { kind: 'set', path: ['first'], from: { sku: 'a' }, to: 5 },
    ])
    expect(at({ lines: 'bad' }, { lines: [] })).toEqual([
      { kind: 'set', path: ['lines'], from: 'bad', to: [] },
    ])
    expect(at({ lines: [] }, { lines: null })).toEqual([
      { kind: 'set', path: ['lines'], from: [], to: null },
    ])
  })

  test('a polymorphic field gives its fields for one class, and one change for two classes', () => {
    const card = { $type: 'card', last4: '1' }
    expect(slot({ pay: card }, { pay: { ...card, last4: '2' } }).doc.changes()).toEqual([
      { kind: 'set', path: ['pay', 'last4'], from: '1', to: '2' },
    ])
    const iban = { $type: 'iban', code: 'X' }
    expect(slot({ pay: card }, { pay: iban }).doc.changes()).toEqual([
      { kind: 'set', path: ['pay'], from: card, to: iban },
    ])
    const unknown = { $type: 'x' }
    expect(slot({ pay: card }, { pay: unknown }).doc.changes()).toEqual([
      { kind: 'set', path: ['pay'], from: card, to: unknown },
    ])
  })

  test('a field that the class does not have gives a change', () => {
    expect(slot({ other: 1 }, { other: 2 }).doc.changes()).toEqual([
      { kind: 'set', path: ['other'], from: 1, to: 2 },
    ])
  })

  test('members give remove, add, set and move, in this order', () => {
    const row = (sku: string, qty: string) => ({ sku, qty })
    const remote = { lines: [row('a', '1'), row('b', '1'), row('c', '1')] }
    const local = { lines: [row('c', '1'), row('d', '1'), row('a', '2')] }
    expect(
      slot(remote, local)
        .doc.changes()
        .map(c => [c.kind, c.path.join('.')]),
    ).toEqual([
      ['remove', 'lines.b'],
      ['add', 'lines.d'],
      ['set', 'lines.a.qty'],
      ['move', 'lines'],
    ])
  })
})

describe('rollback of one path', () => {
  const row = (sku: string, qty: string) => ({ sku, qty })
  const remote = { lines: [row('a', '1'), row('b', '1')], first: row('x', '1') }

  function after(local: Raw, path: string[], from: Raw = remote): Raw {
    const { doc, read } = slot(from, local)
    doc.rollback(path)
    return read()
  }

  test('a field in a member, a changed member, an added member and a removed member', () => {
    const changed = { ...remote, lines: [row('a', '2'), row('b', '2')] }
    expect(after(changed, ['lines', 'a', 'qty'])['lines']).toEqual([row('a', '1'), row('b', '2')])
    expect(after(changed, ['lines', 'b'])['lines']).toEqual([row('a', '2'), row('b', '1')])
    const added = { ...remote, lines: [...remote.lines, row('c', '1')] }
    expect(after(added, ['lines', 'c'])).toEqual(remote)
    const removed = { ...remote, lines: [row('b', '1')] }
    expect(after(removed, ['lines', 'a'])).toEqual(remote)
    expect(after({ ...remote, lines: [] }, ['lines', 'b'])['lines']).toEqual([row('b', '1')])
  })

  test('a path with no member changes nothing', () => {
    const local = { ...remote, lines: [row('a', '2')] }
    expect(after(local, ['lines', 'z', 'qty'])).toEqual(local)
    expect(after(local, ['lines', 'z'])).toEqual(local)
  })

  test('a list or an object that is missing on one side', () => {
    expect(after({ lines: null }, ['lines', 'a'])['lines']).toEqual([row('a', '1')])
    expect(after({ lines: [row('a', '1')] }, ['lines', 'a'], { lines: null })['lines']).toEqual([])
    expect(after({ first: null }, ['first', 'sku'])['first']).toEqual({ sku: 'x' })
    expect(after({ first: row('y', '1') }, ['first', 'qty'], {})['first']).toEqual({ sku: 'y' })
  })

  test('a polymorphic field uses the local class, else the remote class', () => {
    const card = { $type: 'card', last4: '1' }
    const from = { pay: card }
    expect(after({ pay: { ...card, last4: '2' } }, ['pay', 'last4'], from)).toEqual(from)
    expect(after({ pay: { last4: '2' } }, ['pay', 'last4'], from)['pay']).toEqual({ last4: '1' })
    expect(after({ pay: { last4: '2' } }, ['pay', 'last4'], { pay: {} })['pay']).toEqual({})
  })

  test('a field that the class does not have, and a field that goes away', () => {
    expect(after({ other: 2 }, ['other'], { other: 1 })).toEqual({ other: 1 })
    expect(after({ other: 2, meta: 1 }, ['other'], {})).toStrictEqual({ meta: 1 })
  })

  test('a removed member goes back to its remote index', () => {
    const three = { lines: [row('a', '1'), row('b', '1'), row('c', '1')] }
    const local = { lines: [row('a', '1'), row('c', '1')] }
    expect(after(local, ['lines', 'b'], three)).toEqual(three)
  })

  test('the remote class gives the fields when the local raw has no discriminator', () => {
    const Outer = shape({
      type: 'raw-outer',
      fields: [{ name: 'pay', shape: { doc: Doc } }],
    })
    const remoteRaw = { pay: { $type: 'doc', first: row('a', '1') } }
    let local: unknown = { pay: { first: row('b', '2') } }
    const binding: Binding = {
      read: () => local,
      remote: () => remoteRaw,
      write: next => {
        local = next
      },
    }
    const outer = new Slot({ shape: Outer }, binding).node() as Shape
    outer.rollback(['pay', 'first', 'qty'])
    expect(local).toEqual({ pay: { first: row('b', '1') } })
  })
})

describe('the write of a value', () => {
  let doc: Doc
  beforeEach(() => {
    doc = Doc.fromRaw({}) as Doc
  })

  test('null stays null, and a missing value of a plain field removes the field', () => {
    doc = Doc.fromRaw({ first: { sku: 'a' }, meta: 1 }) as Doc
    doc.first = null as never
    doc.meta = null
    expect(rawOf(doc)).toEqual({ first: null, meta: null })
    doc.meta = undefined
    expect(rawOf(doc)).toEqual({ first: null })
    doc.first = undefined
    expect(rawOf(doc)).toEqual({ first: null })
  })

  test('a shape field takes an instance or field values', () => {
    doc.first = Line.fromRaw({ sku: 'a' })
    expect(rawOf(doc)).toEqual({ first: { sku: 'a' } })
    doc.first = { sku: 'b' }
    expect(rawOf(doc)).toEqual({ first: { sku: 'b' } })
    expect(() => (doc.first = 5 as never)).toThrow('raw-line: cannot write 5')
  })

  test('a polymorphic field takes an instance, or field values with the discriminator', () => {
    doc.pay = Card.fromRaw({ last4: '1' })
    expect(rawOf(doc)).toEqual({ pay: { last4: '1', $type: 'card' } })
    doc.pay = new Iban({ code: 'X' })
    expect(rawOf(doc)).toEqual({ pay: { code: 'X', $type: 'iban' } })
    doc.pay = { $type: 'card', last4: '2' }
    expect(rawOf(doc)).toEqual({ pay: { last4: '2', $type: 'card' } })
    expect(() => (doc.pay = Line.fromRaw({}))).toThrow('Line is not in the map')
    expect(() => (doc.pay = { last4: '2' })).toThrow('the value has no known "$type"')
  })

  test('a shape array takes a list of members only', () => {
    doc.lines = [{ sku: 'a' }, Line.fromRaw({ sku: 'b' })] as never
    expect(rawOf(doc)).toEqual({ lines: [{ sku: 'a' }, { sku: 'b' }] })
    expect(() => (doc.lines = {} as never)).toThrow('a shape array needs an array')
  })
})

describe('members and nodes', () => {
  test('a list with no key names its members by index, and remove takes an index', () => {
    const doc = Doc.fromRaw({ plain: [{ sku: 'a' }, { sku: 'b' }, { sku: 'c' }] }) as Doc
    doc.plain[1]!.sku = 'B'
    expect(doc.changes().map(c => c.path)).toEqual([['plain', '1', 'sku']])
    doc.plain.remove(0)
    expect(doc.plain.map(line => line.sku)).toEqual(['B', 'c'])
    doc.plain.remove(doc.plain[1]!)
    expect(doc.plain.map(line => line.sku)).toEqual(['B'])
  })

  test('a list that is null has no members, and add makes the list', () => {
    const doc = Doc.fromRaw({ lines: null }) as Doc
    expect([...doc.lines]).toEqual([])
    doc.lines.add({ sku: 'a' })
    expect(rawOf(doc)).toEqual({ lines: [{ sku: 'a' }] })
  })

  test('a removed member reads undefined, and a write to it changes nothing', () => {
    const doc = Doc.fromRaw({ lines: [{ sku: 'a' }, { sku: 'b' }] }) as Doc
    const line = doc.lines[1]!
    doc.lines.remove('b')
    expect(line.sku).toBeUndefined()
    line.sku = 'z'
    expect(rawOf(doc)).toEqual({ lines: [{ sku: 'a' }] })
    doc.lines = null as never
    line.sku = 'z'
    expect(line.sku).toBeUndefined()
    expect(rawOf(doc)).toEqual({ lines: null })
  })

  test('a member stays the same shape when a second member takes its key', () => {
    const doc = Doc.fromRaw({ lines: [{ sku: 'a', meta: 1 }] }) as Doc
    const line = doc.lines[0]!
    doc.lines.add({ sku: 'a' })
    expect(doc.lines[0]).toBe(line)
    expect(doc.lines[1]).not.toBe(line)
  })

  test('a polymorphic node: a shape, a value that is kept, and nothing for an unknown type', () => {
    const doc = Doc.fromRaw({ pay: { $type: 'iban', code: 'X' } }) as Doc
    const value = doc.pay
    expect(value).toBeInstanceOf(Iban)
    expect(doc.pay).toBe(value)
    doc.pay = { $type: 'card', last4: '1' }
    expect(doc.pay).toBeInstanceOf(Card)
    expect(doc.pay).toBe(doc.pay)
    expect((Doc.fromRaw({ pay: { $type: 'x' } }) as Doc).pay).toBeUndefined()
  })

  test('a list of values gives each value, and keeps it while the raw is the same', () => {
    const Bag = shape({ type: 'raw-bag', fields: [{ name: 'ibans', shape: Iban, array: true }] })
    const bag = Bag.fromRaw({ ibans: [{ code: 'A' }, { code: 'B' }] }) as Shape & {
      ibans: ShapeArray<Iban>
    }
    const [first] = bag.ibans
    expect(bag.ibans.map(iban => iban.code)).toEqual(['A', 'B'])
    bag.ibans.add(new Iban({ code: 'C' }))
    expect(bag.ibans).toHaveLength(3)
    expect(bag.ibans[0]).toBe(first)
  })

  test('a Slot reads a given raw, prepares a raw write, and does not take a leaf', () => {
    const binding: Binding = { read: () => null, remote: () => null, write: () => {} }
    const lines = new Slot({ shape: Line, array: true }, binding)
    expect(lines.node([{ sku: 'a' }])).toHaveLength(1)
    expect(lines.node(undefined)).toHaveLength(0)
    const raw = [{ sku: 'b' }]
    expect(lines.prepare(new RawWrite(raw))).toBe(raw)
    expect(lines.prepare([{ sku: 'b' }])).toEqual(raw)
    expect(() => new Slot({ codec: 'decimal' }, binding)).toThrow('a Slot holds a shape')
    const poly = new Slot({ shape: { line: Line } }, binding)
    expect(poly.node({ $type: 'line' })).toBeInstanceOf(Line)
    const nulled = new Slot({ shape: { line: Line }, discriminator: null as never }, binding)
    expect(nulled.node({ $type: 'line' })).toBeInstanceOf(Line)
  })
})

describe('definitions', () => {
  test('the last definition of a field name counts', () => {
    const Twice = shape({
      type: 'raw-twice',
      fields: [{ name: 'n', codec: 'decimal' }, { name: 'n' }],
    })
    expect((Twice.fromRaw({ n: '1.0' }) as Shape & { n: unknown }).n).toBe('1.0')
  })

  test('a field names a class or a codec, and an unknown name throws', () => {
    registerShapes(Line, Iban)
    const Named = shape({
      type: 'raw-named',
      fields: [
        { name: 'line', shape: 'raw-line' },
        { name: 'iban', codec: 'raw-iban' },
        { name: 'noShape', shape: 'raw-none' },
        { name: 'noCodec', codec: 'raw-none' },
        { name: 'poly', shape: { a: Line } },
      ],
    })
    const named = Named.fromRaw({
      line: { sku: 'a' },
      iban: { code: 'X' },
      poly: { $type: 'a' },
    }) as Shape & Record<string, unknown>
    expect(named['line']).toBeInstanceOf(Line)
    expect(named['iban']).toBeInstanceOf(Iban)
    expect(named['poly']).toBeInstanceOf(Line)
    expect(() => named['noShape']).toThrow('no shape or value named "raw-none"')
    expect(() => named['noCodec']).toThrow('no codec named "raw-none"')
  })
})

describe('the check of a raw value', () => {
  const issues = (raw: unknown) => {
    const result = shapeSchema(Doc)['~standard'].validate(raw)
    return 'issues' in result ? result.issues : undefined
  }

  test('a list, a member, a polymorphic field and an object each give their issue', () => {
    expect(issues(5)).toEqual([{ message: '[millwork] value: not an object', path: [] }])
    expect(issues({ lines: 5 })).toEqual([
      { message: '[millwork] lines: not an array', path: ['lines'] },
    ])
    expect(issues({ lines: [{ sku: 'a' }, {}] })).toEqual([
      { message: '[millwork] lines.1.sku: required', path: ['lines', 1, 'sku'] },
    ])
    expect(issues({ pay: { $type: 'x' } })).toEqual([
      { message: '[millwork] pay: unknown $type', path: ['pay', '$type'] },
    ])
    expect(issues({ pay: { $type: 'iban' } })).toEqual([
      { message: '[millwork] pay.code: required', path: ['pay', 'code'] },
    ])
    expect(issues({ first: { sku: 'a', qty: 'bad' }, meta: 1 })).toEqual([
      { message: '[millwork] first.qty: not a decimal: "bad"', path: ['first', 'qty'] },
    ])
    expect(issues({ pay: { $type: 'card', last4: '1' }, lines: [], meta: null })).toBeUndefined()
  })

  test('the codec of a value class rejects a bad raw and compares the fields', () => {
    const codec = valueCodec(Iban)
    expect(() => codec.parse?.({})).toThrow('code: required')
    const one = codec.parse!({ code: 'X', limit: '1' })
    expect(codec.equals(one, codec.parse!({ code: 'X', limit: '1.0' }))).toBe(true)
    expect(codec.equals(one, codec.parse!({ code: 'X', limit: '2' }))).toBe(false)
  })
})
