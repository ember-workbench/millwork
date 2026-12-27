// Contracts with a type that holds itself: through a named list, a named value that can be `null`,
// or an object with no name. They are valid, so they give each target its output.
import { transform } from 'esbuild'
import { describe, expect, test } from 'vitest'

import { ALL_TARGETS, type Target } from '../src/config.js'
import { generate, readContract } from '../src/generate.js'

type Json = Record<string, unknown>

const text = { type: 'string' }
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
const object = (properties: Json, more: Json = {}) => ({ type: 'object', properties, ...more })
const listOf = (items: Json) => ({ type: 'array', items })
const orNull = (schema: Json) => ({ anyOf: [schema, { type: 'null' }] })

/** Each order of some items. */
const ordersOf = <T>(items: readonly T[]): T[][] =>
  items.length < 2
    ? [[...items]]
    : items.flatMap((item, i) =>
        ordersOf(items.filter((_, n) => n !== i)).map(rest => [item, ...rest]),
      )

/** The two kinds of contract with the same schemas. `Article` is the body, or the root. */
const documents: Record<string, (schemas: Json) => Json> = {
  'api.json': schemas => ({
    openapi: '3.1.0',
    info: { title: 't' },
    paths: {
      '/articles': {
        post: {
          operationId: 'create',
          requestBody: { content: { 'application/json': { schema: ref('Article') } } },
          responses: { 200: { content: { 'application/json': { schema: ref('Article') } } } },
        },
      },
    },
    components: { schemas },
  }),
  'api.schema.json': schemas => ({
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    ...ref('Article'),
    $defs: schemas,
  }),
}

/** The contract as text, for a path. */
function contract(path: string, names: readonly string[], schemas: Json): string {
  const ordered = Object.fromEntries(names.map(name => [name, schemas[name]]))
  const document = JSON.stringify(documents[path]!(ordered))
  return path === 'api.json' ? document : document.replaceAll('#/components/schemas/', '#/$defs/')
}

const list = (name: string) => ({ kind: 'array', of: { kind: 'ref', name } })
const shapes: Record<string, { schemas: Json; type: string; field: string; is: unknown }> = {
  'a named list': {
    schemas: {
      Article: object({ comments: ref('Comments') }),
      Comments: listOf(ref('Comment')),
      Comment: object({ text, replies: ref('Comments') }),
    },
    type: 'Comment',
    field: 'replies',
    is: list('Comment'),
  },
  'a named value that can be null': {
    schemas: {
      Article: object({ first: ref('MaybeNode') }),
      MaybeNode: orNull(ref('Node')),
      Node: object({ text, next: ref('MaybeNode') }),
    },
    type: 'Node',
    field: 'next',
    is: { kind: 'ref', name: 'Node' },
  },
  'an allOf in the object': {
    schemas: {
      Article: object({ comments: ref('Comments') }),
      Comments: listOf(ref('Comment')),
      Comment: { allOf: [object({ text }), object({ replies: ref('Comments') })] },
    },
    type: 'Comment',
    field: 'replies',
    is: list('Comment'),
  },
  'a place in itself': {
    schemas: {
      Article: object({ comments: ref('Tree/properties/top') }),
      Tree: object({ top: object({ text, next: ref('Tree/properties/top') }) }),
    },
    type: 'ArticleComments',
    field: 'next',
    is: { kind: 'ref', name: 'ArticleComments' },
  },
  'an object with no name in the list': {
    schemas: {
      Article: object({ comments: ref('Comments') }),
      Comments: listOf(object({ text, replies: ref('Comments') }, { title: 'Comment' })),
    },
    type: 'Comment',
    field: 'replies',
    is: list('Comment'),
  },
}

const cases = Object.entries(shapes).flatMap(([name, shape]) =>
  Object.keys(documents).map(path => [name, path, shape] as const),
)

