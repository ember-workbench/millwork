import { describe, expect, test } from 'vitest'

import { withinCpu } from './cpu-time.js'

import {
  parseEpoch,
  parseIsoDate,
  parseIsoDuration,
  parseIsoTime,
  parseLocalDateTime,
  parseRfc3339,
  parseRfc9557,
  parseYearMonth,
  splitIsoInterval,
} from '../src/index.js'

describe('date-only and time', () => {
  test('parseIsoDate gives a frozen record and checks the day of the month', () => {
    const date = parseIsoDate('2026-12-01')
    expect(date).toEqual({ year: 2026, month: 12, day: 1 })
    expect(Object.isFrozen(date)).toBe(true)
    expect(parseIsoDate('2024-02-29').day).toBe(29)
    for (const bad of [
      '2025-02-29',
      '2026-01-00',
      '2026-13-01',
      '2026-1-1',
      '2026-12-01T00:00',
      '',
    ]) {
      expect(() => parseIsoDate(bad), bad).toThrow(RangeError)
    }
  })

  test('parseYearMonth', () => {
    expect(parseYearMonth('2026-12')).toEqual({ year: 2026, month: 12 })
    expect(() => parseYearMonth('2026-00')).toThrow(RangeError)
  })

  test('parseIsoTime reads minutes, seconds and a fraction up to nanoseconds', () => {
    expect(parseIsoTime('14:30')).toEqual({ hour: 14, minute: 30, second: 0, nanosecond: 0 })
    expect(parseIsoTime('14:30:05.123456789').nanosecond).toBe(123456789)
    expect(parseIsoTime('14:30:05.5').nanosecond).toBe(500000000)
    for (const bad of ['24:00', '14:60', '1430', '14:30:05.1234567891']) {
      expect(() => parseIsoTime(bad), bad).toThrow(RangeError)
    }
  })

  test('parseLocalDateTime', () => {
    expect(parseLocalDateTime('2026-12-01T14:30:00')).toEqual({
      year: 2026,
      month: 12,
      day: 1,
      hour: 14,
      minute: 30,
      second: 0,
      nanosecond: 0,
    })
    expect(() => parseLocalDateTime('2026-12-01T14:30:00Z')).toThrow(RangeError)
  })
})

describe('instants', () => {
  test('parseRfc3339 needs an offset and gives the epoch milliseconds', () => {
    const at = parseRfc3339('2026-12-01T14:30:00.250-05:00')
    expect(at.offset).toBe('-05:00')
    expect(at.offsetMinutes).toBe(-300)
    expect(at.epochMilliseconds).toBe(Date.UTC(2026, 11, 1, 19, 30, 0, 250))
    expect(parseRfc3339('2026-12-01t14:30:00z').offset).toBe('Z')
    expect(parseRfc3339('2026-12-01 14:30:00Z').hour).toBe(14)
    expect(() => parseRfc3339('2026-12-01T14:30:00')).toThrow(RangeError)
  })

  test('parseRfc9557 reads the zone and the other annotations', () => {
    const at = parseRfc9557('2026-12-01T14:30:00-05:00[America/Toronto][u-ca=iso8601]')
    expect(at.timeZone).toBe('America/Toronto')
    expect(at.annotations).toEqual({ 'u-ca': 'iso8601' })
    expect(at.offsetMinutes).toBe(-300)
    expect(parseRfc9557('2026-12-01T14:30:00Z[!UTC]').timeZone).toBe('UTC')
    expect(() => parseRfc9557('2026-12-01T14:30:00Z')).toThrow(RangeError)
  })

  test('parseEpoch reads each unit exactly', () => {
    expect(parseEpoch(1764599400, 's').epochMilliseconds).toBe(1764599400000)
    expect(parseEpoch('1764599400123', 'ms').epochMilliseconds).toBe(1764599400123)
    const ns = parseEpoch('1764599400123456789', 'ns')
    expect(ns.epochNanoseconds).toBe(1764599400123456789n)
    expect(ns.epochMilliseconds).toBe(1764599400123)
    expect(parseEpoch(1764599400123456n, 'us').epochMilliseconds).toBe(1764599400123)
    expect(parseEpoch(-1500, 'ms').epochMilliseconds).toBe(-1500)
    expect(() => parseEpoch(1.5, 's')).toThrow(RangeError)
    expect(() => parseEpoch('abc', 's')).toThrow(RangeError)
  })
})

