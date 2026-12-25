import { describe, expect, test } from 'vitest'

import { Money, currencyExponent, money } from '../src/index.js'
import { conformance } from './conformance.js'

describe('Money', () => {
  test('the ISO 4217 table gives the minor unit exponent', () => {
    expect(currencyExponent('JPY')).toBe(0)
    expect(currencyExponent('USD')).toBe(2)
    expect(currencyExponent('KWD')).toBe(3)
    expect(currencyExponent('CLF')).toBe(4)
    expect(currencyExponent('XAU')).toBeUndefined()
    expect(currencyExponent('usd')).toBeUndefined()
  })

  test('every code in the table is a currency that Intl knows', () => {
    const known = new Set(Intl.supportedValuesOf('currency'))
    // ICU leaves out the ISO fund codes, and VED is newer than some ICU versions.
    const notInIcu = new Set('BOV CHE CHW CLF COU MXV USN UYI UYW VED'.split(' '))
    for (const code of Money.currencies) {
      expect(known.has(code) || notInIcu.has(code), code).toBe(true)
    }
    expect(Money.currencies.length).toBeGreaterThan(150)
  })

  test('fromMinor uses the currency exponent as the default scale', () => {
    const m = Money.fromMinor(1999n, 'USD')
    expect(m.amount).toBe(1999n)
    expect(m.currency).toBe('USD')
    expect(m.scale).toBe(2)
    expect(m.toDecimalString()).toBe('19.99')
    expect(Money.fromMinor(-5, 'USD').toDecimalString()).toBe('-0.05')
    expect(Money.fromMinor(500, 'JPY').toDecimalString()).toBe('500')
  })

  test('fromDecimal keeps at least the currency exponent', () => {
    expect(Money.fromDecimal('19.9', 'USD').amount).toBe(1990n)
    expect(Money.fromDecimal('19.999', 'USD').scale).toBe(3)
    expect(Money.fromDecimal('-0.5', 'KWD').toDecimalString()).toBe('-0.500')
    expect(() => Money.fromDecimal('1e3', 'USD')).toThrow(TypeError)
    expect(() => Money.fromDecimal('12', 'ZZZ')).toThrow(RangeError)
  })

  test('equals normalizes the scale and compares the currency', () => {
    const a = Money.fromMinor(1990n, 'USD')
    const b = Money.fromMinor(19900n, 'USD', 3)
    expect(a.equals(b)).toBe(true)
    expect(b.equals(a)).toBe(true)
    expect(a.equals(Money.fromMinor(1990n, 'CAD'))).toBe(false)
    expect(a.equals(Money.fromMinor(1991n, 'USD'))).toBe(false)
  })

  test('a Money is immutable', () => {
    const m = Money.fromMinor(1n, 'USD')
    expect(Object.isFrozen(m)).toBe(true)
    expect(() => {
      ;(m as unknown as { amount: bigint }).amount = 2n
    }).toThrow(TypeError)
  })
})

describe('money codec', () => {
  test('a number amount is accepted on read for the decimal wire', () => {
    const m = money.hydrate({ amount: 19.99, currency: 'USD' }, { wire: 'decimal' })
    expect(m?.amount).toBe(1999n)
    expect(money.serialize(m, { wire: 'decimal' })).toEqual({ amount: '19.99', currency: 'USD' })
  })

  test('the minor wire writes a string when the amount is not a safe integer', () => {
    const big = Money.fromMinor(2n ** 60n, 'USD')
    expect(money.serialize(big)).toEqual({ amount: '1152921504606846976', currency: 'USD' })
  })

  test('the minor wire refuses to drop digits', () => {
    expect(() => money.serialize(Money.fromMinor(19991n, 'USD', 3))).toThrow(RangeError)
    expect(money.serialize(Money.fromMinor(19990n, 'USD', 3))).toEqual({
      amount: 1999,
      currency: 'USD',
    })
  })

  test('serialize is strict', () => {
    expect(() => money.serialize({ amount: 1, currency: 'USD' } as unknown as Money)).toThrow(
      TypeError,
    )
  })
})

