import is from '@sindresorhus/is'

import { defineCodec } from '../codec.js'
import { fail, plainNumber } from '../internal.js'

/** A ratio such as 16:9. The value is a frozen plain object. */
export interface Ratio {
  readonly num: number
  readonly den: number
}

/** Options of the `ratio` codec. */
export interface RatioOptions {
  /** The wire form on serialize. The default is `'string'`: `"16:9"`. */
  wire?: 'string' | 'object'
}

const TERM = /^-?\d+(?:\.\d+)?$/

function terms(raw: unknown): unknown[] {
  if (is.plainObject(raw)) return [raw['num'], raw['den']]
  const parts = is.string(raw) ? raw.split(':') : []
  return parts.length === 2 ? parts.map(part => (TERM.test(part) ? Number(part) : Number.NaN)) : []
}

/** The `ratio` codec: `"16:9"` or `{ num, den }`. `equals` compares the value, so 32:18 equals 16:9. */
export const ratio = defineCodec<string | Ratio, Ratio, RatioOptions | undefined>({
  name: 'ratio',
  isValue: (input): input is Ratio =>
    is.plainObject(input) && is.number(input['num']) && is.number(input['den']),
  equals: (a, b) => a.num * b.den === b.num * a.den,
  parse(raw) {
    const [num, den] = terms(raw)
    if (!is.number(num) || !is.number(den) || !Number.isFinite(num) || !(den > 0)) {
      fail('not a ratio')
    }
    return { num, den }
  },
  format: (value, options) =>
    options?.wire === 'object'
      ? { num: value.num, den: value.den }
      : `${plainNumber(value.num)}:${plainNumber(value.den)}`,
})
