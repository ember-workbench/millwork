// Literals for a file that Prettier cannot format: a .gts file, when the app has no plugin for it.
import is from '@sindresorhus/is'

import { key } from '../names.js'
import { literal } from './source.js'

const WIDTH = 100

/** A piece of source in a literal: the name of a constant, for example. */
export class Code {
  constructor(readonly text: string) {}
}

/** The literal on one line. */
function flat(value: unknown): string {
  if (value instanceof Code) return value.text
  if (is.array(value)) return `[${value.map(flat).join(', ')}]`
  if (!is.plainObject(value)) return literal(value)
  const entries = Object.entries(value).map(([name, child]) => `${key(name)}: ${flat(child)}`)
  return entries.length === 0 ? '{}' : `{ ${entries.join(', ')} }`
}

/**
 * A literal of JSON values and `Code`. It is on one line when it fits after `used` columns, else
 * each entry has its own line. `indent` is the indent of the line that it starts on.
 */
export function pretty(value: unknown, indent = '', used = indent.length): string {
  const line = flat(value)
  // One column stays free for the comma.
  if (used + line.length < WIDTH) return line
  const inner = `${indent}  `
  if (is.array(value) && value.length > 0) {
    return `[\n${value.map(child => `${inner}${pretty(child, inner)},\n`).join('')}${indent}]`
  }
  if (!is.plainObject(value) || Object.keys(value).length === 0) return line
  const entries = Object.entries(value).map(([name, child]) => {
    const head = `${inner}${key(name)}: `
    return `${head}${pretty(child, inner, head.length)},\n`
  })
  return `{\n${entries.join('')}${indent}}`
}

const ENTITIES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '"': '&quot;',
  '<': '&lt;',
  '>': '&gt;',
  '{': '&#123;',
  '}': '&#125;',
  '\\': '&#92;',
}

/** Contract text as the value of a template attribute, on one line. */
export function attribute(text: string): string {
  const line = text.trim().replace(/\s+/g, ' ')
  return `"${line.replace(/[&"<>{}\\]/g, char => ENTITIES[char]!)}"`
}

/** A template tag: on one line when it fits, else each argument has its own line. */
export function tag(indent: string, open: string, args: readonly string[], end: string): string[] {
  const line = `${indent}<${[open, ...args].join(' ')}${end === '/>' ? ' />' : end}`
  if (line.length <= WIDTH) return [line]
  return [`${indent}<${open}`, ...args.map(arg => `${indent}  ${arg}`), `${indent}${end.trim()}`]
}
