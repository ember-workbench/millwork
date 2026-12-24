// Sample strings for factories: a value that a simple pattern or length rule accepts.
import type { Rules } from './ir.js'

const CLASSES: Readonly<Record<string, string>> = { d: '0', w: 'a', s: ' ' }

/** The first character of a class body such as `a-z0-9-`. */
function firstOfClass(body: string): string | undefined {
  if (body.startsWith('^')) return undefined
  if (body.startsWith('\\')) return CLASSES[body[1]!]
  return body[0]
}

/**
 * The shortest string that a simple pattern accepts: literal characters, `\d`, `\w`, character
 * classes and the quantifiers `?`, `*`, `+`, `{n}` and `{n,m}`. It gives `undefined` for groups,
 * alternation and other forms.
 */
function fromPattern(pattern: string): string | undefined {
  let source = pattern
  if (source.startsWith('^')) source = source.slice(1)
  if (source.endsWith('$')) source = source.slice(0, -1)
  let out = ''
  let i = 0
  while (i < source.length) {
    let unit: string | undefined
    const char = source[i]!
    if (char === '[') {
      const end = source.indexOf(']', i + 1)
      if (end === -1) return undefined
      unit = firstOfClass(source.slice(i + 1, end))
      i = end + 1
    } else if (char === '\\') {
      const next = source[i + 1]!
      unit = CLASSES[next] ?? (/[A-Za-z0-9]/.test(next) ? undefined : next)
      i += 2
    } else if ('()|.'.includes(char)) {
      return undefined
    } else {
      unit = char
      i += 1
    }
    if (unit === undefined) return undefined
    let count = 1
    const quantifier = source[i]
    if (quantifier === '?' || quantifier === '*') {
      count = 0
      i += 1
    } else if (quantifier === '+') {
      i += 1
    } else if (quantifier === '{') {
      const end = source.indexOf('}', i)
      const min = Number(source.slice(i + 1, end).split(',')[0])
      if (end === -1 || Number.isNaN(min)) return undefined
      count = min
      i = end + 1
    }
    out += unit.repeat(count)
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

/**
 * A number that the rules of a field accept. When nothing here fits, it gives the first number,
 * and the check of the mocks shows the problem.
 */
export function sampleNumber(rules: Rules, integer: boolean): number {
  const first = firstNumber(rules)
  const step = rules.multipleOf ?? (integer ? 1 : undefined)
  const low = rules.minimum ?? rules.exclusiveMinimum ?? first
  const high = rules.maximum ?? rules.exclusiveMaximum ?? first
  const onStep = (value: number) =>
    step === undefined || near(value / step, Math.round(value / step))
  // A multiple of the step, with no float noise: 3 * 0.1 is 0.3.
  const multiple = (count: number) => Number((count * (step ?? 1)).toPrecision(12))
  const candidates = [
    first,
    ...(step === undefined ? [(low + high) / 2] : []),
    multiple(Math.ceil(first / (step ?? 1))),
    multiple(Math.floor(first / (step ?? 1))),
  ]
  return candidates.find(value => inRange(value, rules) && onStep(value)) ?? first
}
