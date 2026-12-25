import is from '@sindresorhus/is'

import { defineCodec } from '../codec.js'
import {
  fail,
  jsonInteger,
  numberToParts,
  parseDecimalParts,
  rescale,
  toBigInt,
} from '../internal.js'
import { Money, currencyExponent } from '../money.js'

/** The wire forms of the `money` codec. */
export type MoneyWire = 'minor' | 'decimal' | 'snapshot' | 'minor-scaled' | 'amount'

/** Options of the `money` codec. */
export interface MoneyOptions {
  /** The wire form. The default is `'minor'`: `{ amount: 1999, currency: 'USD' }`. */
  wire?: MoneyWire
  /** The currency for the `'amount'` wire, which has a bare amount in minor units. */
  currency?: string
}

/** The raw forms of the `money` codec. */
export type MoneyRaw =
  | { amount: number | string; currency: string; scale?: number }
  | {
      amount: number | string
      currency: { code: string; base: number; exponent: number }
      scale: number
    }
  | number
  | string

/**
 * The `money` codec. It reads a number amount on the `'decimal'` wire, but it never writes a
 * float. An integer amount that is not a safe integer is written as a string.
 */
export const money = defineCodec<MoneyRaw, Money, MoneyOptions | undefined>({
  name: 'money',
  isValue: (input): input is Money => input instanceof Money,
  equals: (a, b) => a.equals(b),
  parse(raw, options) {
    const wire = options?.wire ?? 'minor'
    return wire === 'amount'
      ? Money.fromMinor(toBigInt(raw), code(options?.currency))
      : parseObject(raw, wire)
  },
  format(value, options) {
    const wire = options?.wire ?? 'minor'
    const { currency } = value
    switch (wire) {
      case 'decimal':
        return { amount: value.toDecimalString(), currency }
      case 'snapshot':
        return {
          amount: jsonInteger(value.amount),
          currency: {
            code: currency,
            base: 10,
            exponent: currencyExponent(currency) ?? value.scale,
          },
          scale: value.scale,
        }
      case 'minor-scaled':
        return { amount: jsonInteger(value.amount), currency, scale: value.scale }
      case 'amount':
        return jsonInteger(minor(value))
      default:
        return { amount: jsonInteger(minor(value)), currency }
    }
  },
})

function parseObject(raw: MoneyRaw, wire: Exclude<MoneyWire, 'amount'>): Money {
  if (!is.plainObject(raw)) fail('not a money object')
  const { amount, currency, scale } = raw as Record<string, unknown>
  switch (wire) {
    case 'minor':
      return Money.fromMinor(toBigInt(amount), code(currency))
    case 'decimal':
      return is.number(amount) ? parseNumber(amount, currency) : parseText(amount, currency)
    case 'snapshot':
      return parseSnapshot(amount, currency, scale)
    case 'minor-scaled':
      return Money.fromMinor(toBigInt(amount), code(currency), integer(scale))
    default:
      return fail(`unknown wire: ${String(wire)}`)
  }
}

function parseNumber(amount: number, currency: unknown): Money {
  const parts = numberToParts(amount)
  const exponent = currencyExponent(code(currency)) ?? fail('unknown currency')
  const target = Math.max(parts.scale, exponent)
  return new Money(rescale(parts, target), code(currency), target)
}

function parseText(amount: unknown, currency: unknown): Money {
  if (!is.string(amount)) fail('amount is not a decimal string')
  // The amount is checked before the currency.
  parseDecimalParts(amount)
  return Money.fromDecimal(amount, code(currency))
}

function parseSnapshot(amount: unknown, currency: unknown, scale: unknown): Money {
  if (!is.plainObject(currency)) fail('snapshot currency is not an object')
  const { code: snapshotCode, base } = currency as Record<string, unknown>
  if (base !== 10) fail('snapshot base is not 10')
  return Money.fromMinor(toBigInt(amount), code(snapshotCode), integer(scale))
}

// The amount at the ISO 4217 exponent. It throws a RangeError when digits would be lost.
function minor(value: Money): bigint {
  const exponent = currencyExponent(value.currency)
  if (is.undefined(exponent)) throw new RangeError(`unknown currency: ${value.currency}`)
  return rescale({ coefficient: value.amount, scale: value.scale }, exponent)
}

// The largest scale on the wire. A larger one makes `equals` build a huge number.
const MAX_SCALE = 1000

function code(input: unknown): string {
  return is.string(input) ? input.toUpperCase() : fail('currency is not a string')
}

function integer(input: unknown): number {
  return is.safeInteger(input) && input >= 0 && input <= MAX_SCALE
    ? input
    : fail(`not a scale: ${String(input)}`)
}
