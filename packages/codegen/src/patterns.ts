// The `pattern` of a contract as JavaScript reads it. A contract from another language can have a
// pattern that JavaScript cannot read, such as `(?i)^x` from Python.
import is from '@sindresorhus/is'

import { SCHEMA_LISTS, SCHEMA_MAPS, SCHEMA_ONE } from './read/keywords.js'

type Json = Readonly<Record<string, unknown>>

/** The regular expression of a pattern, or `undefined` when JavaScript cannot read it. */
export function readPattern(pattern: string): RegExp | undefined {
  try {
    return new RegExp(pattern, 'u')
  } catch {
    return undefined
  }
}

/** `true` for a pattern that JavaScript cannot read. A form with one stops at each submit. */
export const isUnreadable = (pattern: unknown): pattern is string =>
  is.string(pattern) && !readPattern(pattern)

/**
 * A JSON Schema with no pattern that JavaScript cannot read. `lose` gets the name of the property
 * that has such a pattern.
 */
export function withReadable(schema: Json, name: string, lose: (name: string) => void): Json {
  const one = (child: unknown, inner = name): unknown =>
    is.plainObject(child) ? withReadable(child as Json, inner, lose) : child
  const read = (keyword: string, value: unknown): unknown => {
    if (SCHEMA_MAPS.includes(keyword) && is.plainObject(value)) {
      const children = Object.entries(value)
      return Object.fromEntries(children.map(([key, child]) => [key, one(child, key)]))
    }
    if (SCHEMA_LISTS.includes(keyword) && is.array(value)) return value.map(child => one(child))
    return SCHEMA_ONE.includes(keyword) ? one(value) : value
  }
  if (isUnreadable(schema['pattern'])) lose(name)
  const entries = Object.entries(schema).filter(
    ([keyword, value]) => keyword !== 'pattern' || !isUnreadable(value),
  )
  return Object.fromEntries(entries.map(([keyword, value]) => [keyword, read(keyword, value)]))
}
