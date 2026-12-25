import { describe, expect, test } from 'vitest'

import type { Target } from '../src/config.js'
import { generate } from '../src/generate.js'
import { fixture } from './helpers.js'

const CASES = [
  { name: 'rest', file: 'orders.openapi.yaml' },
  { name: 'jsonapi', file: 'orders.jsonapi.yaml' },
  { name: 'jsonapi-legacy', file: 'orders.jsonapi.yaml', door: 'legacy' },
  { name: 'graphql', file: 'orders.graphql' },
  {
    name: 'rest-mocks-legacy',
    file: 'orders.openapi.yaml',
    decorators: 'legacy',
    targets: ['harnessed'],
  },
  { name: 'json-schema', file: 'order.schema.json' },
  { name: 'json-schema-draft07', file: 'customer.draft07.schema.json' },
  { name: 'json-schema-files', file: 'graph/order.schema.json' },
  { name: 'catalog-rest', file: 'catalog.openapi.yaml' },
  { name: 'catalog-jsonapi', file: 'catalog.jsonapi.yaml' },
  { name: 'catalog-graphql', file: 'catalog.graphql' },
  { name: 'forms', file: 'forms.openapi.yaml', targets: ['formwright-forms'] },
  { name: 'forms-json-schema', file: 'order.schema.json', targets: ['formwright-forms'] },
] as const satisfies ReadonlyArray<{
  name: string
  file: string
  door?: 'legacy'
  decorators?: 'legacy'
  targets?: readonly [Target]
}>

const SCALARS = { DateTime: 'datetime', Money: { name: 'money', options: { wire: 'decimal' } } }

describe.each(CASES)('the $name golden output', ({ name, file, ...rest }) => {
  test('each file matches the checked-in golden file', async () => {
    const files = await generate(
      {
        source: { path: file },
        dates: '@millwork-ts/temporal',
        scalars: SCALARS,
        ...('door' in rest ? { door: rest.door } : {}),
        ...('decorators' in rest ? { decorators: rest.decorators } : {}),
        ...('targets' in rest ? { targets: [...rest.targets] } : {}),
      },
      { read: fixture, warn: () => {} },
    )
    expect([...files.keys()].length).toBeGreaterThan(0)
    for (const [path, text] of files) {
      await expect(text).toMatchFileSnapshot(`./golden/${name}/${path}`)
    }
  })
})
