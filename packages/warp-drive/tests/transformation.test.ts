import { Money, Value, codecs, defineCodec, field, money, type Decimal } from '@millwork-ts/core'
import { withDefaults as polarisDefaults } from '@warp-drive/core/reactive'
import { Type } from '@warp-drive/core/types/symbols'
import { withDefaults } from '@warp-drive/legacy/model/migration-support'
import { describe, expect, test, vi } from 'vitest'

import {
  checkout,
  registerCodecs,
  transformation,
  transformations,
  valueArrayField,
  valueField,
} from '../src/index.js'
import { cacheOf, legacy, polaris, push, resource } from './-helpers.js'

const record = {} as never

describe('transformation()', () => {
  test('turns a codec into a Transformation under its name, or another name', () => {
    expect(transformation(money)[Type]).toBe('money')
    expect(transformation(money, 'price')[Type]).toBe('price')
  })

  test('hydrates and serializes with the codec options; bad raw is undefined', () => {
    const t = transformation(money)
    const options = { field: 'total', wire: 'decimal' }
    const value = t.hydrate({ amount: '1.50', currency: 'USD' }, options, record)
    expect(value?.toDecimalString()).toBe('1.50')
    expect(t.serialize(value!, options, record)).toEqual({ amount: '1.50', currency: 'USD' })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(t.hydrate({ amount: 'x', currency: 'USD' } as never, options, record)).toBeUndefined()
    warn.mockRestore()
  })

  test('transformations() gives each core codec and its array: variant', () => {
    const names = transformations().map(t => t[Type])
    for (const name of Object.keys(codecs)) {
      expect(names).toContain(name)
      expect(names).toContain(`array:${name}`)
    }
  })

  test('registerCodecs adds an adapter codec to transformations() by name', () => {
    const upper = defineCodec<string, string, undefined>({
      name: 'upper',
      parse: raw => raw.toUpperCase(),
      format: value => value.toLowerCase(),
      isValue: (input): input is string => typeof input === 'string',
    })
    registerCodecs({ upper })
    expect(transformations().map(t => t[Type])).toContain('upper')
    expect(transformations({ upper }).map(t => t[Type])).toEqual([
      'upper',
      'array:upper',
      'millwork:shape',
      'millwork:value',
      'array:millwork:value',
    ])
  })
})

const orderFields = [
  valueField('total', 'money', { wire: 'decimal' }),
  valueField('subtotal', money),
  valueArrayField('prices', 'money'),
  valueArrayField('rates', 'decimal'),
]

const attributes = {
  total: { amount: '19.99', currency: 'USD' },
  subtotal: { amount: 1000, currency: 'USD' },
  prices: [
    { amount: 1, currency: 'USD' },
    { amount: 2, currency: 'USD' },
  ],
  rates: ['0.5', '0.25'],
}

type Order = {
  total: Money
  subtotal: Money
  prices: Money[]
  rates: Decimal[]
}

describe('valueField() on a Polaris record', () => {
  function setup() {
    const store = polaris([polarisDefaults({ type: 'order', fields: orderFields })])
    return { store, record: push<Order>(store, resource('order', '1', attributes)) }
  }

  test('puts the field name in options.field', () => {
    expect(valueField('total', 'money', { wire: 'decimal' })).toEqual({
      kind: 'field',
      name: 'total',
      type: 'money',
      options: { wire: 'decimal', field: 'total' },
    })
  })

  test('record.total === record.total (the memo, ADR 0002)', () => {
    const { record } = setup()
    expect(record.total).toBeInstanceOf(Money)
    expect(record.total).toBe(record.total)
    expect(record.total.toDecimalString()).toBe('19.99')
  })

  test('a new raw value from the server gives a new value; equal JSON too', () => {
    const { store, record } = setup()
    const before = record.total
    store.push(resource('order', '1', { total: { amount: '5.00', currency: 'USD' } }))
    expect(record.total).not.toBe(before)
    expect(record.total.toDecimalString()).toBe('5.00')
    const now = record.total
    store.push(resource('order', '1', { total: { amount: '5.00', currency: 'USD' } }))
    expect(record.total).not.toBe(now)
    expect(record.total.equals(now)).toBe(true)
  })

  test('array elements keep their identity, for object and primitive raw values', () => {
    const { record } = setup()
    const [first, second] = record.prices
    expect(record.prices[0]).toBe(first)
    expect(record.prices[1]).toBe(second)
    expect(first).not.toBe(second)
    const rate = record.rates[0]
    expect(record.rates[1]).not.toBe(rate)
    expect(record.rates[0]).toBe(rate)
    expect(rate?.toString()).toBe('0.5')
  })

  test('the memo follows a local write on the editable record, and keeps the remote value', async () => {
    const { record } = setup()
    const editable = await checkout<Order>(record)
    const remote = editable.total
    editable.total = Money.fromDecimal('9.00', 'EUR')
    const local = editable.total
    expect(local.toString()).toBe('9.00 EUR')
    expect(editable.total).toBe(local)
    expect(local).not.toBe(remote)
    expect(record.total.toDecimalString()).toBe('19.99')
    expect(record.total).toBe(record.total)
  })

  test('a set of an equal value back to the remote value clears the change', async () => {
    const { store, record } = setup()
    const editable = await checkout<Order>(record)
    editable.total = Money.fromDecimal('1.00', 'USD')
    expect(cacheOf(store, record, 'total').changed).toEqual(['total'])
    // Equal by `equals`, not by reference, and with another scale.
    editable.total = Money.fromDecimal('19.990', 'USD')
    expect(cacheOf(store, record, 'total').changed).toEqual([])
    expect(record.total.toDecimalString()).toBe('19.99')
  })

  test('a write on the immutable record throws', () => {
    const { record } = setup()
    expect(() => {
      record.total = Money.fromDecimal('1.00', 'USD')
    }).toThrow()
  })
})

