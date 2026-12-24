import { describe, expect, test } from 'vitest'
import { EUR, MGA, USD, dinero as makeDinero, toSnapshot, type Dinero } from 'dinero.js'
import { dinero as makeBigDinero, USD as BIG_USD } from 'dinero.js/bigint'

import { codecs, dinero, type AnyDinero, type DineroRaw } from '../src/index.js'
import { conformance } from '../../core/tests/conformance.js'

const BTC = { code: 'BTC', base: 10, exponent: 8 }

// The value can have a bigint amount; the snapshot type of dinero.js has one amount type.
const snap = (value: AnyDinero | undefined) => value && toSnapshot(value as Dinero<number>)

conformance(dinero, {
  samples: [
    { raw: { amount: 1999, currency: 'USD' } },
    { raw: { amount: '1999', currency: 'usd' }, canonical: { amount: 1999, currency: 'USD' } },
    { raw: { amount: 500, currency: 'JPY' } },
    { raw: { amount: -1999, currency: 'KWD' } },
    { raw: { amount: '19.99', currency: 'USD' }, options: { wire: 'decimal' } },
    {
      raw: { amount: 19.9, currency: 'USD' },
      options: { wire: 'decimal' },
      canonical: { amount: '19.90', currency: 'USD' },
    },
    { raw: { amount: '19.999', currency: 'USD' }, options: { wire: 'decimal' } },
    {
      raw: { amount: 1999, currency: { code: 'USD', base: 10, exponent: 2 }, scale: 2 },
      options: { wire: 'snapshot' },
    },
    {
      raw: { amount: 19990, currency: { code: 'USD', base: 10, exponent: 2 }, scale: 3 },
      options: { wire: 'snapshot' },
    },
    { raw: { amount: 19990, currency: 'USD', scale: 3 }, options: { wire: 'minor-scaled' } },
    { raw: 1999, options: { wire: 'amount', currency: 'EUR' } },
    { raw: '1999', options: { wire: 'amount', currency: 'EUR' }, canonical: 1999 },
    { raw: { amount: '9007199254740993', currency: 'USD' } },
    {
      raw: { amount: 150000000, currency: 'BTC' },
      options: { currencies: { BTC } },
    },
  ],
  bad: [
    'USD',
    { amount: 1999 },
    { amount: 19.99, currency: 'USD' },
    { amount: '1e3', currency: 'USD' },
    { amount: 1999, currency: 'ZZZ' },
    { amount: 1999, currency: 42 },
    [],
  ],
})

