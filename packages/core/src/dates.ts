import is from '@sindresorhus/is'

import type { Codec } from './codec.js'

// Dates in core are a contract only (decision 11): no date library is the default. These pure
// parsers read the wire forms into frozen plain records, and each adapter package (temporal,
// luxon, date-fns, dayjs) makes its own rich type from them. Each parser throws a RangeError
// on bad input. Never parse a date-only string with `new Date(...)`: it gives UTC midnight.

/** A calendar date. */
export interface DateRecord {
  readonly year: number
  readonly month: number
  readonly day: number
}

/** A year and a month. */
export interface YearMonthRecord {
  readonly year: number
  readonly month: number
}

/** A wall-clock time. `nanosecond` holds the fraction of the second. */
export interface TimeRecord {
  readonly hour: number
  readonly minute: number
  readonly second: number
  readonly nanosecond: number
}

/** A date and a wall-clock time with no offset or zone. */
export type LocalDateTimeRecord = DateRecord & TimeRecord

/** An RFC 3339 date-time. `offset` is `'Z'` or `'+hh:mm'`. */
export interface OffsetDateTimeRecord extends LocalDateTimeRecord {
  readonly offset: string
  readonly offsetMinutes: number
  /** The instant in milliseconds since the Unix epoch. Sub-millisecond digits are dropped. */
  readonly epochMilliseconds: number
}

/** An RFC 9557 date-time: an RFC 3339 date-time plus a time zone and other annotations. */
export interface ZonedDateTimeRecord extends OffsetDateTimeRecord {
  readonly timeZone: string
  readonly annotations: Readonly<Record<string, string>>
}

/** The unit of an epoch number. */
export type EpochUnit = 's' | 'ms' | 'us' | 'ns'

/** An instant from an epoch number. */
export interface EpochRecord {
  readonly epochNanoseconds: bigint
  readonly epochMilliseconds: number
}

/**
 * An ISO 8601 duration. Each unit is kept apart: months and years are not turned into days or
 * milliseconds. For a negative duration, every field is negative or zero.
 */
export interface DurationRecord {
  readonly sign: 1 | -1
  readonly years: number
  readonly months: number
  readonly weeks: number
  readonly days: number
  readonly hours: number
  readonly minutes: number
  readonly seconds: number
  readonly milliseconds: number
  readonly microseconds: number
  readonly nanoseconds: number
}

/** The parts of an ISO 8601 interval. An absent part is open (`..` or empty). */
export interface IntervalParts {
  readonly start?: string
  readonly end?: string
  readonly duration?: string
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const YEAR_MONTH = /^(\d{4})-(\d{2})$/
const TIME = /^(\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?$/
const OFFSET = /^(?:([Zz])|([+-])(\d{2}):(\d{2}))$/
const DATE_TIME = /^(\d{4}-\d{2}-\d{2})[Tt ](\d{2}:\d{2}(?::\d{2}(?:[.,]\d{1,9})?)?)(.*)$/
const DURATION =
  /^([+-])?P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)(?:[.,](\d{1,9}))?S)?)?$/

function bad(kind: string, text: unknown): never {
  throw new RangeError(`not an ISO ${kind}: ${JSON.stringify(text)}`)
}

function daysInMonth(year: number, month: number): number {
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0
}

/** Reads `"2026-12-01"`. */
export function parseIsoDate(text: string): DateRecord {
  const [, y, m, d] = (is.string(text) && DATE.exec(text)) || bad('date', text)
  const year = Number(y)
  const month = Number(m)
  const day = Number(d)
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) bad('date', text)
  return Object.freeze({ year, month, day })
}

/** Reads `"2026-12"`. */
export function parseYearMonth(text: string): YearMonthRecord {
  const [, y, m] = (is.string(text) && YEAR_MONTH.exec(text)) || bad('year-month', text)
  const month = Number(m)
  if (month < 1 || month > 12) bad('year-month', text)
  return Object.freeze({ year: Number(y), month })
}

/** Reads `"14:30"`, `"14:30:05"` or `"14:30:05.123456789"`. */
export function parseIsoTime(text: string): TimeRecord {
  const [, h, m, s = '0', fraction = ''] = (is.string(text) && TIME.exec(text)) || bad('time', text)
  const hour = Number(h)
  const minute = Number(m)
  const second = Number(s)
  if (hour > 23 || minute > 59 || second > 59) bad('time', text)
  return Object.freeze({ hour, minute, second, nanosecond: Number(fraction.padEnd(9, '0')) })
}

