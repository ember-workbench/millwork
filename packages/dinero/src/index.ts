import { Decimal, defineCodec, type MoneyWire } from '@millwork-ts/core'
import * as currencyTable from 'dinero.js/currencies'
import {
  dinero as numberDinero,
  equal,
  toSnapshot,
  type Dinero,
  type DineroCurrency,
} from 'dinero.js'
import { dinero as bigintDinero } from 'dinero.js/bigint'

/** A dinero.js v2 object. The amount is a `number`, or a `bigint` for a large amount. */
export type AnyDinero = Dinero<number> | Dinero<bigint>

/** A currency in the form of the dinero.js currency objects. */
export type Currency = DineroCurrency<number>

/** Options of the `dinero` codec. */
export interface DineroOptions {
  /** The wire form. The default is `'minor'`: `{ amount: 1999, currency: 'USD' }`. */
  wire?: MoneyWire
  /** The currency code for the `'amount'` wire, which has a bare amount in minor units. */
  currency?: string
  /** More currencies, keyed by code. They replace the dinero.js currency of the same code. */
  currencies?: Readonly<Record<string, Currency>>
  /** Make every amount a `bigint`. Without it, only an amount that is not a safe integer is a `bigint`. */
  bigint?: boolean
}

/** The raw forms of the `dinero` codec. */
export type DineroRaw =
  | { amount: number | string; currency: string; scale?: number }
  | { amount: number | string; currency: Currency; scale: number }
  | number
  | string

const DEFAULT_CURRENCIES: Readonly<Record<string, unknown>> = currencyTable

/**
 * The `dinero` codec: money as a dinero.js v2 object. It has the same five wire forms as the
 * `money` codec of core. It reads a number amount on the `'decimal'` wire, but it never
 * writes a float. An integer that is not a safe integer is written as a string.
 */
export const dinero = defineCodec<DineroRaw, AnyDinero, DineroOptions | undefined>({
  name: 'dinero',
  isValue: (input): input is AnyDinero =>
    isObject(input) &&
    input.calculator instanceof Object &&
    input.formatter instanceof Object &&
    input.toJSON instanceof Function,
  equals(a, b) {
    const left = snapshot(a)
    const right = snapshot(b)
    if (left.currency.code !== right.currency.code) return false
    if (a.calculator !== b.calculator) return sameAmount(left, right)
    // dinero `equal` knows each base, but it throws when an amount at the common scale is too
    // large for a number. So a base 10 currency does not use it.
    if (left.currency.base !== 10 || right.currency.base !== 10) {
      return equal(a as Dinero<number>, b as Dinero<number>)
    }
    return left.currency.exponent === right.currency.exponent && sameAmount(left, right)
  },
  parse(raw, options) {
    const wire = options?.wire ?? 'minor'
    return wire === 'amount' ? parseBare(raw, options) : parseObject(raw, wire, options)
  },
  format(value, options) {
    const wire = options?.wire ?? 'minor'
    const { amount, currency, scale } = snapshot(value)
    const code = currency.code
    switch (wire) {
      case 'decimal':
        return {
          amount: Decimal.from(String(amount)).movePoint(-scale).toFixed(scale),
          currency: code,
        }
      case 'snapshot':
        return { amount: jsonInteger(amount), currency, scale }
      case 'minor-scaled':
        return { amount: jsonInteger(amount), currency: code, scale }
      case 'amount':
        return jsonInteger(rescale(amount, scale, currency.exponent))
      default:
        return { amount: jsonInteger(rescale(amount, scale, currency.exponent)), currency: code }
    }
  },
})

/** Each codec in this package, keyed by its name. */
export const codecs = Object.freeze({ dinero })

function parseBare(raw: DineroRaw, options?: DineroOptions): AnyDinero {
  const currency = lookup(options?.currency, options)
  return make(integer(raw), currency, currency.exponent, options)
}

function parseObject(
  raw: DineroRaw,
  wire: Exclude<MoneyWire, 'amount'>,
  options?: DineroOptions,
): AnyDinero {
  const { amount, currency, scale } = moneyObject(raw)
  switch (wire) {
    case 'minor': {
      const found = lookup(currency, options)
      return make(integer(amount), found, found.exponent, options)
    }
    case 'decimal':
      return parseDecimal(amount, lookup(currency, options), options)
    case 'snapshot':
      return make(integer(amount), snapshotCurrency(currency), count(scale), options)
    case 'minor-scaled':
      return make(integer(amount), lookup(currency, options), count(scale), options)
    default:
      return fail(`unknown wire: ${String(wire)}`)
  }
}

