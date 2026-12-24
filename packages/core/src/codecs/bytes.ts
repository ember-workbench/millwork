import is from '@sindresorhus/is'

import { defineCodec } from '../codec.js'
import { fail } from '../internal.js'

/** Options of the `bytes` codec. */
export interface BytesOptions {
  /** The text encoding on the wire. The default is `'base64'`. */
  encoding?: 'base64' | 'base64url' | 'hex'
}

// Linear checks: no nested groups, so no backtracking and no deep recursion on long input.
// `length % 4` checks the padding.
const BASE64 = /^[A-Za-z\d+/]*={0,2}$/
const BASE64URL = /^[A-Za-z\d_-]*={0,2}$/
const HEX = /^(?:[\da-fA-F]{2})*$/

// The TC39 base64 methods, where the runtime has them (not Node 22).
const native = Uint8Array as unknown as {
  fromBase64?: (text: string, options: { alphabet: 'base64' | 'base64url' }) => Uint8Array
}

function fromBase64(text: string, alphabet: 'base64' | 'base64url'): Uint8Array {
  if (native.fromBase64) return native.fromBase64(text, { alphabet })
  const plain = alphabet === 'base64url' ? text.replace(/-/g, '+').replace(/_/g, '/') : text
  return Uint8Array.from(atob(plain), char => char.charCodeAt(0))
}

function toBase64(value: Uint8Array, alphabet: 'base64' | 'base64url'): string {
  const own = value as Uint8Array & {
    toBase64?: (options: { alphabet: string; omitPadding: boolean }) => string
  }
  if (own.toBase64) return own.toBase64({ alphabet, omitPadding: alphabet === 'base64url' })
  const text = btoa(Array.from(value, byte => String.fromCharCode(byte)).join(''))
  return alphabet === 'base64url'
    ? text.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    : text
}

function parseHex(raw: string): Uint8Array {
  if (!HEX.test(raw)) fail('bytes: not hex')
  return Uint8Array.from(raw.match(/../g) ?? [], pair => Number.parseInt(pair, 16))
}

function parseBase64Url(raw: string): Uint8Array {
  // Padding is optional; when it is there, it must fill the last group of 4.
  const text = raw.endsWith('=') ? raw.slice(0, raw.indexOf('=')) : raw
  const padded = text.length !== raw.length
  if (!BASE64URL.test(raw) || text.length % 4 === 1 || (padded && raw.length % 4 !== 0)) {
    fail('bytes: not base64url')
  }
  return fromBase64(text, 'base64url')
}

/**
 * The `bytes` codec: base64, base64url or hex text to a `Uint8Array`. A typed array cannot be
 * frozen, so hydrate gives a new copy each time. Do not change it; set a new value.
 */
export const bytes = defineCodec<string, Uint8Array, BytesOptions | undefined>({
  name: 'bytes',
  isValue: (input): input is Uint8Array => is.uint8Array(input),
  equals: (a, b) => a.length === b.length && a.every((byte, i) => byte === b[i]),
  parse(raw, options) {
    if (!is.string(raw)) fail('bytes: not a string')
    switch (options?.encoding) {
      case 'hex':
        return parseHex(raw)
      case 'base64url':
        return parseBase64Url(raw)
      default:
        if (!BASE64.test(raw) || raw.length % 4 !== 0) fail('bytes: not base64')
        return fromBase64(raw, 'base64')
    }
  },
  format(value, options) {
    if (options?.encoding === 'hex') {
      return Array.from(value, byte => byte.toString(16).padStart(2, '0')).join('')
    }
    return toBase64(value, options?.encoding ?? 'base64')
  },
})
