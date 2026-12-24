import { describe, expect, test, vi } from 'vitest'

import { onInvalid } from '@millwork-ts/core'

import { codecs, rrule, RRule, RRuleSet } from '../src/index.js'
import { withinCpu } from '../../core/tests/cpu-time.js'
import { conformance } from '../../core/tests/conformance.js'

test('rrule reads a rule with a DTSTART line', () => {
  const rule = rrule.hydrate('DTSTART:20240101T090000Z\nRRULE:FREQ=DAILY;COUNT=3')!
  expect(rule).toBeInstanceOf(RRule)
  expect(rule.all().map(date => date.toISOString())).toEqual([
    '2024-01-01T09:00:00.000Z',
    '2024-01-02T09:00:00.000Z',
    '2024-01-03T09:00:00.000Z',
  ])
})

test('rrule reads a rule with no DTSTART line, and writes the RRULE: prefix', () => {
  const rule = rrule.hydrate('FREQ=WEEKLY;BYDAY=MO,WE')!
  expect(rule).toBeInstanceOf(RRule)
  expect(rrule.serialize(rule)).toBe('RRULE:FREQ=WEEKLY;BYDAY=MO,WE')
})

test('rrule reads EXDATE lines into an RRuleSet', () => {
  const raw = 'DTSTART:20240101T090000Z\nRRULE:FREQ=DAILY;COUNT=3\nEXDATE:20240102T090000Z'
  const set = rrule.hydrate(raw)!
  expect(set).toBeInstanceOf(RRuleSet)
  expect(set.all()).toHaveLength(2)
  expect(rrule.serialize(set)).toBe(raw)
})

test('rrule equals compares the string form', () => {
  const a = rrule.hydrate('FREQ=DAILY;COUNT=3')!
  expect(rrule.equals(a, rrule.hydrate('RRULE:FREQ=DAILY;COUNT=3')!)).toBe(true)
  expect(rrule.equals(a, rrule.hydrate('FREQ=DAILY;COUNT=4')!)).toBe(false)
})

test('rrule is in the codecs record', () => {
  expect(codecs.rrule).toBe(rrule)
})

conformance(rrule, {
  samples: [
    { raw: 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE' },
    { raw: 'FREQ=MONTHLY;BYMONTHDAY=1,15', canonical: 'RRULE:FREQ=MONTHLY;BYMONTHDAY=1,15' },
    { raw: 'DTSTART:20240101T090000Z\nRRULE:FREQ=DAILY;INTERVAL=2;COUNT=5' },
    { raw: 'DTSTART;TZID=America/New_York:20240101T090000\nRRULE:FREQ=DAILY;COUNT=2' },
    { raw: 'DTSTART:20240101T090000Z\nRRULE:FREQ=DAILY;COUNT=5\nEXDATE:20240102T090000Z' },
  ],
  bad: [
    '',
    'garbage',
    'FREQ=NOPE',
    'FREQ=WEEKLY;BYDAY=XX',
    'FREQ=DAILY;COUNT=abc',
    'FREQ=DAILY;BYHOUR=zz',
    'FREQ=DAILY;BYEASTER=abc',
    'RRULE:',
    5,
  ],
  // RRule and RRuleSet keep a cache and lists in the instance, and RRuleSet setters write to
  // it. A freeze breaks them, so the codec does not freeze these values.
  frozen: false,
})

describe('rules that are expensive to iterate', () => {
  test('FREQ=SECONDLY is bad input unless allowSecondly is true', () => {
    const report = vi.fn()
    onInvalid(report)
    try {
      expect(rrule.hydrate('RRULE:FREQ=SECONDLY;COUNT=3')).toBeUndefined()
      expect(report).toHaveBeenCalledTimes(1)
      const rule = rrule.hydrate('DTSTART:20240101T000000Z\nRRULE:FREQ=SECONDLY;COUNT=3', {
        allowSecondly: true,
      })
      expect(rule?.all()).toHaveLength(3)
    } finally {
      onInvalid(undefined)
    }
  })

  test('a BYMONTHDAY that no BYMONTH has is bad input, at each frequency', () => {
    const report = vi.fn()
    onInvalid(report)
    try {
      for (const freq of ['SECONDLY', 'MINUTELY', 'HOURLY', 'DAILY']) {
        const raw = `DTSTART:20240101T000000Z\nRRULE:FREQ=${freq};BYMONTH=2;BYMONTHDAY=30`
        withinCpu(200, () => {
          const rule = rrule.hydrate(raw, { allowSecondly: true })
          expect(rule?.after(new Date('2024-01-01'))).toBeUndefined()
        })
      }
      expect(rrule.hydrate('RRULE:FREQ=YEARLY;BYMONTH=2,4;BYMONTHDAY=-31')).toBeUndefined()
      expect(report).toHaveBeenCalledTimes(5)
      expect(rrule.hydrate('RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29')).toBeInstanceOf(RRule)
      expect(rrule.hydrate('RRULE:FREQ=YEARLY;BYMONTH=2,3;BYMONTHDAY=31')).toBeInstanceOf(RRule)
      expect(rrule.hydrate('RRULE:FREQ=YEARLY;BYMONTHDAY=-31')).toBeInstanceOf(RRule)
    } finally {
      onInvalid(undefined)
    }
  })

  test('an EXRULE line obeys the same rules as an RRULE line', () => {
    const report = vi.fn()
    onInvalid(report)
    try {
      const set = (exrule: string) =>
        `DTSTART:20240101T000000Z\nRRULE:FREQ=DAILY\nEXRULE:${exrule}`
      expect(rrule.hydrate(set('FREQ=SECONDLY'))).toBeUndefined()
      expect(rrule.hydrate(set('FREQ=MINUTELY;BYMONTH=2;BYMONTHDAY=30'))).toBeUndefined()
      expect(rrule.hydrate(set('FREQ=DAILY;COUNT=abc'))).toBeUndefined()
      expect(report).toHaveBeenCalledTimes(3)
      expect(rrule.hydrate(set('FREQ=SECONDLY'), { allowSecondly: true })).toBeInstanceOf(RRuleSet)
      expect(rrule.hydrate(set('FREQ=WEEKLY'))).toBeInstanceOf(RRuleSet)
    } finally {
      onInvalid(undefined)
    }
  })

  test('an INTERVAL below 1 is bad input', () => {
    const report = vi.fn()
    onInvalid(report)
    try {
      expect(rrule.hydrate('RRULE:FREQ=DAILY;INTERVAL=-1')).toBeUndefined()
      expect(rrule.hydrate('RRULE:FREQ=DAILY;INTERVAL=0')).toBeUndefined()
      expect(report).toHaveBeenCalledTimes(2)
      expect(rrule.hydrate('RRULE:FREQ=DAILY;INTERVAL=1')).toBeInstanceOf(RRule)
    } finally {
      onInvalid(undefined)
    }
  })

  test('BYMONTHDAY=0 is bad input, because no month has a day 0', () => {
    const report = vi.fn()
    onInvalid(report)
    try {
      expect(rrule.hydrate('RRULE:FREQ=MINUTELY;BYMONTHDAY=0')).toBeUndefined()
      expect(report).toHaveBeenCalledTimes(1)
      expect(rrule.hydrate('RRULE:FREQ=MONTHLY;BYMONTHDAY=0,1')).toBeInstanceOf(RRule)
    } finally {
      onInvalid(undefined)
    }
  })
})
