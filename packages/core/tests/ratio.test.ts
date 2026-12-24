import { expect, test } from 'vitest'

import { ratio } from '../src/index.js'
import { conformance } from './conformance.js'

test('ratio equals compares the value, not the terms', () => {
  const a = ratio.hydrate('16:9')
  const b = ratio.hydrate({ num: 32, den: 18 })
  expect(a).toEqual({ num: 16, den: 9 })
  expect(a && b && ratio.equals(a, b)).toBe(true)
  expect(ratio.equals({ num: 4, den: 3 }, { num: 16, den: 9 })).toBe(false)
})

conformance(ratio, {
  samples: [
    { raw: '16:9' },
    { raw: '1.85:1' },
    { raw: { num: 4, den: 3 }, options: { wire: 'object' } },
    { raw: { num: 4, den: 3 }, canonical: '4:3' },
    { raw: '21:9', options: { wire: 'object' }, canonical: { num: 21, den: 9 } },
  ],
  bad: ['16', '16:0', 'a:b', '16:9:1', { num: 1 }, { num: 1, den: 0 }, 1.5],
})

test('ratio reads each string that it writes', () => {
  for (const value of [
    { num: -1, den: 2 },
    { num: 0.0000001, den: 2 },
    { num: 1e21, den: 3 },
  ]) {
    const raw = ratio.serialize(value)
    expect(ratio.hydrate(raw), String(raw)).toEqual(value)
  }
  expect(ratio.serialize({ num: 0.0000001, den: 2 })).toBe('0.0000001:2')
  expect(ratio.hydrate('16:-9')).toBeUndefined()
})
