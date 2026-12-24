import {
  NANOS,
  parseIsoDuration,
  splitIsoInterval,
  type DurationRecord,
  type EpochUnit,
} from './dates.js'

// The wire writers of the date adapter packages. Each family uses them, so the four families
// write the same wire forms.

/** The duration units that a wire duration can hold. Absent units are zero. */
export type DurationFields = Partial<Omit<DurationRecord, 'sign'>>

/** Writes an epoch in a unit: a number when it is a safe integer, else a decimal string. */
export function formatEpoch(epochNanoseconds: bigint, unit: EpochUnit = 'ms'): number | string {
  const size = NANOS[unit]
  if (size === undefined) throw new RangeError(`not an epoch unit: ${String(unit)}`)
  let whole = epochNanoseconds / size
  if (epochNanoseconds < 0n && epochNanoseconds % size !== 0n) whole -= 1n
  const value = Number(whole)
  return unit !== 'ns' && Number.isSafeInteger(value) ? value : whole.toString()
}

/** Writes a fraction of a second with no zeros at the end: `.5`, `.123456789`, or nothing. */
export function fraction(nanoseconds: number): string {
  if (nanoseconds === 0) return ''
  return `.${String(nanoseconds).padStart(9, '0').replace(/0+$/, '')}`
}

/** Writes an offset in minutes as `±hh:mm`. */
export function formatOffset(minutes: number): string {
  const sign = minutes < 0 ? '-' : '+'
  const abs = Math.abs(minutes)
  const hh = String(Math.floor(abs / 60)).padStart(2, '0')
  return `${sign}${hh}:${String(abs % 60).padStart(2, '0')}`
}

/** Writes an ISO 8601 duration. A negative duration is `-P1D`. Zero is `PT0S`. */
export function formatDuration(fields: DurationFields): string {
  const negative = isNegative(fields)
  const f = (n: number | undefined) => Math.abs(n ?? 0)
  const part = (n: number, unit: string) => (n === 0 ? '' : `${n}${unit}`)
  const date =
    part(f(fields.years), 'Y') +
    part(f(fields.months), 'M') +
    part(f(fields.weeks), 'W') +
    part(f(fields.days), 'D')
  const time = part(f(fields.hours), 'H') + part(f(fields.minutes), 'M') + formatSeconds(fields)
  if (date === '' && time === '') return 'PT0S'
  return `${negative ? '-' : ''}P${date}${time === '' ? '' : `T${time}`}`
}

function isNegative(fields: DurationFields): boolean {
  const values = Object.values(fields).filter(Number.isFinite)
  const negative = values.some(n => n < 0)
  if (negative && values.some(n => n > 0)) {
    throw new RangeError('a duration with mixed signs has no ISO 8601 form')
  }
  return negative
}

// The seconds and the smaller units as `7.5S`, or nothing for zero.
function formatSeconds(fields: DurationFields): string {
  const f = (n: number | undefined) => Math.abs(n ?? 0)
  // Whole seconds, and the rest in whole nanoseconds: no exponent and no float noise.
  const whole = Math.floor(f(fields.seconds))
  const nanos = Math.round(
    (f(fields.seconds) - whole) * 1e9 +
      f(fields.milliseconds) * 1e6 +
      f(fields.microseconds) * 1e3 +
      f(fields.nanoseconds),
  )
  const seconds = whole + Math.floor(nanos / 1e9)
  const subsecond = nanos % 1e9
  return seconds === 0 && subsecond === 0 ? '' : `${seconds}${fraction(subsecond)}S`
}

/**
 * The length of a duration in milliseconds. A day is 24 hours. Years, months and weeks have
 * no fixed length, so they give a RangeError.
 */
export function durationMilliseconds(fields: DurationFields): number {
  if (fields.years || fields.months || fields.weeks) {
    throw new RangeError('a duration with years, months or weeks has no fixed length')
  }
  const f = (n: number | undefined) => n ?? 0
  return (
    f(fields.days) * 86_400_000 +
    f(fields.hours) * 3_600_000 +
    f(fields.minutes) * 60_000 +
    f(fields.seconds) * 1000 +
    f(fields.milliseconds) +
    f(fields.microseconds) / 1e3 +
    f(fields.nanoseconds) / 1e6
  )
}

/**
 * Compares two durations. Years, months, weeks and days have no fixed length (a day is not
 * always 24 hours across a DST change), so they must be the same. The other units compare by
 * their length: `PT1H` equals `PT60M`, but `P1D` does not equal `PT24H`.
 */
export function sameDuration(a: DurationFields, b: DurationFields): boolean {
  const calendar = ({ years = 0, months = 0, weeks = 0, days = 0, ...rest }: DurationFields) => ({
    key: `${years},${months},${weeks},${days}`,
    ms: durationMilliseconds(rest),
  })
  const x = calendar(a)
  const y = calendar(b)
  return x.key === y.key && Math.abs(x.ms - y.ms) < 1e-9
}

/** Writes a duration as ISO 8601, or as a number of seconds or milliseconds. */
export function writeDuration(fields: DurationFields, unit?: 'iso' | 's' | 'ms'): string | number {
  if (unit === 's') return durationMilliseconds(fields) / 1000
  if (unit === 'ms') return durationMilliseconds(fields)
  return formatDuration(fields)
}

/**
 * Reads a wire duration into its units. A string is ISO 8601. A number is in `unit`: seconds
 * by default, or milliseconds. It must be a whole number of milliseconds.
 */
export function readDuration(raw: string | number, unit?: 'iso' | 's' | 'ms'): DurationFields {
  if (!Number.isFinite(raw)) {
    const { sign: _sign, ...fields } = parseIsoDuration(raw as string)
    return fields
  }
  const ms = unit === 'ms' ? (raw as number) : (raw as number) * 1000
  const whole = Math.round(ms)
  if (Math.abs(whole - ms) > 1e-6) throw new RangeError(`not a whole number of ms: ${raw}`)
  return { seconds: Math.trunc(whole / 1000) || 0, milliseconds: whole % 1000 || 0 }
}

/** The ends of a closed interval on the wire. One of them can be a duration. */
export interface IntervalWire<I> {
  start: I
  end: I
}

/**
 * Reads `"a/b"`, `"a/PT1H"`, `"P1D/b"` or `{ start, end }`. Each end must be there: an open
 * interval is bad input. `plus` adds a duration to an instant; `sign` is `-1` to subtract.
 */
export function readInterval<I>(
  raw: string | { start: string; end: string },
  instant: (text: string) => I,
  plus: (at: I, duration: DurationFields, sign: 1 | -1) => I,
): IntervalWire<I> {
  const parts: { start?: unknown; end?: unknown; duration?: unknown } =
    raw instanceof Object ? raw : splitIsoInterval(raw)
  const [startText, endText, durationText] = [parts.start, parts.end, parts.duration].map(value =>
    value === undefined || value === null ? undefined : String(value),
  )
  const duration = durationText === undefined ? undefined : readDuration(durationText)
  const start = startText === undefined ? undefined : instant(startText)
  const end = endText === undefined ? undefined : instant(endText)
  if (start !== undefined && end !== undefined) return { start, end }
  if (start !== undefined && duration) return { start, end: plus(start, duration, 1) }
  if (end !== undefined && duration) return { start: plus(end, duration, -1), end }
  throw new RangeError('an interval needs a start and an end')
}