describe.each(cases)('a type that holds itself through %s, %s', (_, path, shape) => {
  const { schemas, type, field, is } = shape

  test('the type is the same for each order of the schemas', async () => {
    for (const names of ordersOf(Object.keys(schemas))) {
      const read = () => contract(path, names, schemas)
      const { types } = await readContract({ source: { path } }, { read })
      const found = types.get(type)
      const fields = found?.kind === 'object' ? found.fields : []
      expect(fields.find(({ name }) => name === field)?.type, names.join()).toEqual(is)
    }
  })

  test.each<Target>([...ALL_TARGETS, 'formwright-forms'])('%s gives its files', async target => {
    for (const names of ordersOf(Object.keys(schemas))) {
      const files = await generate(
        { source: { path }, targets: [target], dates: 'd' },
        { read: () => contract(path, names, schemas), format: source => source, warn: () => {} },
      )
      expect(files.size, names.join()).toBeGreaterThan(0)
      for (const [name, source] of files) {
        if (name.endsWith('.ts')) await transform(source, { loader: 'ts' })
      }
    }
  })
})

test('a place that a named object leads back to has a type for each name, as before', async () => {
  const schemas = {
    Article: object({ first: ref('Node/properties/top') }),
    Person: object({ node: ref('Node/properties/top') }),
    Node: object({ top: object({ text, owner: ref('Person') }) }),
  }
  const read = () => contract('api.json', Object.keys(schemas), schemas)
  const { types } = await readContract({ source: { path: 'api.json' } }, { read })
  const names = ['ArticleFirst', 'PersonNode', 'Person', 'Article', 'NodeTop', 'Node']
  expect([...types.keys()].sort()).toEqual(names.sort())
  const person = types.get('Person')
  expect(person?.kind === 'object' && person.fields[0]?.type).toEqual({
    kind: 'ref',
    name: 'PersonNode',
  })
})

test('a part with many lists in each other is read one time', async () => {
  const deep = (level: number): Json =>
    level === 0 ? text : orNull(listOf(object({ [`l${level}`]: deep(level - 1) })))
  const then = { properties: { more: deep(24) } }
  const schemas = { Article: object({ text }, { if: { required: ['text'] }, then }) }
  const files = await generate(
    { source: { path: 'api.json' }, targets: ['formwright-forms'] },
    {
      read: () => contract('api.json', Object.keys(schemas), schemas),
      format: source => source,
      warn: () => {},
    },
  )
  expect(files.get('forms.gts')).toContain('l24: {')
})

test.each<[string, Json, number]>([
  ['a list', ref('List'), 1],
  ['a list or null', orNull(ref('List')), 1],
  ['a rule next to the $ref', { ...ref('List'), items: { minProperties: 1 } }, 1],
])('a part with logic that holds itself through %s has an end', async (_, more, levels) => {
  const schemas = {
    Article: object({ text }, { if: { required: ['text'] }, then: { properties: { more } } }),
    List: listOf(object({ text, inner: orNull(ref('List')) })),
  }
  const files = await generate(
    { source: { path: 'api.json' }, targets: ['formwright-forms'] },
    {
      read: () => contract('api.json', Object.keys(schemas), schemas),
      format: source => source,
      warn: () => {},
    },
  )
  const source = files.get('forms.gts')!
  expect(source).toContain('more: {')
  expect(source.split('inner: ')).toHaveLength(levels + 1)
})

test('an allOf that holds itself through a property adds nothing', async () => {
  const schemas = {
    Article: object({ a: ref('Part') }),
    Part: { allOf: [ref('Box/properties/part'), object({ text })] },
    Box: object({ part: ref('Part') }),
  }
  for (const target of [...ALL_TARGETS, 'formwright-forms'] as const) {
    const files = await generate(
      { source: { path: 'api.json' }, targets: [target], dates: 'd' },
      {
        read: () => contract('api.json', Object.keys(schemas), schemas),
        format: source => source,
        warn: () => {},
      },
    )
    expect(files.size, target).toBeGreaterThan(0)
  }
})
