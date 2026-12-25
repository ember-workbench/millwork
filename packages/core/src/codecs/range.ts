import is from '@sindresorhus/is'

import { defineCodec, parseWith, type Codec } from '../codec.js'
import { fail } from '../internal.js'

/** The bounds of a range: `[` and `]` include the end point; `(` and `)` do not. */
export type Bounds = '[)' | '[]' | '(]' | '()'

/** A range of values. `null` is an unbounded side. The value is a frozen plain object. */
export interface Range<V> {
  readonly start: V | null
  readonly end: V | null
  readonly bounds: Bounds
  readonly empty: boolean
}

/** Options of a `rangeOf` codec. */
export interface RangeOptions<O> {
  /**
   * The wire form on serialize. The default is `'object'` (`{ start, end }`). The others are
   * `'tuple'` (`[a, b]`), `'iso'` (`"a/b"`, `..` is unbounded) and `'postgres'` (`"[a,b)"`).
   * All forms are read, whatever this option is.
   */
  wire?: 'object' | 'tuple' | 'iso' | 'postgres'
  /** The bounds of the forms that have no bounds of their own. The default is `'[)'`. */
  bounds?: Bounds
  /** Options for the inner codec. */
  of?: O
}

/** The raw forms of a `rangeOf` codec. */
export type RangeRaw<R> = { start: R | null; end: R | null } | [R | null, R | null] | string

const BOUNDS = new Set<string>(['[)', '[]', '(]', '()'])

/**
 * Makes a codec for a range of an inner codec's values. In the `'iso'` and `'postgres'` forms,
 * each end point is a string, so the inner codec must read a string raw.
 */
export function rangeOf<R, V, O>(
  inner: Codec<R, V, O>,
): Codec<RangeRaw<R>, Range<V>, RangeOptions<O> | undefined> {
  const point = (raw: unknown, options: RangeOptions<O> | undefined): V | null =>
    is.nullOrUndefined(raw) || raw === '' || raw === '..'
      ? null
      : parseWith(inner, raw as R, options?.of)
  const write = (value: V | null, options: RangeOptions<O> | undefined): R | null =>
    is.null(value) ? null : inner.serialize(value, options?.of)
  const same = (a: V | null, b: V | null) =>
    is.null(a) || is.null(b) ? a === b : inner.equals(a, b)

  return defineCodec<RangeRaw<R>, Range<V>, RangeOptions<O> | undefined>({
    name: `range:${inner.name}`,
    isValue: (input): input is Range<V> =>
      is.plainObject(input) &&
      is.boolean(input['empty']) &&
      BOUNDS.has(String(input['bounds'])) &&
      [input['start'], input['end']].every(end => is.null(end) || inner.isValue(end)),
    equals: (a, b) =>
      a.empty || b.empty
        ? a.empty === b.empty
        : a.bounds === b.bounds && same(a.start, b.start) && same(a.end, b.end),
    parse(raw, options) {
      if (raw === 'empty') return { start: null, end: null, bounds: '()', empty: true }
      const { start, end, bounds } = ends(raw)
      return {
        start: point(start, options),
        end: point(end, options),
        bounds: bounds ?? options?.bounds ?? '[)',
        empty: false,
      }
    },
    format(value, options) {
      const wire = options?.wire ?? 'object'
      const start = write(value.start, options)
      const end = write(value.end, options)
      if (wire === 'postgres') return writePostgres(value, start, end)
      checkForm(value, wire, options?.bounds ?? '[)')
      if (wire === 'tuple') return [start, end]
      if (wire === 'iso') return `${start ?? '..'}/${end ?? '..'}`
      return { start, end }
    },
  })
}

/** The raw ends of a range. Only the Postgres form has bounds. */
interface Ends {
  start?: unknown
  end?: unknown
  bounds?: Bounds
}

// Splits a raw range of any form.
function ends(raw: unknown): Ends {
  if (is.string(raw)) {
    return /^[[(]/.test(raw) ? parsePostgres(raw) : pair(raw.split('/'), 'an ISO interval')
  }
  if (is.array(raw)) return pair(raw, 'a pair')
  if (!is.plainObject(raw)) fail('range: not a range')
  const { start, end } = raw as Record<string, unknown>
  return { start, end }
}

function pair(parts: unknown[], form: string): Ends {
  if (parts.length !== 2) fail(`range: not ${form}`)
  const [start, end] = parts
  return { start, end }
}

// Throws when a form that has no bounds cannot hold the range.
function checkForm(value: Range<unknown>, wire: string, bounds: Bounds): void {
  if (value.empty) throw new RangeError(`range: the ${wire} form cannot hold an empty range`)
  if (value.bounds !== bounds) {
    throw new RangeError(`range: the ${wire} form has bounds ${bounds}, not ${value.bounds}`)
  }
}

function writePostgres(value: Range<unknown>, start: unknown, end: unknown): string {
  if (value.empty) return 'empty'
  return `${value.bounds[0]}${quote(start)},${quote(end)}${value.bounds[1]}`
}

// Reads a Postgres range literal such as `[a,b)` or `("x,y",]`.
function parsePostgres(text: string): Ends {
  const upper = text.at(-1)
  if (upper !== ']' && upper !== ')') fail('range: no upper bound')
  const values = splitLiteral(text.slice(1, -1))
  if (values?.length !== 2) fail('range: not a Postgres range literal')
  return { start: values[0], end: values[1], bounds: `${text[0]}${upper}` as Bounds }
}

// Splits at each comma that is not in quotes. An end with no text is `undefined`. It gives
// `undefined` when a quote does not close.
function splitLiteral(body: string): Array<string | undefined> | undefined {
  const values: Array<string | undefined> = [undefined]
  const add = (text: string) => values.push((values.pop() ?? '') + text)
  for (let i = 0; i < body.length; i++) {
    const char = body[i] as string
    if (char === ',') values.push(undefined)
    else if (char === '"') {
      const quoted = readQuoted(body, i + 1)
      if (!quoted) return undefined
      add(quoted.text)
      i = quoted.close
    } else add(char)
  }
  return values
}

// Reads quoted text from `at` to the quote that closes it. `\\x` is `x`, and `""` is one quote.
function readQuoted(body: string, at: number): { text: string; close: number } | undefined {
  let text = ''
  for (let i = at; i < body.length; i++) {
    const char = body[i] as string
    const doubled = char === '"' && body[i + 1] === '"'
    if (char === '"' && !doubled) return { text, close: i }
    if (doubled || char === '\\') text += body[++i] ?? ''
    else text += char
  }
  return undefined
}

function quote(raw: unknown): string {
  if (is.null(raw)) return ''
  const text = String(raw)
  return /^[^"\\,()[\]\s]+$/.test(text) ? text : `"${text.replace(/["\\]/g, '\\$&')}"`
}
