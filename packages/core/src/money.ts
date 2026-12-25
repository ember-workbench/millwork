import is from '@sindresorhus/is'

import { compareParts, formatDecimalParts, parseDecimalParts, toBigInt } from './internal.js'

// ISO 4217 active codes with a minor unit. Most have exponent 2. Metals, funds and codes with
// no minor unit (XAU, XDR, XXX, ...) are not in the table.
const EXPONENT_2 =
  'AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BMD BND BOB BOV BRL BSD BTN BWP BYN ' +
  'BZD CAD CDF CHE CHF CHW CNY COP COU CRC CUP CVE CZK DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP ' +
  'GEL GHS GIP GMD GTQ GYD HKD HNL HTG HUF IDR ILS INR IRR JMD KES KGS KHR KPW KYD KZT LAK LBP ' +
  'LKR LRD LSL MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MXV MYR MZN NAD NGN NIO NOK NPR ' +
  'NZD PAB PEN PGK PHP PKR PLN QAR RON RSD RUB SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN ' +
  'SVC SYP SZL THB TJS TMT TOP TRY TTD TWD TZS UAH USD USN UYU UZS VED VES WST XCD XCG YER ZAR ' +
  'ZMW ZWG'
const EXPONENT_0 = 'BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF'
const EXPONENT_3 = 'BHD IQD JOD KWD LYD OMR TND'
const EXPONENT_4 = 'CLF UYW'

const EXPONENTS: ReadonlyMap<string, number> = new Map(
  (
    [
      [EXPONENT_0, 0],
      [EXPONENT_2, 2],
      [EXPONENT_3, 3],
      [EXPONENT_4, 4],
    ] as const
  ).flatMap(([codes, exponent]) => codes.split(' ').map(code => [code, exponent] as const)),
)

/** Gives the ISO 4217 minor unit exponent of a currency code, or `undefined` for an unknown code. */
export function currencyExponent(code: string): number | undefined {
  return EXPONENTS.get(code)
}

// The scale to use: the given one, else the exponent of the currency.
function scaleOf(currency: string, scale: number | undefined): number {
  const resolved = scale ?? currencyExponent(currency)
  if (is.undefined(resolved)) throw new RangeError(`unknown currency: ${currency}`)
  if (!Number.isInteger(resolved) || resolved < 0) throw new RangeError(`not a scale: ${resolved}`)
  return resolved
}

const CODE = /^[A-Z]{3}$/

/**
 * An amount of money. `amount` is an integer in units of `10 ** -scale` of `currency`.
 * A `Money` is immutable. It does no arithmetic: use dinero or a decimal library for math.
 */
export class Money {
  /** All the currency codes in the built-in ISO 4217 table. */
  static readonly currencies: readonly string[] = Object.freeze([...EXPONENTS.keys()].sort())

  readonly amount: bigint
  readonly currency: string
  readonly scale: number

  /** Use `fromMinor` or `fromDecimal`. Without `scale`, the currency must be in the table. */
  constructor(amount: bigint, currency: string, scale?: number) {
    if (!is.bigint(amount)) throw new TypeError(`amount is not a bigint: ${String(amount)}`)
    if (!is.string(currency) || !CODE.test(currency)) {
      throw new RangeError(`not a currency code: ${String(currency)}`)
    }
    const resolved = scaleOf(currency, scale)
    this.amount = amount
    this.currency = currency
    this.scale = resolved
    Object.freeze(this)
  }

  /** Makes a `Money` from minor units. The scale defaults to the ISO 4217 exponent. */
  static fromMinor(amount: bigint | number | string, currency: string, scale?: number): Money {
    return new Money(toBigInt(is.bigint(amount) ? String(amount) : amount), currency, scale)
  }

  /**
   * Makes a `Money` from a decimal string, such as `"19.99"`. The scale is the larger of the
   * digits after the point and the ISO 4217 exponent.
   */
  static fromDecimal(text: string, currency: string): Money {
    const exponent = currencyExponent(currency)
    if (is.undefined(exponent)) throw new RangeError(`unknown currency: ${currency}`)
    const { coefficient, scale } = parseDecimalParts(text)
    const target = Math.max(scale, exponent)
    return new Money(coefficient * 10n ** BigInt(target - scale), currency, target)
  }

  /** Writes the amount as a decimal string with `scale` digits after the point. */
  toDecimalString(): string {
    return formatDecimalParts({ coefficient: this.amount, scale: this.scale })
  }

  /** True when the currency is the same and the amounts are equal at a common scale. */
  equals(other: Money): boolean {
    return (
      this.currency === other.currency &&
      compareParts(
        { coefficient: this.amount, scale: this.scale },
        { coefficient: other.amount, scale: other.scale },
      ) === 0
    )
  }

  /** Writes the amount and the currency, for example `12.50 USD`. */
  toString(): string {
    return `${this.toDecimalString()} ${this.currency}`
  }
}
