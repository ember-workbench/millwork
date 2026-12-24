import { expect, test, vi } from 'vitest'

import { onInvalid } from '@millwork-ts/core'

import { codecs, quantity } from '../src/index.js'
import { withinCpu } from '../../core/tests/cpu-time.js'
import { conformance } from '../../core/tests/conformance.js'

test('quantity reads the object and the string wire forms', () => {
  const kg = quantity.hydrate({ value: 12.5, unit: 'kg' })
  expect(kg?.scalar).toBe(12.5)
  expect(kg?.units()).toBe('kg')
  expect(quantity.hydrate('12.5 kg')?.units()).toBe('kg')
})

test('quantity keeps the server unit on write', () => {
  const g = quantity.hydrate({ value: 500, unit: 'g' })
  expect(quantity.serialize(g)).toEqual({ value: 500, unit: 'g' })
  expect(quantity.serialize(g, { wire: 'string' })).toBe('500 g')
})

test('quantity equals compares after conversion to a common unit', () => {
  const m = quantity.hydrate('1 m')!
  expect(quantity.equals(m, quantity.hydrate('100 cm')!)).toBe(true)
  expect(quantity.equals(m, quantity.hydrate('99 cm')!)).toBe(false)
  expect(quantity.equals(m, quantity.hydrate('1 kg')!)).toBe(false)
})

test('quantity serialize throws a TypeError on a wrong value', () => {
  expect(() => quantity.serialize({ value: 1, unit: 'kg' } as never)).toThrow(TypeError)
})

test('quantity is in the codecs record', () => {
  expect(codecs.quantity).toBe(quantity)
})

conformance(quantity, {
  samples: [
    { raw: { value: 12.5, unit: 'kg' } },
    { raw: { value: -3, unit: 'm/s' } },
    { raw: '12.5 kg', canonical: { value: 12.5, unit: 'kg' } },
    { raw: '12.5 kg', options: { wire: 'string' } },
    { raw: { value: 2, unit: 'h' }, options: { wire: 'string' }, canonical: '2 h' },
  ],
  bad: [
    'kg',
    '',
    'abc',
    '12.5 florps',
    { value: Number.NaN, unit: 'kg' },
    { value: '12.5', unit: 'kg' },
    { value: 1, unit: 'florps' },
    { value: 1 },
    5,
    [],
  ],
})

test('a frozen quantity still converts and does arithmetic', () => {
  const kg = quantity.hydrate('12.5 kg')!
  expect(Object.isFrozen(kg)).toBe(true)
  expect(kg.to('g').scalar).toBe(12500)
  expect(kg.add('1 kg').toString()).toBe('13.5 kg')
  expect(kg.toBase().isBase()).toBe(true)
  expect(kg.format()).toBe('12.5 kg')
})

test('js-quantities writes some units in its own case', () => {
  // Pinned on purpose: js-quantities gives `mg/dl` for `mg/dL`. UCUM servers can see a change.
  expect(quantity.serialize(quantity.hydrate({ value: 1, unit: 'mg/dL' }))).toEqual({
    value: 1,
    unit: 'mg/dl',
  })
})

test('a quantity string or unit longer than 256 chars is bad input, and is rejected fast', () => {
  const report = vi.fn()
  onInvalid(report)
  try {
    const unit = `${'m/'.repeat(10_000)}s`
    withinCpu(200, () => expect(quantity.hydrate(`1 ${unit}`)).toBeUndefined())
    withinCpu(200, () => expect(quantity.hydrate({ value: 1, unit })).toBeUndefined())
    expect(report).toHaveBeenCalledTimes(2)
    expect(quantity.hydrate('12.5 kg')?.scalar).toBe(12.5)
  } finally {
    onInvalid(undefined)
  }
})

test('a unit with its own number is bad input, because the codec cannot keep that number', () => {
  const report = vi.fn()
  onInvalid(report)
  try {
    expect(quantity.hydrate({ value: 2, unit: '3 kg' })).toBeUndefined()
    expect(quantity.hydrate({ value: 2, unit: '10' })).toBeUndefined()
    expect(report).toHaveBeenCalledTimes(2)
    expect(quantity.serialize(quantity.hydrate({ value: 2, unit: '1/s' }))).toEqual({
      value: 2,
      unit: '1/s',
    })
  } finally {
    onInvalid(undefined)
  }
})