describe('dinero', () => {
  test('hydrate gives a dinero.js object', () => {
    const value = dinero.hydrate({ amount: 1999, currency: 'USD' })
    expect(snap(value)).toEqual({ amount: 1999, currency: USD, scale: 2 })
  })

  test('the currency object comes from dinero.js', () => {
    const value = dinero.hydrate({ amount: 1, currency: 'EUR' })
    expect(snap(value)?.currency).toEqual(EUR)
  })

  test('the currencies option adds a currency', () => {
    const value = dinero.hydrate({ amount: 1, currency: 'BTC' }, { currencies: { BTC } })
    expect(snap(value)).toEqual({ amount: 1, currency: BTC, scale: 8 })
  })

  test('the snapshot wire keeps the currency of the wire', () => {
    const raw = { amount: 1, currency: BTC, scale: 8 }
    expect(
      dinero.serialize(dinero.hydrate(raw, { wire: 'snapshot' }), { wire: 'snapshot' }),
    ).toEqual(raw)
  })

  test('an amount that is not a safe integer gives a bigint dinero', () => {
    const value = dinero.hydrate({ amount: '9007199254740993', currency: 'USD' })
    expect(snap(value)?.amount).toBe(9007199254740993n)
  })

  test('the bigint option always gives a bigint dinero', () => {
    const value = dinero.hydrate({ amount: 1999, currency: 'USD' }, { bigint: true })
    expect(snap(value)?.amount).toBe(1999n)
  })

  test('the decimal wire reads a number amount, but never writes a float', () => {
    const value = dinero.hydrate({ amount: 0.1, currency: 'USD' }, { wire: 'decimal' })
    expect(dinero.serialize(value, { wire: 'decimal' })).toEqual({
      amount: '0.10',
      currency: 'USD',
    })
    expect(dinero.serialize(value)).toEqual({ amount: 10, currency: 'USD' })
  })

  test('the minor wire throws a RangeError when digits would be lost', () => {
    const value = dinero.hydrate(
      { amount: 19999, currency: 'USD', scale: 3 },
      { wire: 'minor-scaled' },
    )
    expect(() => dinero.serialize(value)).toThrow(RangeError)
  })

  test('the amount wire needs the currency option', () => {
    expect(() => dinero.parse?.(1999, { wire: 'amount' })).toThrow()
  })

  test('the freeze does not touch the shared dinero.js objects', () => {
    const value = dinero.hydrate({ amount: 1, currency: 'USD' })
    expect(Object.isFrozen(value)).toBe(true)
    expect(Object.isFrozen(makeDinero({ amount: 1, currency: USD }).calculator)).toBe(false)
  })

  test('the decimal wire does not read exponent notation, as in core', () => {
    expect(dinero.hydrate({ amount: '1e3', currency: 'USD' }, { wire: 'decimal' })).toBeUndefined()
  })

  test('equals normalizes the scale and checks the currency', () => {
    const a = makeDinero({ amount: 1999, currency: USD })
    const b = makeDinero({ amount: 19990, currency: USD, scale: 3 })
    const c = makeDinero({ amount: 1999, currency: EUR })
    expect(dinero.equals(a, b)).toBe(true)
    expect(dinero.equals(a, c)).toBe(false)
    expect(dinero.equals(a, makeDinero({ amount: 2000, currency: USD }))).toBe(false)
  })

  test('equals compares a number dinero with a bigint dinero', () => {
    const a = makeDinero({ amount: 1999, currency: USD })
    expect(dinero.equals(a, makeBigDinero({ amount: 1999n, currency: BIG_USD }))).toBe(true)
    expect(dinero.equals(a, makeBigDinero({ amount: 1998n, currency: BIG_USD }))).toBe(false)
  })

  test('isValue accepts dinero objects only', () => {
    expect(dinero.isValue(makeDinero({ amount: 1, currency: USD }))).toBe(true)
    expect(dinero.isValue({ amount: 1, currency: 'USD' })).toBe(false)
    expect(dinero.isValue(null)).toBe(false)
    expect(() => dinero.serialize({} as never)).toThrow(TypeError)
  })

  test('equals does not throw when the scales are far apart', () => {
    const tiny = dinero.hydrate({ amount: 5e-324, currency: 'USD' }, { wire: 'decimal' })!
    const cent = makeDinero({ amount: 1, currency: USD })
    expect(dinero.equals(cent, tiny)).toBe(false)
    expect(dinero.equals(tiny, cent)).toBe(false)
    expect(dinero.equals(tiny, tiny)).toBe(true)
  })

  test('equals of one amount type compares the whole currency, and uses its base', () => {
    const a = makeDinero({ amount: 100, currency: USD })
    expect(
      dinero.equals(a, makeDinero({ amount: 100, currency: { ...USD, exponent: 3 }, scale: 2 })),
    ).toBe(false)
    const ariary = makeDinero({ amount: 6, currency: MGA })
    expect(dinero.equals(ariary, makeDinero({ amount: 30, currency: MGA, scale: 2 }))).toBe(true)
    expect(dinero.equals(ariary, makeDinero({ amount: 60, currency: MGA, scale: 2 }))).toBe(false)
  })

  test('a scale larger than 1000 is bad input', () => {
    for (const wire of ['minor-scaled', 'snapshot'] as const) {
      const currency = wire === 'snapshot' ? { code: 'USD', base: 10, exponent: 2 } : 'USD'
      const raw = (scale: number) => ({ amount: 1, currency, scale }) as DineroRaw
      expect(dinero.hydrate(raw(1000), { wire })).toBeDefined()
      expect(dinero.hydrate(raw(1001), { wire })).toBeUndefined()
      expect(dinero.hydrate(raw(1e9), { wire })).toBeUndefined()
    }
  })

  test('the currencies option finds a code that is not in upper case', () => {
    const currencies = { sUSD: { code: 'sUSD', base: 10, exponent: 6 } }
    const raw = { amount: 5, currency: 'sUSD' }
    expect(dinero.serialize(dinero.hydrate(raw, { currencies }))).toEqual(raw)
    expect(dinero.hydrate({ amount: 5, currency: 'constructor' }, { currencies })).toBeUndefined()
  })

  test('an unknown wire is bad input on read, after the check of the raw', () => {
    const wire = 'other' as never
    expect(() => dinero.parse?.({ amount: 1, currency: 'USD' }, { wire })).toThrow(
      'unknown wire: other',
    )
    expect(() => dinero.parse?.(5, { wire })).toThrow('not a money object')
  })

  test('codecs is keyed by codec name', () => {
    expect(codecs).toEqual({ dinero })
  })
})
