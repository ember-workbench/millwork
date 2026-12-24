import { defineCodec } from '@millwork-ts/core'
import * as rruleModule from 'rrule'

type RRuleModule = typeof rruleModule

// rrule ships CommonJS for Node and ESM for bundlers. In Node, an ESM import gets the named
// exports only on `default`. Bundlers give them on the namespace.
// The local const stops a bundler check of `default` on the namespace itself.
const namespace: RRuleModule & { default?: RRuleModule } = rruleModule
const lib: RRuleModule = namespace.default ?? namespace

/** The `RRule` class of the `rrule` package. */
export const RRule = lib.RRule
/** An `RRule` instance. */
export type RRule = rruleModule.RRule
/** The `RRuleSet` class of the `rrule` package. It extends `RRule`. */
export const RRuleSet = lib.RRuleSet
/** An `RRuleSet` instance. */
export type RRuleSet = rruleModule.RRuleSet

// rrule keeps a bad number such as `COUNT=abc` as a string. These parts must be numbers.
const NUMERIC = [
  'count',
  'interval',
  'bysetpos',
  'bymonth',
  'bymonthday',
  'byyearday',
  'byweekno',
  'byeaster',
  'byhour',
  'byminute',
  'bysecond',
] as const

/** Options of the `rrule` codec. */
export interface RRuleOptions {
  /**
   * Allow `FREQ=SECONDLY`. The default is `false`, because a secondly rule can take a very
   * long time to iterate.
   */
  allowSecondly?: boolean
}

// The most days that each month can have (February in a leap year).
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

const list = (part: unknown): number[] =>
  [part].flat().filter((item): item is number => Number.isFinite(item))

// A BYMONTHDAY that no month of BYMONTH has makes a rule with no dates. rrule then iterates to
// the year 9999 before it stops, which takes many seconds.
function possibleDays(rule: RRule): boolean {
  const days = list(rule.origOptions.bymonthday)
  if (days.length === 0) return true
  const months = list(rule.origOptions.bymonth)
  const longest = Math.max(...(months.length > 0 ? months : [1]).map(m => MONTH_DAYS[m - 1] ?? 0))
  return days.some(day => day !== 0 && Math.abs(day) <= longest)
}

function checkNumbers(rule: RRule): void {
  for (const key of NUMERIC) {
    const parts = [rule.origOptions[key]].flat()
    if (!parts.every(part => part === undefined || part === null || Number.isFinite(part))) {
      throw new TypeError(`rrule: ${key.toUpperCase()} is not a number`)
    }
  }
}

function checkRule(rule: RRule, options: RRuleOptions | undefined): void {
  checkNumbers(rule)
  // A negative step goes back in time, and rrule then iterates with no end.
  if ((rule.origOptions.interval ?? 1) < 1) throw new TypeError('rrule: INTERVAL is below 1')
  if (rule.origOptions.freq === lib.RRule.SECONDLY && !options?.allowSecondly) {
    throw new TypeError('rrule: FREQ=SECONDLY needs the allowSecondly option')
  }
  if (!possibleDays(rule)) throw new TypeError('rrule: no month of BYMONTH has this BYMONTHDAY')
}

function check(value: RRule, options: RRuleOptions | undefined): RRule {
  // rrule iterates an EXRULE too, so it obeys the same rules.
  const rules = value instanceof RRuleSet ? [...value.rrules(), ...value.exrules()] : [value]
  for (const rule of rules) checkRule(rule, options)
  return value
}

/**
 * The `rrule` codec: an RFC 5545 string, with or without a `DTSTART` line, to an `RRule`, or
 * to an `RRuleSet` when the string has `EXDATE`, `RDATE` or more than one rule. Serialize uses
 * `toString()`, so a bare `FREQ=…` is written as `RRULE:FREQ=…`. `equals` compares the string
 * form. The value is not frozen, because rrule writes caches into the instance. Do not change it.
 * `FREQ=SECONDLY` is bad input unless `allowSecondly` is true. An `INTERVAL` below 1, and a
 * `BYMONTHDAY` that no month of `BYMONTH` has, are bad input. An `EXRULE` obeys the same rules.
 */
export const rrule = defineCodec<string, RRule, RRuleOptions | undefined>({
  name: 'rrule',
  isValue: (input): input is RRule => input instanceof RRule,
  equals: (a, b) => a === b || a.toString() === b.toString(),
  parse: (raw, options) => check(lib.rrulestr(raw), options),
  format: value => value.toString(),
})

/** The codecs of this package, keyed by name. */
export const codecs = Object.freeze({ rrule })
