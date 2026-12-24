import { expect, test } from 'vitest'

import { bigint, decimal, defineCodec, numberString, rangeOf, type Range } from '../src/index.js'
import { conformance } from './conformance.js'

const numbers = rangeOf(numberString)

test('range reads each wire form into one value', () => {
  const half = { start: 1, end: 5, bounds: '[)', empty: false }
  expect(numbers.hydrate({ start: '1', end: '5' })).toEqual(half)
  expect(numbers.hydrate(['1', '5'])).toEqual(half)
  expect(numbers.hydrate('1/5')).toEqual(half)
  expect(numbers.hydrate('[1,5)')).toEqual(half)
  expect(numbers.hydrate('(,5]')).toEqual({ start: null, end: 5, bounds: '(]', empty: false })
  expect(numbers.hydrate('empty')?.empty).toBe(true)
  expect(numbers.hydrate('../5')?.start).toBeNull()
})

test('range equals uses the inner codec', () => {
  const decimals = rangeOf(decimal)
  const a = decimals.hydrate('[1.50,2)') as Range<unknown>
  const b = decimals.hydrate('[1.5,2.0)') as Range<unknown>
  expect(decimals.equals(a as never, b as never)).toBe(true)
  expect(numbers.equals(numbers.hydrate('[1,5)')!, numbers.hydrate('[1,5]')!)).toBe(false)
  expect(numbers.equals(numbers.hydrate('empty')!, numbers.hydrate('empty')!)).toBe(true)
})

test('range will not drop bounds or emptiness on a wire that cannot hold them', () => {
  const closed = numbers.hydrate('[1,5]')!
  expect(() => numbers.serialize(closed, { wire: 'object' })).toThrow(RangeError)
  expect(numbers.serialize(closed, { wire: 'object', bounds: '[]' })).toEqual({
    start: '1',
    end: '5',
  })
  expect(() => numbers.serialize(numbers.hydrate('empty')!, { wire: 'tuple' })).toThrow(RangeError)
})

conformance(numbers, {
  samples: [
    { raw: { start: '1', end: '5' } },
    { raw: { start: null, end: '5' } },
    { raw: ['1', '5'], options: { wire: 'tuple' } },
    { raw: '1/5', options: { wire: 'iso' } },
    { raw: '../5', options: { wire: 'iso' } },
    { raw: '[1,5)', options: { wire: 'postgres' } },
    { raw: '(,5]', options: { wire: 'postgres' } },
    { raw: 'empty', options: { wire: 'postgres' } },
    { raw: '[1,5)', canonical: { start: '1', end: '5' } },
  ],
  bad: ['[1,x)', '[1,5', '1/2/3', ['1'], { start: 'x', end: '1' }, 5],
})

conformance(rangeOf(bigint), {
  samples: [
    {
      raw: '["1","9007199254740993"]',
      options: { wire: 'postgres' },
      canonical: '[1,9007199254740993]',
    },
  ],
  bad: [],
})

test('the postgres form reads quotes and backslashes', () => {
  const words = rangeOf(
    defineCodec<string, string>({
      name: 'word',
      isValue: (input): input is string => typeof input === 'string',
      parse: raw => raw,
      format: value => value,
    }),
  )
  const read = (raw: string) => {
    const value = words.parse!(raw)
    return [value.start, value.end, value.bounds]
  }
  expect(read('["a,b","c""d")')).toEqual(['a,b', 'c"d', '[)'])
  expect(read('("a\\\\b","c\\"d"]')).toEqual(['a\\b', 'c"d', '(]'])
  expect(read('[a"b,c"d,e]')).toEqual(['ab,cd', 'e', '[]'])
  expect(read('(a\\b,)')).toEqual(['a\\b', null, '()'])
  expect(read('["",)')).toEqual([null, null, '[)'])
  for (const bad of [
    '[a]',
    '[a,b,c]',
    '["a,b]',
    '[a,"b]',
    '["a,b\\',
    '["a,b\\]',
    '[a,b',
    '[',
    '[)',
  ]) {
    expect(() => words.parse!(bad), bad).toThrow(TypeError)
  }
  for (const value of ['a b', 'a"b', 'a\\b', '(', ',']) {
    const range = { start: value, end: null, bounds: '[)', empty: false } as const
    expect(words.parse!(words.serialize(range, { wire: 'postgres' })!)).toEqual(range)
  }
})

test('each form that has no bounds takes the bounds option, and an open side is null', () => {
  const codec = rangeOf(numberString)
  const open = { start: null, end: null, bounds: '[]', empty: false } as const
  const options = { bounds: '[]' } as const
  expect(codec.parse!('../..', options)).toEqual(open)
  expect(codec.parse!([null, null], options)).toEqual(open)
  expect(codec.parse!({ start: null, end: null }, options)).toEqual(open)
  expect(codec.serialize(open, { ...options, wire: 'iso' })).toBe('../..')
  expect(codec.serialize(open, { ...options, wire: 'tuple' })).toEqual([null, null])
  for (const bad of ['1/2/3', ['1'], 5]) expect(() => codec.parse!(bad as never)).toThrow(TypeError)
})