conformance(money, {
  samples: [
    { raw: { amount: 1999, currency: 'USD' } },
    { raw: { amount: '1999', currency: 'usd' }, canonical: { amount: 1999, currency: 'USD' } },
    { raw: { amount: 500, currency: 'JPY' }, options: { wire: 'minor' } },
    { raw: { amount: '19.99', currency: 'USD' }, options: { wire: 'decimal' } },
    { raw: { amount: '-0.125', currency: 'KWD' }, options: { wire: 'decimal' } },
    {
      raw: { amount: 19.9, currency: 'USD' },
      options: { wire: 'decimal' },
      canonical: { amount: '19.90', currency: 'USD' },
    },
    {
      raw: { amount: 1999, currency: { code: 'USD', base: 10, exponent: 2 }, scale: 2 },
      options: { wire: 'snapshot' },
    },
    { raw: { amount: 19990, currency: 'USD', scale: 3 }, options: { wire: 'minor-scaled' } },
    { raw: 1999, options: { wire: 'amount', currency: 'EUR' } },
  ],
  bad: [
    'USD 19.99',
    { amount: 19.99, currency: 'USD' },
    { amount: 1999 },
    { amount: 1999, currency: 'ZZZ' },
    { amount: 'abc', currency: 'USD' },
    { amount: 1e300, currency: 'USD' },
  ],
})

conformance(money, {
  samples: [],
  bad: [
    { amount: '1.2.3', currency: 'USD' },
    { amount: '', currency: 'USD' },
  ],
  badOptions: { wire: 'decimal' },
})

conformance(money, {
  samples: [],
  bad: [
    { amount: 1999, currency: { code: 'USD', base: 2, exponent: 2 }, scale: 2 },
    { amount: 1999, currency: 'USD', scale: 2 },
  ],
  badOptions: { wire: 'snapshot' },
})

conformance(money, {
  samples: [],
  bad: [1999, '19.99'],
  badOptions: { wire: 'amount' },
})

test('a scale larger than 1000 on the wire is bad input, because it makes huge numbers', () => {
  const at = (scale: number) => ({ amount: 1, currency: 'USD', scale })
  const snapshot = (scale: number) => ({
    amount: 1,
    currency: { code: 'USD', base: 10, exponent: 2 },
    scale,
  })
  expect(money.hydrate(at(1000), { wire: 'minor-scaled' })?.scale).toBe(1000)
  for (const scale of [1001, 1e9]) {
    expect(money.hydrate(at(scale), { wire: 'minor-scaled' })).toBeUndefined()
    expect(money.hydrate(snapshot(scale), { wire: 'snapshot' })).toBeUndefined()
  }
})

test('money: the errors of each wire', () => {
  const parse = (raw: unknown, wire?: string) => () =>
    money.parse!(raw as never, { wire: wire as never })
  expect(parse({ amount: null, currency: 'USD' }, 'decimal')).toThrow('not a decimal string')
  expect(parse({ amount: 1.5, currency: 'ZZZ' }, 'decimal')).toThrow('unknown currency')
  expect(parse({ amount: '1.5', currency: 'ZZZ' }, 'decimal')).toThrow('unknown currency')
  expect(parse({ amount: 'x', currency: 5 }, 'decimal')).toThrow('not a decimal: "x"')
  expect(parse({ amount: 1, currency: 'USD' }, 'other')).toThrow('unknown wire: other')
  expect(parse(5, 'other')).toThrow('not a money object')
  expect(parse({ amount: 1, currency: 'USD', scale: -1 }, 'minor-scaled')).toThrow('not a scale')
})

test('money: a currency that is not in the table has a scale, but no minor unit', () => {
  const gold = new Money(5n, 'XAU', 3)
  expect(money.serialize(gold, { wire: 'snapshot' })).toEqual({
    amount: 5,
    currency: { code: 'XAU', base: 10, exponent: 3 },
    scale: 3,
  })
  expect(() => money.serialize(gold)).toThrow('unknown currency: XAU')
  expect(gold.toString()).toBe('0.005 XAU')
})

test('the Money constructor checks the amount, then the currency, then the scale', () => {
  expect(() => new Money(1 as never, 'usd')).toThrow('amount is not a bigint: 1')
  expect(() => new Money(1n, 'usd', -1)).toThrow('not a currency code: usd')
  expect(() => new Money(1n, 5 as never)).toThrow('not a currency code: 5')
  expect(() => new Money(1n, 'ZZZ')).toThrow('unknown currency: ZZZ')
  for (const scale of [-1, 1.5]) {
    expect(() => new Money(1n, 'USD', scale)).toThrow(`not a scale: ${scale}`)
  }
})