describe('durations and intervals', () => {
  test('parseIsoDuration keeps each unit apart, with no conversion', () => {
    const d = parseIsoDuration('P1Y2M3W4DT5H6M7.5S')
    expect(d).toEqual({
      sign: 1,
      years: 1,
      months: 2,
      weeks: 3,
      days: 4,
      hours: 5,
      minutes: 6,
      seconds: 7,
      milliseconds: 500,
      microseconds: 0,
      nanoseconds: 0,
    })
    expect(Object.isFrozen(d)).toBe(true)
    expect(parseIsoDuration('-PT1M').minutes).toBe(-1)
    expect(parseIsoDuration('PT0.000001S').microseconds).toBe(1)
    for (const bad of ['P', 'PT', '1Y', 'P1.5Y', 'PT1H2X', 'P1D2Y']) {
      expect(() => parseIsoDuration(bad), bad).toThrow(RangeError)
    }
  })

  test('splitIsoInterval', () => {
    expect(splitIsoInterval('2026-01-01/2026-02-01')).toEqual({
      start: '2026-01-01',
      end: '2026-02-01',
    })
    expect(splitIsoInterval('2026-01-01T00:00Z/PT1H')).toEqual({
      start: '2026-01-01T00:00Z',
      duration: 'PT1H',
    })
    expect(splitIsoInterval('P1D/2026-02-01')).toEqual({ duration: 'P1D', end: '2026-02-01' })
    expect(splitIsoInterval('../2026-02-01')).toEqual({ end: '2026-02-01' })
    expect(() => splitIsoInterval('P1D/PT1H')).toThrow(RangeError)
    expect(() => splitIsoInterval('2026')).toThrow(RangeError)
  })
})

test('parseRfc9557 rejects many brackets fast (no ReDoS)', () => {
  for (const tail of ['['.repeat(50_000), '[a'.repeat(50_000), `[a${']'.repeat(50_000)}`]) {
    withinCpu(200, () => expect(() => parseRfc9557(`2020-01-01T00:00Z${tail}`)).toThrow())
  }
  expect(parseRfc9557('2020-01-01T00:00Z[!UTC][u-ca=iso8601]').timeZone).toBe('UTC')
})

test('parseRfc9557 keeps an annotation with the name __proto__', () => {
  const { annotations } = parseRfc9557('2020-01-01T00:00Z[UTC][__proto__=x]')
  expect(Object.entries(annotations)).toEqual([['__proto__', 'x']])
})

test('parseIsoDuration rejects a unit that is too large for an exact number', () => {
  expect(parseIsoDuration(`P${Number.MAX_SAFE_INTEGER}D`).days).toBe(Number.MAX_SAFE_INTEGER)
  for (const digits of ['9007199254740993', '9'.repeat(400)]) {
    expect(() => parseIsoDuration(`P${digits}D`)).toThrow(RangeError)
    expect(() => parseIsoDuration(`-PT${digits}S`)).toThrow(RangeError)
  }
})

describe('bad input of each parser', () => {
  test('an offset out of range, and a second bracket with a zone', () => {
    for (const offset of ['+24:00', '-05:60', '+5:00', 'x']) {
      expect(() => parseRfc3339(`2026-12-01T14:30:00${offset}`), offset).toThrow(RangeError)
    }
    expect(parseRfc3339('2026-12-01T14:30:00+05:30').offsetMinutes).toBe(330)
    expect(Object.is(parseRfc3339('2026-12-01T14:30:00-00:00').offsetMinutes, 0)).toBe(true)
    for (const tail of ['[UTC][UTC]', '[UTC][=x]', '[u-ca=iso8601]', '[UTC]x', '[]', '[UTC']) {
      expect(() => parseRfc9557(`2026-12-01T14:30:00Z${tail}`), tail).toThrow(RangeError)
    }
    expect(() => parseRfc9557('2026-12-01T14:30:00x[UTC]')).toThrow(RangeError)
    expect(parseRfc9557('2026-12-01T14:30:00Z[u-ca=a=b][UTC]').annotations).toEqual({
      'u-ca': 'a=b',
    })
  })

  test('a leap year of a century, and values that are not text', () => {
    expect(parseIsoDate('2000-02-29').day).toBe(29)
    expect(() => parseIsoDate('1900-02-29')).toThrow(RangeError)
    for (const parse of [parseYearMonth, parseLocalDateTime, parseRfc3339, parseRfc9557]) {
      expect(() => parse(5 as never)).toThrow(RangeError)
    }
    expect(() => splitIsoInterval(5 as never)).toThrow(RangeError)
  })

  test('an epoch rounds down before 1970, and an unknown unit is bad', () => {
    expect(parseEpoch(-1n, 'ns').epochMilliseconds).toBe(-1)
    expect(parseEpoch(-1_000_000n, 'ns').epochMilliseconds).toBe(-1)
    expect(() => parseEpoch(1, 'x' as never)).toThrow(RangeError)
  })

  test('an interval with no part, or with a part that is open', () => {
    for (const text of ['/', '../..', 'a/b/c']) {
      expect(() => splitIsoInterval(text), text).toThrow(RangeError)
    }
    expect(splitIsoInterval('2026-01-01/')).toEqual({ start: '2026-01-01' })
    expect(splitIsoInterval('../-P1D')).toEqual({ duration: '-P1D' })
  })
})