/** Reads `"2026-12-01T14:30:00"`, with no offset and no zone. */
export function parseLocalDateTime(text: string): LocalDateTimeRecord {
  const [, date = '', time = '', rest] =
    (is.string(text) && DATE_TIME.exec(text)) || bad('local date-time', text)
  if (rest !== '') bad('local date-time', text)
  return Object.freeze({ ...parseIsoDate(date), ...parseIsoTime(time) })
}

/** Reads an RFC 3339 date-time with an offset or `Z`, such as `"2026-12-01T14:30:00-05:00"`. */
export function parseRfc3339(text: string): OffsetDateTimeRecord {
  const [, date = '', time = '', rest = ''] =
    (is.string(text) && DATE_TIME.exec(text)) || bad('date-time', text)
  return offsetDateTime(date, time, rest, text)
}

function offsetDateTime(date: string, time: string, offsetText: string, text: string) {
  const [, zulu, sign, oh, om] = OFFSET.exec(offsetText) ?? bad('date-time offset', text)
  const offsetMinutes = zulu ? 0 : (sign === '-' ? -1 : 1) * (Number(oh) * 60 + Number(om))
  if (Number(oh ?? 0) > 23 || Number(om ?? 0) > 59) bad('date-time offset', text)
  const local = { ...parseIsoDate(date), ...parseIsoTime(time) }
  const at = new Date(0)
  at.setUTCFullYear(local.year, local.month - 1, local.day)
  at.setUTCHours(local.hour, local.minute, local.second, Math.floor(local.nanosecond / 1e6))
  return Object.freeze({
    ...local,
    offset: zulu ? 'Z' : `${sign}${oh}:${om}`,
    offsetMinutes: offsetMinutes || 0,
    epochMilliseconds: at.getTime() - offsetMinutes * 60_000,
  })
}

/**
 * Reads an RFC 9557 date-time: RFC 3339 plus a time zone in brackets, such as
 * `"2026-12-01T14:30:00-05:00[America/Toronto]"`. Other annotations (`[u-ca=iso8601]`) are
 * given in `annotations`. The critical flag (`!`) is read and dropped.
 */
export function parseRfc9557(text: string): ZonedDateTimeRecord {
  const [, date = '', time = '', rest = ''] =
    (is.string(text) && DATE_TIME.exec(text)) || bad('zoned date-time', text)
  const bracket = rest.indexOf('[')
  if (bracket < 0) bad('zoned date-time', text)
  const base = offsetDateTime(date, time, rest.slice(0, bracket), text)
  let timeZone: string | undefined
  // A Map, because `object[key] = value` drops the key `__proto__`.
  const annotations = new Map<string, string>()
  for (const [whole, body = ''] of rest.slice(bracket).matchAll(/\[!?([^\][]+)\]/g)) {
    if (!whole) continue
    const eq = body.indexOf('=')
    if (eq < 0 && is.undefined(timeZone)) timeZone = body
    else if (eq > 0) annotations.set(body.slice(0, eq), body.slice(eq + 1))
    else bad('zoned date-time', text)
  }
  if (rest.slice(bracket).replace(/\[!?[^\][]+\]/g, '') !== '' || is.undefined(timeZone)) {
    bad('zoned date-time', text)
  }
  return Object.freeze({
    ...base,
    timeZone,
    annotations: Object.freeze(Object.fromEntries(annotations)),
  })
}

const NANOS: Readonly<Record<EpochUnit, bigint>> = {
  s: 1_000_000_000n,
  ms: 1_000_000n,
  us: 1000n,
  ns: 1n,
}

/** Reads an epoch number in seconds, milliseconds, microseconds or nanoseconds. It must be an integer. */
export function parseEpoch(value: number | string | bigint, unit: EpochUnit): EpochRecord {
  let whole: bigint
  if (is.bigint(value)) whole = value
  else if (is.safeInteger(value)) whole = BigInt(value)
  else if (is.string(value) && /^-?\d+$/.test(value)) whole = BigInt(value)
  else bad('epoch', value)
  const epochNanoseconds = whole * (NANOS[unit] ?? bad('epoch unit', unit))
  let millis = epochNanoseconds / 1_000_000n
  if (epochNanoseconds < 0n && epochNanoseconds % 1_000_000n !== 0n) millis -= 1n
  return Object.freeze({ epochNanoseconds, epochMilliseconds: Number(millis) })
}