describe('valueField() on a legacy-mode record', () => {
  test('the record is editable, and an equal value clears the change', () => {
    const store = legacy([withDefaults({ type: 'order', fields: orderFields })])
    const order = push<Order & { hasDirtyAttributes: boolean }>(
      store,
      resource('order', '1', attributes),
    )
    expect(order.total).toBe(order.total)
    order.total = Money.fromDecimal('2.00', 'USD')
    expect(order.hasDirtyAttributes).toBe(true)
    order.total = Money.fromDecimal('19.99', 'USD')
    expect(order.hasDirtyAttributes).toBe(false)
  })
})

class Price extends Value {
  static override type = 'price'
  @field('money') accessor amount!: Money
  @field accessor label!: string
}

describe('a Value class as a record field', () => {
  test('valueField(name, ValueClass) hydrates the value and clears an equal write', async () => {
    const store = polaris([polarisDefaults({ type: 'item', fields: [valueField('price', Price)] })])
    const item = push<{ price: Price }>(
      store,
      resource('item', '1', { price: { amount: { amount: 5, currency: 'USD' }, label: 'a' } }),
    )
    expect(item.price).toBeInstanceOf(Price)
    expect(item.price).toBe(item.price)
    const editable = await checkout<{ price: Price }>(item)
    editable.price = item.price.with({ label: 'b' })
    expect(cacheOf(store, item, 'price').changed).toEqual(['price'])
    editable.price = item.price.with({ label: 'a' })
    expect(cacheOf(store, item, 'price').changed).toEqual([])
  })

  test('valueArrayField(name, ValueClass) hydrates each element and keeps its identity', () => {
    const store = polaris([
      polarisDefaults({ type: 'list', fields: [valueArrayField('prices', Price)] }),
    ])
    const list = push<{ prices: Price[] }>(
      store,
      resource('list', '1', {
        prices: [
          { amount: { amount: 1, currency: 'USD' }, label: 'a' },
          { amount: { amount: 2, currency: 'USD' }, label: 'b' },
        ],
      }),
    )
    expect(list.prices[0]).toBeInstanceOf(Price)
    expect(list.prices[0]).toBe(list.prices[0])
    expect(list.prices[1]?.label).toBe('b')
  })
})

describe('the memo key (ADR 0008)', () => {
  test('two fields with no options do not share a value', () => {
    const store = polaris([
      polarisDefaults({
        type: 'memo-thing',
        fields: [
          { kind: 'field', name: 'a', type: 'decimal' },
          { kind: 'field', name: 'b', type: 'number-string' },
          { kind: 'array', name: 'xs', type: 'decimal' },
          { kind: 'array', name: 'ys', type: 'number-string' },
        ],
      }),
    ])
    const thing = push<{ a: Decimal; b: number; xs: Decimal[]; ys: number[] }>(
      store,
      resource('memo-thing', '1', { a: '12.5', b: '12.5', xs: ['12.5'], ys: ['12.5'] }),
    )
    expect(thing.a.toString()).toBe('12.5')
    expect(thing.b).toBe(12.5)
    expect(thing.a).toBe(thing.a)
    expect(thing.xs[0]!.toString()).toBe('12.5')
    expect(thing.ys[0]).toBe(12.5)
  })

  test('hand-written options with no field do not share a value', () => {
    const store = polaris([
      polarisDefaults({
        type: 'memo-other',
        fields: [
          { kind: 'field', name: 'a', type: 'percent', options: { unit: 'percent' } },
          { kind: 'field', name: 'b', type: 'percent', options: { unit: 'fraction' } },
        ],
      }),
    ])
    const thing = push<{ a: unknown; b: unknown }>(
      store,
      resource('memo-other', '1', { a: 50, b: 50 }),
    )
    expect(thing.a).not.toEqual(thing.b)
    expect(thing.a).toBe(thing.a)
  })
})
