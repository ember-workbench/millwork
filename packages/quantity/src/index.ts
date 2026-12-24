import { defineCodec } from '@millwork-ts/core'

import { Qty } from './qty.js'

export { Qty } from './qty.js'
export type { QtyFactory } from './qty.js'

/** The object wire form of a quantity. */
export interface QuantityObject {
  value: number
  unit: string
}

/** The raw forms of the `quantity` codec: `{ value, unit }` or `"12.5 kg"`. */
export type QuantityRaw = QuantityObject | string

/** Options of the `quantity` codec. */
export interface QuantityOptions {
  /** The wire form on serialize. The default is `'object'`. Hydrate reads both forms. */
  wire?: 'object' | 'string'
}

// A string must start with a number: js-quantities reads "kg" as 1 kg and "" as 1.
const LEADING_NUMBER = /^\s*[-+]?(?:\d|\.\d)/

// A long string makes the js-quantities parse slow, and no real quantity is this long.
const MAX_LENGTH = 256

function checkLength(text: unknown): void {
  if (String(text) === text && text.length > MAX_LENGTH) {
    throw new TypeError(`quantity: longer than ${MAX_LENGTH} chars`)
  }
}

function parseText(raw: string): Qty {
  checkLength(raw)
  if (!LEADING_NUMBER.test(raw)) throw new TypeError(`quantity: no number in ${raw}`)
  return Qty(raw)
}

function parseObject({ value, unit }: Partial<QuantityObject>): Qty {
  checkLength(unit)
  if (!Number.isFinite(value) || String(unit) !== unit) {
    throw new TypeError('quantity: need { value: number, unit: string }')
  }
  // js-quantities reads the unit "3 kg" and drops the 3. The unit "1/s" has the number 1.
  if (LEADING_NUMBER.test(unit) && Qty(unit).scalar !== 1) {
    throw new TypeError(`quantity: a number in the unit ${unit}`)
  }
  return Qty(value as number, unit)
}

const parse = (raw: QuantityRaw): Qty =>
  String(raw) === raw ? parseText(raw) : parseObject(raw as QuantityObject)

// `units()` and `isBase()` fill a cache on the first call. Fill them before the freeze.
function freeze(value: Qty): Qty {
  value.units()
  value.isBase()
  return Object.freeze(value)
}

/**
 * The `quantity` codec: `{ value, unit }` or `"12.5 kg"` to a frozen js-quantities `Qty`.
 * Serialize keeps the unit of the value. It does not convert.
 */
export const quantity = defineCodec<QuantityRaw, Qty, QuantityOptions | undefined>({
  name: 'quantity',
  isValue: (input): input is Qty => input instanceof Qty,
  // Incompatible units (kg and m) are not equal. `Qty.eq` throws on them.
  equals: (a, b) => a === b || (a.isCompatible(b) && a.eq(b)),
  parse: raw => freeze(parse(raw)),
  format: (value, options) =>
    options?.wire === 'string' ? value.toString() : { value: value.scalar, unit: value.units() },
})

/** The codecs of this package, keyed by name. */
export const codecs = Object.freeze({ quantity })
