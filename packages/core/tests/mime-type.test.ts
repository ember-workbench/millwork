import { expect, test } from 'vitest'

import { mimeType } from '../src/index.js'
import { conformance } from './conformance.js'

test('mime-type splits type, subtype and parameters', () => {
  expect(mimeType.hydrate('Text/HTML; Charset=utf-8')).toEqual({
    type: 'text',
    subtype: 'html',
    parameters: { charset: 'utf-8' },
  })
  expect(mimeType.hydrate('multipart/form-data; boundary="a;b"')?.parameters).toEqual({
    boundary: 'a;b',
  })
})

conformance(mimeType, {
  samples: [
    { raw: 'application/json' },
    { raw: 'text/html; charset=utf-8' },
    { raw: 'TEXT/plain;charset=utf-8', canonical: 'text/plain; charset=utf-8' },
    { raw: 'multipart/form-data; boundary="a b"' },
  ],
  bad: ['text', 'text/', '/html', 'text/html; charset', 'a b/c', 42],
})

test('mime-type keeps a parameter with the name __proto__', () => {
  const value = mimeType.hydrate('text/html; __proto__=x; a=b')
  expect(mimeType.serialize(value)).toBe('text/html; __proto__=x; a=b')
})

test('mime-type reads and writes a backslash in quotes', () => {
  const value = mimeType.hydrate('a/b; c="d\\"e\\\\"')
  expect(value?.parameters).toEqual({ c: 'd"e\\' })
  expect(mimeType.serialize(value)).toBe('a/b; c="d\\"e\\\\"')
})