/** Reads an ISO 8601 duration such as `"P1Y2M3DT4H5M6.5S"`. Only seconds can have a fraction. */
export function parseIsoDuration(text: string): DurationRecord {
  const match = (is.string(text) && DURATION.exec(text)) || bad('duration', text)
  const [, sign, y, mo, w, d, h, mi, s, fraction = ''] = match
  if (text.endsWith('P') || text.endsWith('T')) bad('duration', text)
  const factor = sign === '-' ? -1 : 1
  const n = (part = '0') => {
    const value = Number(part)
    // A larger number loses digits, or is `Infinity`.
    return Number.isSafeInteger(value) ? factor * value || 0 : bad('duration', text)
  }
  const nanos = fraction.padEnd(9, '0')
  return Object.freeze({
    sign: factor,
    years: n(y),
    months: n(mo),
    weeks: n(w),
    days: n(d),
    hours: n(h),
    minutes: n(mi),
    seconds: n(s),
    milliseconds: n(nanos.slice(0, 3)),
    microseconds: n(nanos.slice(3, 6)),
    nanoseconds: n(nanos.slice(6, 9)),
  })
}

/**
 * Splits an ISO 8601 interval: `"a/b"`, `"a/PT1H"`, `"P1D/b"`, with `..` or empty for an open
 * end. It does not parse the parts; the caller picks the parser for each one.
 */
export function splitIsoInterval(text: string): IntervalParts {
  const parts = is.string(text) ? text.split('/') : []
  if (parts.length !== 2) bad('interval', text)
  const result: { start?: string; end?: string; duration?: string } = {}
  const [first = '', second = ''] = parts
  const isDuration = (part: string) => /^[+-]?P/.test(part)
  if (isDuration(first) && isDuration(second)) bad('interval', text)
  if (first !== '' && first !== '..') result[isDuration(first) ? 'duration' : 'start'] = first
  if (second !== '' && second !== '..') result[isDuration(second) ? 'duration' : 'end'] = second
  if (Object.keys(result).length === 0) bad('interval', text)
  return Object.freeze(result)
}

/**
 * The rich date types of one adapter package. An adapter sets `never` for a kind that its
 * library does not have.
 */
export interface DateTypes {
  date: unknown
  time: unknown
  localDateTime: unknown
  instant: unknown
  zonedDateTime: unknown
  yearMonth: unknown
  duration: unknown
  interval: unknown
}

/** Options of a `zonedDateTime` codec. */
export interface ZonedOptions {
  /** The form that `serialize` writes. The default is `'rfc9557'`. Both forms are read. */
  wire?: 'rfc9557' | 'object'
}

/** Options of an `interval` codec. */
export interface IntervalOptions {
  /** The form that `serialize` writes. The default is `'iso'` (`"a/b"`). Both forms are read. */
  wire?: 'iso' | 'object'
}

/**
 * The contract that each date adapter package implements: one codec factory for each wire
 * kind. `date`, `datetime` and `epoch` are required. The other kinds are optional, because
 * not every library has them. Build each codec with `defineCodec` and the parsers in this
 * module.
 */
export interface DateCodecFamily<T extends DateTypes> {
  /** The adapter name, such as `'temporal'`. */
  readonly name: string
  /** `"2026-12-01"`. */
  date(): Codec<string, T['date']>
  /** RFC 3339 with an offset or `Z`. `keepOffset` writes the offset of the value, not `Z`. */
  datetime(): Codec<string, T['instant'], { keepOffset?: boolean } | undefined>
  /** An epoch number. The default unit is `'ms'`. */
  epoch(): Codec<number | string, T['instant'], { unit?: EpochUnit } | undefined>
  /** `"14:30"`, `"14:30:00.000"`. */
  time?(): Codec<string, T['time']>
  /** `"2026-12-01T14:30:00"`. */
  localDateTime?(): Codec<string, T['localDateTime']>
  /** RFC 9557 `"...[America/Toronto]"`, or `{ at, zone }`. */
  zonedDateTime?(): Codec<
    string | { at: string; zone: string },
    T['zonedDateTime'],
    ZonedOptions | undefined
  >
  /** `"2026-12"`. */
  yearMonth?(): Codec<string, T['yearMonth']>
  /** ISO 8601, or a number in the given unit. */
  duration?(): Codec<string | number, T['duration'], { unit?: 'iso' | 's' | 'ms' } | undefined>
  /** `"a/b"`, `"a/PT1H"` or `{ start, end }`. */
  interval?(): Codec<
    string | { start: string; end: string },
    T['interval'],
    IntervalOptions | undefined
  >
}
