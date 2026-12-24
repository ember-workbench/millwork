// Sample strings for factories: a value that a simple pattern or length rule accepts.
import type { Rules } from './ir.js'

const CLASSES: Readonly<Record<string, string>> = { d: '0', w: 'a', s: ' ' }

/** The first character of a class body such as `a-z0-9-`. */
function firstOfClass(body: string): string | undefined {
  if (body.startsWith('^')) return undefined
  if (body.startsWith('\\')) return CLASSES[body[1]!]
  return body[0]
}

/** One part of a pattern: its text, and the index after it. `text` is `undefined` when it is not simple. */
interface Part {
  readonly text: string | undefined
  readonly next: number
}

/** The character that an escape such as `\d` or `\.` accepts. */
function escaped(char: string): string | undefined {
  return CLASSES[char] ?? (/[A-Za-z0-9]/.test(char) ? undefined : char)
}

/** One character of the pattern: a literal, an escape or a class. */
function readUnit(source: string, at: number): Part {
  const char = source[at]!
  if (char === '\\') return { text: escaped(source[at + 1]!), next: at + 2 }
  if (char !== '[') return { text: '()|.'.includes(char) ? undefined : char, next: at + 1 }
  const end = source.indexOf(']', at + 1)
  return { text: end === -1 ? undefined : firstOfClass(source.slice(at + 1, end)), next: end + 1 }
}

/** The least count of a quantifier, and the index after it. `NaN` is a count that is not valid. */
function readCount(source: string, at: number): { count: number; next: number } {
  const quantifier = source[at]
  if (quantifier === '?' || quantifier === '*') return { count: 0, next: at + 1 }
  if (quantifier === '+') return { count: 1, next: at + 1 }
  if (quantifier !== '{') return { count: 1, next: at }
  const end = source.indexOf('}', at)
  const count = end === -1 ? Number.NaN : Number(source.slice(at + 1, end).split(',')[0])
  return { count, next: end + 1 }
}

/**
 * The shortest string that a simple pattern accepts: literal characters, `\d`, `\w`, character
 * classes and the quantifiers `?`, `*`, `+`, `{n}` and `{n,m}`. It gives `undefined` for groups,
 * alternation and other forms.
 */
function fromPattern(pattern: string): string | undefined {
  const start = pattern.startsWith('^') ? 1 : 0
  const source = pattern.slice(start, pattern.endsWith('$') ? -1 : undefined)
  let out = ''
  let at = 0
  while (at < source.length) {
    const unit = readUnit(source, at)
    if (unit.text === undefined) return undefined
    const { count, next } = readCount(source, unit.next)
    if (Number.isNaN(count)) return undefined
    out += unit.text.repeat(count)
    at = next
  }
  return out
}

/** The field name, made longer or shorter for the length rules. */
function fromName(name: string, { minLength = 0, maxLength }: Rules): string {
  return name.padEnd(minLength, 'x').slice(0, maxLength)
}

/** `true` when a string matches the pattern and the length rules. */
function fits(sample: string, pattern: RegExp, { minLength = 0, maxLength }: Rules): boolean {
  if (sample.length < minLength || sample.length > (maxLength ?? Infinity)) return false
  return pattern.test(sample)
}

/** The pattern as a regular expression, or `undefined` when it is not valid. */
function regexOf(pattern: string): RegExp | undefined {
  try {
    return new RegExp(pattern)
  } catch {
    return undefined
  }
}

/**
 * A sample string for a field: from its pattern, else its name fitted to the length rules. It
 * gives `undefined` when no sample matches the pattern.
 */
export function sampleString(name: string, rules: Rules): string | undefined {
  const named = fromName(name, rules)
  if (rules.pattern === undefined) return named
  const pattern = regexOf(rules.pattern)
  return [fromPattern(rules.pattern), named].find(
    sample => sample !== undefined && pattern !== undefined && fits(sample, pattern, rules),
  )
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-9

/** `true` when a number obeys each limit. */
function inRange(value: number, rules: Rules): boolean {
  return (
    value >= (rules.minimum ?? -Infinity) &&
    value <= (rules.maximum ?? Infinity) &&
    value > (rules.exclusiveMinimum ?? -Infinity) &&
    value < (rules.exclusiveMaximum ?? Infinity)
  )
}

/** The first number that a field can have, before the check of all its rules. */
function firstNumber(rules: Rules): number {
  const step = rules.multipleOf ?? 1
  if (rules.minimum !== undefined) return rules.minimum
  if (rules.exclusiveMinimum !== undefined) return rules.exclusiveMinimum + step
  if (rules.maximum !== undefined && rules.maximum < 1) return rules.maximum
  if (rules.exclusiveMaximum !== undefined && rules.exclusiveMaximum <= 1) {
    return rules.exclusiveMaximum - step
  }
  return 1
}

/** The multiples of a step above and below a number, with no float noise: 3 * 0.1 is 0.3. */
function multiplesNear(value: number, step: number): number[] {
  const count = value / step
  return [Math.ceil(count), Math.floor(count)].map(n => Number((n * step).toPrecision(12)))
}

/** The middle of the range, for a number with no step. */
function middle(first: number, rules: Rules): number {
  const low = rules.minimum ?? rules.exclusiveMinimum ?? first
  const high = rules.maximum ?? rules.exclusiveMaximum ?? first
  return (low + high) / 2
}

/**
 * A number that the rules of a field accept. When nothing here fits, it gives the first number,
 * and the check of the mocks shows the problem.
 */
export function sampleNumber(rules: Rules, integer: boolean): number {
  const first = firstNumber(rules)
  const step = rules.multipleOf ?? (integer ? 1 : undefined)
  const onStep = (value: number) =>
    step === undefined || near(value / step, Math.round(value / step))
  const candidates = [
    first,
    ...(step === undefined ? [middle(first, rules)] : []),
    ...multiplesNear(first, step ?? 1),
  ]
  return candidates.find(value => inRange(value, rules) && onStep(value)) ?? first
}
