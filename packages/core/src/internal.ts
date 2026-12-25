import is from '@sindresorhus/is'

import { defineCodec } from './codec.js'

// Shared helpers for the codecs in core. Not part of the public API.

/** An exact decimal: `coefficient / 10 ** scale`. */
export interface DecimalParts {
  coefficient: bigint
  scale: number
}

/** The largest exponent that a decimal string can have. A larger one makes huge numbers. */
const MAX_EXPONENT = 1000

const PLAIN = /^([+-]?)(\d+)(?:\.(\d+))?$/
const WITH_EXPONENT = /^([+-]?)(\d+)?(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/

/** Reads a decimal string. Exponent notation (`1.5e3`) is allowed only when `exponent` is true. */
export function parseDecimalParts(text: string, exponent = false): DecimalParts {
  const match = (exponent ? WITH_EXPONENT : PLAIN).exec(text.trim())
  const [, sign = '', whole = '', fraction = '', power = '0'] = match ?? []
  // Both are empty when nothing matches, too.
  if (whole === '' && fraction === '') throw new TypeError(`not a decimal: ${JSON.stringify(text)}`)
  const scale = fraction.length - shiftOf(power, text)
  const coefficient = BigInt(`${sign === '-' ? '-' : ''}${whole || '0'}${fraction}`)
  return scale < 0
    ? { coefficient: coefficient * 10n ** BigInt(-scale), scale: 0 }
    : { coefficient, scale }
}

function shiftOf(power: string, text: string): number {
  const shift = Number.parseInt(power, 10)
  if (Math.abs(shift) > MAX_EXPONENT) {
    throw new TypeError(`decimal exponent is larger than ${MAX_EXPONENT}: ${JSON.stringify(text)}`)
  }
  return shift
}

/** Reads a finite number as an exact decimal, through its shortest string form. */
export function numberToParts(value: number): DecimalParts {
  if (!Number.isFinite(value)) throw new TypeError(`not a finite number: ${value}`)
  return parseDecimalParts(String(value), true)
}

/** Writes a finite number with no exponent: `1e-7` is `0.0000001`. */
export function plainNumber(value: number): string {
  return formatDecimalParts(numberToParts(value))
}

/** Writes `coefficient / 10 ** scale` as a plain decimal string. */
export function formatDecimalParts({ coefficient, scale }: DecimalParts): string {
  const negative = coefficient < 0n
  const digits = (negative ? -coefficient : coefficient).toString().padStart(scale + 1, '0')
  const whole = digits.slice(0, digits.length - scale)
  const fraction = scale > 0 ? `.${digits.slice(-scale)}` : ''
  return `${negative ? '-' : ''}${whole}${fraction}`
}

/** Changes the scale. A smaller scale that drops non-zero digits throws a `RangeError`. */
export function rescale(parts: DecimalParts, scale: number): bigint {
  if (scale >= parts.scale) return parts.coefficient * 10n ** BigInt(scale - parts.scale)
  const divisor = 10n ** BigInt(parts.scale - scale)
  if (parts.coefficient % divisor !== 0n) {
    throw new RangeError(`cannot write ${formatDecimalParts(parts)} with scale ${scale}`)
  }
  return parts.coefficient / divisor
}

/** Compares two decimals by value: `1.50` equals `1.5`. */
export function compareParts(a: DecimalParts, b: DecimalParts): number {
  const scale = Math.max(a.scale, b.scale)
  const x = rescale(a, scale)
  const y = rescale(b, scale)
  return x < y ? -1 : x > y ? 1 : 0
}

/** Reads an integer from a safe-integer number or a string of digits. */
export function toBigInt(raw: unknown): bigint {
  if (is.safeInteger(raw)) return BigInt(raw)
  if (is.string(raw) && /^[+-]?\d+$/.test(raw)) return BigInt(raw)
  throw new TypeError(`not an integer: ${JSON.stringify(raw)}`)
}

/** Writes a bigint as a number when it is a safe integer, else as a string. Raw must be JSON. */
export function jsonInteger(value: bigint): number | string {
  const n = Number(value)
  return Number.isSafeInteger(n) ? n : value.toString()
}

/** A `Set` that throws on change. `Object.freeze` alone does not stop `add`. */
export class FrozenSet<T> extends Set<T> {
  constructor(items: Iterable<T> = []) {
    super()
    for (const item of items) super.add(item)
    Object.freeze(this)
  }
  override add(): this {
    throw new TypeError('[millwork] this Set is immutable; set a new value')
  }
  override delete(): boolean {
    throw new TypeError('[millwork] this Set is immutable; set a new value')
  }
  override clear(): void {
    throw new TypeError('[millwork] this Set is immutable; set a new value')
  }
}

/** A `Map` that throws on change. `Object.freeze` alone does not stop `set`. */
export class FrozenMap<K, V> extends Map<K, V> {
  constructor(entries: Iterable<readonly [K, V]> = []) {
    super()
    for (const [key, value] of entries) super.set(key, value)
    Object.freeze(this)
  }
  override set(): this {
    throw new TypeError('[millwork] this Map is immutable; set a new value')
  }
  override delete(): boolean {
    throw new TypeError('[millwork] this Map is immutable; set a new value')
  }
  override clear(): void {
    throw new TypeError('[millwork] this Map is immutable; set a new value')
  }
}

/** Throws a `TypeError` with a millwork prefix. */
export function fail(message: string): never {
  throw new TypeError(message)
}

/**
 * Makes a codec for a string value that has one normal form. `normalize` throws on a bad
 * string. `equals` compares the normal forms.
 */
export function defineStringCodec(name: string, normalize: (raw: string) => string) {
  const valid = (input: unknown): input is string => {
    if (!is.string(input)) return false
    try {
      normalize(input)
      return true
    } catch {
      return false
    }
  }
  return defineCodec<string, string>({
    name,
    isValue: valid,
    equals: (a, b) => a === b || normalize(a) === normalize(b),
    key: normalize,
    parse: raw => (is.string(raw) ? normalize(raw) : fail(`${name}: not a string`)),
    format: value => normalize(value),
  })
}
