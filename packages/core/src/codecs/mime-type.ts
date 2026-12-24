import is from '@sindresorhus/is'

import { defineCodec } from '../codec.js'
import { fail } from '../internal.js'

/** A media type. Type, subtype and parameter names are lower case. The value is a frozen plain object. */
export interface MimeType {
  readonly type: string
  readonly subtype: string
  readonly parameters: Readonly<Record<string, string>>
}

const TOKEN = /^[!#$%&'*+.^_`|~\w-]+$/
const PARAMETER = /^;\s*([!#$%&'*+.^_`|~\w-]+)=("(?:[^"\\]|\\.)*"|[!#$%&'*+.^_`|~\w-]+)\s*/

/** The `mime-type` codec: `"text/html; charset=utf-8"` to a `MimeType`. */
export const mimeType = defineCodec<string, MimeType>({
  name: 'mime-type',
  isValue: (input): input is MimeType =>
    is.plainObject(input) &&
    is.string(input['type']) &&
    is.string(input['subtype']) &&
    is.plainObject(input['parameters']),
  equals: (a, b) => format(a) === format(b),
  parse(raw) {
    if (!is.string(raw)) fail('mime-type: not a string')
    const [, type = '', subtype = '', rest = ''] = /^([^/;\s]+)\/([^;\s]+)\s*(.*)$/.exec(raw) ?? []
    if (!TOKEN.test(type) || !TOKEN.test(subtype)) fail('mime-type: not type/subtype')
    return {
      type: type.toLowerCase(),
      subtype: subtype.toLowerCase(),
      parameters: parseParameters(rest),
    }
  },
  format,
})

function parseParameters(rest: string): Record<string, string> {
  // A Map, because `object[name] = value` drops the name `__proto__`.
  const parameters = new Map<string, string>()
  let tail = rest
  while (tail !== '') {
    const [whole, name = '', value = ''] = PARAMETER.exec(tail) ?? fail('mime-type: bad parameter')
    parameters.set(name.toLowerCase(), unquote(value))
    tail = tail.slice(whole.length)
  }
  return Object.fromEntries(parameters)
}

function unquote(value: string): string {
  return value.startsWith('"') ? value.slice(1, -1).replace(/\\(.)/g, '$1') : value
}

function format({ type, subtype, parameters }: MimeType): string {
  const params = Object.entries(parameters).map(
    ([name, value]) =>
      `; ${name}=${TOKEN.test(value) ? value : `"${value.replace(/["\\]/g, '\\$&')}"`}`,
  )
  return `${type}/${subtype}${params.join('')}`
}