function moneyObject(raw: DineroRaw): Record<string, unknown> {
  return !isObject(raw) || Array.isArray(raw) ? fail('not a money object') : raw
}

function parseDecimal(amount: unknown, currency: Currency, options?: DineroOptions): AnyDinero {
  const parsed = decimal(amount)
  const target = Math.max(parsed.scale, currency.exponent)
  return make(rescale(parsed.coefficient, parsed.scale, target), currency, target, options)
}

interface Snapshot {
  amount: bigint
  currency: Currency
  scale: number
}

// A snapshot with a bigint amount and number currency fields, for both amount types.
function snapshot(value: AnyDinero): Snapshot {
  const { amount, currency, scale } = toSnapshot(value as Dinero<number>) as {
    amount: number | bigint
    currency: DineroCurrency<number | bigint>
    scale: number | bigint
  }
  return {
    amount: BigInt(amount),
    currency: {
      code: currency.code,
      base: Number(currency.base),
      exponent: Number(currency.exponent),
    },
    scale: Number(scale),
  }
}

// Compares two base 10 amounts at the larger scale, with no loss.
function sameAmount(left: Snapshot, right: Snapshot): boolean {
  const scale = Math.max(left.scale, right.scale)
  return rescale(left.amount, left.scale, scale) === rescale(right.amount, right.scale, scale)
}

// A shallow freeze. Core's deep freeze skips a frozen object, so it does not freeze the
// calculator and formatter that all dinero.js objects share.
function make(amount: bigint, currency: Currency, scale: number, options?: DineroOptions) {
  const small = Number(amount)
  if (!options?.bigint && Number.isSafeInteger(small)) {
    return Object.freeze(numberDinero({ amount: small, currency, scale }))
  }
  return Object.freeze(
    bigintDinero({
      amount,
      currency: {
        code: currency.code,
        base: BigInt(currency.base as number),
        exponent: BigInt(currency.exponent),
      },
      scale: BigInt(scale),
    }),
  )
}

function lookup(code: unknown, options?: DineroOptions): Currency {
  if (!isString(code)) fail('currency is not a string')
  const key = code.toUpperCase()
  const own = options?.currencies
  const found = own?.[key] ?? own?.[code] ?? DEFAULT_CURRENCIES[key]
  return isCurrency(found) ? found : fail(`unknown currency: ${code}`)
}

function snapshotCurrency(input: unknown): Currency {
  if (!isCurrency(input) || input.base !== 10) fail('snapshot currency is not a base 10 currency')
  return { code: input.code, base: input.base, exponent: input.exponent }
}

function isCurrency(input: unknown): input is Currency {
  return (
    isObject(input) &&
    isString(input.code) &&
    Number.isSafeInteger(input.base) &&
    Number.isSafeInteger(input.exponent) &&
    (input.exponent as number) >= 0
  )
}

// The largest scale on the wire. A larger one makes `equals` and `serialize` build huge numbers.
const MAX_SCALE = 1000

const INTEGER = /^-?\d+$/
const DECIMAL = /^-?\d+(\.\d+)?$/

function integer(input: unknown): bigint {
  if (Number.isSafeInteger(input)) return BigInt(input as number)
  if (isString(input) && INTEGER.test(input)) return BigInt(input)
  return fail(`amount is not an integer: ${String(input)}`)
}

function decimal(input: unknown): { coefficient: bigint; scale: number } {
  // Core's money codec reads no exponent notation on this wire, so this codec reads none.
  if (isString(input) ? !DECIMAL.test(input) : !Number.isFinite(input)) {
    fail(`amount is not a decimal: ${String(input)}`)
  }
  return Decimal.from(input as string | number)
}

function count(input: unknown): number {
  return Number.isSafeInteger(input) && (input as number) >= 0 && (input as number) <= MAX_SCALE
    ? (input as number)
    : fail(`not a scale: ${String(input)}`)
}

// The amount at another scale. It throws a RangeError when digits would be lost.
function rescale(amount: bigint, from: number, to: number): bigint {
  if (to >= from) return amount * 10n ** BigInt(to - from)
  const factor = 10n ** BigInt(from - to)
  if (amount % factor !== 0n) throw new RangeError(`digits would be lost at scale ${to}`)
  return amount / factor
}

function jsonInteger(value: bigint): number | string {
  const small = Number(value)
  return Number.isSafeInteger(small) ? small : String(value)
}

function isObject(input: unknown): input is Record<string, unknown> {
  return input instanceof Object
}

function isString(input: unknown): input is string {
  return Object.prototype.toString.call(input) === '[object String]'
}

function fail(message: string): never {
  throw new TypeError(message)
}
