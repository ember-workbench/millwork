import { expect, test, vi } from 'vitest'

import { onInvalid, type Codec } from '../src/index.js'

/** One raw sample. `canonical` is the raw that `serialize` gives back, when it is not `raw`. */
export interface Sample<Raw, Options> {
  raw: Raw
  options?: Options
  canonical?: Raw
}

export interface ConformanceCases<Raw, Options> {
  samples: Array<Sample<Raw, Options>>
  /** Raw values that must hydrate to `undefined`, with a report. */
  bad: unknown[]
  /** Options for the bad cases. */
  badOptions?: Options
  /**
   * Set to `false` when the value is mutable (a typed array, or a class instance with writable
   * fields). The check then does not run.
   */
  frozen?: boolean
}

/**
 * The shared codec conformance suite. It adds one `test` for each rule: round trip, bad
 * input, `equals`, freeze, and JSON-safe raw. Call it at the top level of a test file.
 * With no samples, it adds only the bad input tests: the other rules read the samples, so
 * their tests would check nothing.
 */
export function conformance<Raw, Value, Options>(
  codec: Codec<Raw, Value, Options>,
  cases: ConformanceCases<Raw, Options>,
): void {
  const label = (s: Sample<Raw, Options>) => JSON.stringify(s.raw, bigintSafe)

  if (cases.samples.length > 0)
    test.each(cases.samples.map(s => [label(s), s] as const))(
      `${codec.name}: %s round trips to its canonical raw`,
      (_, sample) => {
        const value = codec.hydrate(sample.raw, sample.options)
        expect(value).not.toBeUndefined()
        expect(codec.isValue(value)).toBe(true)
        const canonical = sample.canonical ?? sample.raw
        const out = codec.serialize(value as Value, sample.options)
        expect(out).toEqual(canonical)
        // The canonical form round trips to itself.
        const again = codec.hydrate(canonical, sample.options) as Value
        expect(codec.serialize(again, sample.options)).toEqual(canonical)
      },
    )

  if (cases.bad.length > 0)
    test.each(cases.bad.map(raw => [JSON.stringify(raw, bigintSafe), raw] as const))(
      `${codec.name}: bad raw %s hydrates to undefined with a report`,
      (_, raw) => {
        const report = vi.fn()
        onInvalid(report)
        try {
          expect(codec.hydrate(raw as Raw, cases.badOptions)).toBeUndefined()
          expect(report).toHaveBeenCalledTimes(1)
          expect(() => codec.parse?.(raw as Raw, cases.badOptions)).toThrow()
        } finally {
          onInvalid(undefined)
        }
      },
    )

  if (cases.samples.length === 0) return

  test(`${codec.name}: equals is reflexive and symmetric`, () => {
    for (const sample of cases.samples) {
      const a = codec.hydrate(sample.raw, sample.options) as Value
      const b = codec.hydrate(codec.serialize(a, sample.options), sample.options) as Value
      expect(codec.equals(a, a)).toBe(true)
      expect(codec.equals(a, b)).toBe(true)
      expect(codec.equals(b, a)).toBe(true)
    }
  })

  if (cases.frozen !== false) {
    test(`${codec.name}: values are immutable`, () => {
      for (const sample of cases.samples) {
        const value = codec.hydrate(sample.raw, sample.options)
        if (value === null || typeof value !== 'object') continue
        if (Array.isArray(value) || isPlain(value)) {
          expect(Object.isFrozen(value)).toBe(true)
          continue
        }
        // A class instance is immutable by its own contract: an assignment to a field or a
        // getter throws (strict mode), or does not change the serialized raw.
        const before = codec.serialize(value as Value, sample.options)
        for (const key of probeKeys(value)) {
          const fresh = codec.hydrate(sample.raw, sample.options) as Record<string, unknown>
          try {
            fresh[key] = 7
          } catch {
            continue
          }
          expect(codec.serialize(fresh as Value, sample.options), `after .${key} = 7`).toEqual(
            before,
          )
        }
      }
    })
  }

  test(`${codec.name}: serialized raw is JSON-safe and survives structuredClone`, () => {
    for (const sample of cases.samples) {
      const raw = codec.serialize(
        codec.hydrate(sample.raw, sample.options) as Value,
        sample.options,
      )
      expect(JSON.parse(JSON.stringify(raw))).toEqual(raw)
      expect(structuredClone(raw)).toEqual(raw)
    }
  })
}

function bigintSafe(_key: string, value: unknown): unknown {
  return typeof value === 'bigint' ? `${value}n` : value
}

function isPlain(value: object): boolean {
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

// The own enumerable keys, and each getter of the prototype chain.
function probeKeys(value: object): string[] {
  const keys = new Set(Object.keys(value))
  for (
    let proto: unknown = Object.getPrototypeOf(value);
    proto !== null && proto !== Object.prototype;
    proto = Object.getPrototypeOf(proto)
  ) {
    const descriptors = Object.getOwnPropertyDescriptors(proto)
    for (const [key, descriptor] of Object.entries(descriptors)) if (descriptor.get) keys.add(key)
  }
  return [...keys]
}
