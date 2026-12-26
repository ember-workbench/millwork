// The default map from a contract scalar to a Millwork codec (plan §3.4).
import is from '@sindresorhus/is'

import type { CodecRef } from './ir.js'

/** The codec names that a date package (`@millwork-ts/temporal` and the others) registers. */
export const DATE_CODECS: ReadonlySet<string> = new Set(['date', 'datetime', 'time', 'duration'])

const FORMATS: Readonly<Record<string, CodecRef>> = {
  'date-time': { name: 'datetime' },
  date: { name: 'date' },
  time: { name: 'time' },
  duration: { name: 'duration' },
  uuid: { name: 'uuid' },
  email: { name: 'email' },
  uri: { name: 'url' },
  url: { name: 'url' },
  decimal: { name: 'decimal' },
}

/** The formats that a Formwright form checks, and that refuse an empty text. */
export const FULL_FORMATS: ReadonlySet<unknown> = new Set([
  'date',
  'date-time',
  'duration',
  'email',
  'hostname',
  'ipv4',
  'ipv6',
  'relative-json-pointer',
  'time',
  'uri',
  'uuid',
])

/** Each `format` that a Formwright form checks. */
export const CHECKED_FORMATS: ReadonlySet<unknown> = new Set([
  ...FULL_FORMATS,
  'json-pointer',
  'regex',
  'uri-reference',
  'uri-template',
])

/** The codec of a JSON Schema `string`/`integer` with a `format`, or `undefined`. */
export function codecForFormat(type: string, format: string | undefined): CodecRef | undefined {
  if (is.undefined(format)) return undefined
  if (format === 'int64' && type === 'string') return { name: 'bigint' }
  if (type !== 'string') return undefined
  return Object.hasOwn(FORMATS, format) ? FORMATS[format] : undefined
}

/**
 * The money pattern: an object with exactly `amount` and `currency`. The amount type picks the
 * wire: a string or a number is `'decimal'`, an integer is `'minor'`.
 */
export function moneyPattern(properties: Record<string, { type?: unknown }>): CodecRef | undefined {
  const names = Object.keys(properties).sort()
  if (names.length !== 2 || names[0] !== 'amount' || names[1] !== 'currency') return undefined
  const amount = properties['amount']?.type
  return { name: 'money', options: { wire: amount === 'integer' ? 'minor' : 'decimal' } }
}
