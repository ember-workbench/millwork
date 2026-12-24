import { describe, expect, test, vi } from 'vitest'

import { onInvalid } from '@millwork-ts/core'

import { codecs, color } from '../src/index.js'
import { withinCpu } from '../../core/tests/cpu-time.js'
import { conformance } from '../../core/tests/conformance.js'

conformance(color, {
  samples: [
    { raw: '#1e90ff' },
    { raw: '#1e90ff80' },
    { raw: '#1E90FF', canonical: '#1e90ff' },
    { raw: '#fff', canonical: '#ffffff' },
    { raw: 'rgb(30 144 255)', canonical: '#1e90ff' },
    { raw: 'hsl(210 50% 40%)', canonical: '#336699' },
    { raw: 'oklch(0.65 0.18 250)', options: { format: 'oklch' } },
    { raw: { r: 30, g: 144, b: 255 }, canonical: '#1e90ff' },
    { raw: { r: 30, g: 144, b: 255, a: 0.5 }, canonical: '#1e90ff80' },
    { raw: '#1e90ff', options: { format: 'rgb' }, canonical: 'rgb(30, 144, 255)' },
    { raw: 'hsl(210 50% 40%)', options: { format: 'hsl' }, canonical: 'hsl(210, 50%, 40%)' },
  ],
  bad: ['', 'nope', '#12', { r: 30, g: 144 }, { r: 'x', g: 1, b: 1 }, { r: 300, g: 0, b: 0 }, 42],
})

describe('color', () => {
  test('hydrate gives a frozen culori color object', () => {
    const value = color.hydrate('hsl(210 50% 40%)')
    expect(value).toEqual({ mode: 'hsl', h: 210, s: 0.5, l: 0.4 })
    expect(Object.isFrozen(value)).toBe(true)
  })

  test('an rgb object has channels from 0 to 255', () => {
    expect(color.hydrate({ r: 255, g: 0, b: 0, a: 0.5 })).toEqual({
      mode: 'rgb',
      r: 1,
      g: 0,
      b: 0,
      alpha: 0.5,
    })
  })

  test('equals converts to one space with a small tolerance', () => {
    const a = color.hydrate('#336699')
    const b = color.hydrate('hsl(210 50% 40%)')
    const c = color.hydrate('#336698')
    const d = color.hydrate('#33669980')
    expect(a && b && color.equals(a, b)).toBe(true)
    expect(a && c && color.equals(a, c)).toBe(false)
    expect(a && d && color.equals(a, d)).toBe(false)
  })

  test('isValue accepts culori color objects only', () => {
    expect(color.isValue(color.hydrate('#fff'))).toBe(true)
    expect(color.isValue({ r: 1, g: 1, b: 1 })).toBe(false)
    expect(color.isValue('#fff')).toBe(false)
    expect(color.isValue({ mode: 'constructor' })).toBe(false)
    expect(color.isValue({ mode: 'toString' })).toBe(false)
    expect(() => color.serialize('#fff' as never)).toThrow(TypeError)
  })

  test('equals reads a missing channel as 0, as the hex form does', () => {
    const none = color.hydrate('rgb(none 144 255)')!
    expect(none).not.toHaveProperty('r')
    expect(color.equals(none, none)).toBe(true)
    expect(color.equals(none, color.hydrate('rgb(0 144 255)')!)).toBe(true)
    expect(color.equals(none, color.hydrate('rgb(30 144 255)')!)).toBe(false)
  })

  test('codecs is keyed by codec name', () => {
    expect(codecs).toEqual({ color })
  })
})

test('a color string longer than 256 chars is bad input, and is rejected fast', () => {
  const report = vi.fn()
  onInvalid(report)
  try {
    withinCpu(200, () => expect(color.hydrate(`rgb(${'1'.repeat(40_000)})`)).toBeUndefined())
    expect(color.hydrate(`rgb(${'0'.repeat(246)}1 2 3)`)).toBeDefined()
    expect(color.hydrate(`rgb(${'0'.repeat(247)}1 2 3)`)).toBeUndefined()
    expect(report).toHaveBeenCalledTimes(2)
  } finally {
    onInvalid(undefined)
  }
})
