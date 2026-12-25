// The formwright-forms target: one Glimmer form for each input type of the contract.
import { describe, expect, test } from 'vitest'

import { ALL_TARGETS, type Config } from '../src/config.js'
import { generate, readContract } from '../src/generate.js'
import type { ObjectType } from '../src/ir.js'
import { fixture } from './helpers.js'

const RAW = (text: string) => text

/** The forms module of a contract, and the warnings of the run. */
async function forms(document: unknown, config: Partial<Config> = {}) {
  const warnings: string[] = []
  const files = await generate(
    { source: { path: 'api.json' }, targets: ['formwright-forms'], ...config },
    {
      read: () => (typeof document === 'string' ? document : JSON.stringify(document)),
      warn: message => warnings.push(message),
      format: RAW,
    },
  )
  return { text: files.get('forms.gts') ?? '', files, warnings }
}

/** An OpenAPI contract with one request body. */
function api(schemas: Record<string, unknown>, body: unknown = { $ref: '#/components/schemas/A' }) {
  return {
    openapi: '3.1.0',
    info: { title: 'T' },
    paths: {
      '/a': {
        post: {
          operationId: 'createA',
          requestBody: { content: { 'application/json': { schema: body } } },
        },
      },
    },
    components: { schemas },
  }
}

const object = (properties: Record<string, unknown>, more: Record<string, unknown> = {}) => ({
  type: 'object',
  properties,
  ...more,
})

const components = (text: string) =>
  [...text.matchAll(/export class (\w+) extends Component/g)].map(match => match[1])

describe('the target', () => {
  test('it is opt-in: a config with no targets writes no form', async () => {
    expect(ALL_TARGETS).not.toContain('formwright-forms')
    const files = await generate(
      { source: { path: 'forms.openapi.yaml' }, dates: '@millwork-ts/temporal' },
      { read: fixture },
    )
    expect([...files.keys()]).not.toContain('forms.gts')
  })

  test('it writes forms.gts, and the index does not export it', async () => {
    const { files } = await forms(fixture('forms.openapi.yaml'))
    expect([...files.keys()]).toEqual(['forms.gts', 'register.ts', 'index.ts'])
    expect(files.get('index.ts')).not.toContain('forms')
  })

  test('the default format keeps a .gts file that Prettier has no parser for', async () => {
    const config: Config = {
      source: { path: 'forms.openapi.yaml' },
      targets: ['formwright-forms'],
    }
    const formatted = await generate(config, { read: fixture })
    const raw = await generate(config, { read: fixture, format: RAW })
    expect(formatted.get('forms.gts')).toBe(raw.get('forms.gts'))
  })

  test('an error of Prettier in another file still stops the run', async () => {
    await expect(
      generate(
        { source: { path: 'forms.openapi.yaml' }, targets: ['formwright-forms'] },
        {
          read: fixture,
          format: () => {
            throw new Error('broken')
          },
        },
      ),
    ).rejects.toThrow('broken')
  })
})

describe('the input types', () => {
  test('OpenAPI: each request body, also in a list or a union, and no other type', async () => {
    const schemas = {
      A: object({ a: { type: 'string' } }),
      B: object({ kind: { const: 'b' }, b: { type: 'string' } }, { required: ['kind'] }),
      C: object({ kind: { const: 'c' }, c: { type: 'string' } }, { required: ['kind'] }),
      Other: object({ o: { type: 'string' } }),
    }
    const union = {
      oneOf: [{ $ref: '#/components/schemas/B' }, { $ref: '#/components/schemas/C' }],
      discriminator: { propertyName: 'kind' },
    }
    const list = await forms(
      api(schemas, { type: 'array', items: { $ref: '#/components/schemas/A' } }),
    )
    expect(components(list.text)).toEqual(['AForm'])
    expect(components((await forms(api(schemas, union))).text)).toEqual(['BForm', 'CForm'])
  })

  test('GraphQL: each input type', async () => {
    const { text } = await forms(fixture('orders.graphql'), {
      source: { path: 'orders.graphql' },
      scalars: { DateTime: 'datetime', Money: { name: 'money', options: { wire: 'decimal' } } },
    })
    expect(components(text)).toEqual(['AddressInputForm', 'NewOrderInputForm'])
    expect(text).toContain('<f.Field @for="customerId" @label="Customer id" @required={{true}} />')
  })

  test('JSON Schema: the root type, or each definition when there is no root type', async () => {
    const source = { path: 'a.schema.json' }
    const $defs = { B: object({ b: { type: 'string' } }) }
    const root = { ...object({ a: { type: 'string' } }), $defs }
    expect(components((await forms(root, { source })).text)).toEqual(['AForm'])
    expect(components((await forms({ $defs }, { source })).text)).toEqual(['BForm'])
  })

  test('JSON:API: the attributes of the resource, with their logic', async () => {
    const attributes = object(
      { name: { type: 'string' }, vat: { type: 'string' } },
      { dependentRequired: { name: ['vat'] } },
    )
    const A = object(
      { type: { const: 'as' }, id: { type: 'string' }, attributes },
      { required: ['type', 'id', 'attributes'] },
    )
    const { text } = await forms(api({ A }, object({ data: { $ref: '#/components/schemas/A' } })))
    expect(components(text)).toEqual(['AForm'])
    expect(text).toContain('@for="name"')
    expect(text).toContain("dependentRequired: { name: ['vat'] }")
    expect(text).not.toContain('@for="id"')
  })

  test('a contract with no input type gives no forms file, and a warning', async () => {
    const { files, warnings } = await forms({ openapi: '3.1.0', info: { title: 'T' }, paths: {} })
    expect(files.has('forms.gts')).toBe(false)
    expect(warnings).toEqual([expect.stringContaining('no input type')])
  })
})

describe('the fields', () => {
  test('text from the contract is escaped for a template', async () => {
    const { text } = await forms(fixture('forms.openapi.yaml'))
    expect(text).toContain(
      '@hint="The &quot;first&quot; day &amp; &lt;night&gt; &#123;&#123;x&#125;&#125;."',
    )
  })

  test('a readOnly property gives no field, and the schema does not require it', async () => {
    const A = object(
      { id: { type: 'string', readOnly: true }, a: { type: 'string' } },
      { required: ['id', 'a'] },
    )
    const { text } = await forms(api({ A }))
    expect(text).not.toMatch(/\bid\b/)
    expect(text).toContain("required: ['a']")
  })

  test('a property with no control gets no field, an unknown type and a warning', async () => {
    const A = object({
      a: { type: 'string' },
      any: {},
      tags: { type: 'array', items: { type: 'string' } },
    })
    const { text, warnings } = await forms(api({ A }))
    expect(text).toContain('any?: unknown')
    expect(text).toContain('tags?: unknown')
    expect(text).not.toContain('@for="tags"')
    expect(warnings).toEqual([
      expect.stringContaining('A: the form has no field for "any" and "tags"'),
    ])
  })

  test('a type that holds itself gets no nested form for that property', async () => {
    const A = object({
      a: { type: 'string' },
      up: { $ref: '#/components/schemas/A' },
      b: { $ref: '#/components/schemas/B' },
    })
    const B = object({ list: { type: 'array', items: { $ref: '#/components/schemas/A' } } })
    const { text, warnings } = await forms(api({ A, B }))
    expect(text).toContain('up?: unknown')
    expect(text).toContain('b?: unknown')
    expect(warnings).toHaveLength(1)
  })

  test('money is a nested form: the amount has the JSON type of the contract', async () => {
    const money = (type: string) =>
      object({ amount: { type }, currency: { type: 'string' } }, { required: ['amount'] })
    const A = object({ s: money('string'), n: money('number'), i: money('integer') })
    const { text } = await forms(api({ A }))
    expect(text).toContain("type: 'string'")
    expect(text).toContain("type: 'number'")
    expect(text).toContain("type: 'integer'")
    expect(text.match(/<f2\.Field @for="amount"/g)).toHaveLength(3)
  })
})

describe('the names', () => {
  test('a constant does not take the name of an import or of another constant', async () => {
    const pair = { oneOf: [{ $ref: '#/components/schemas/B' }, { $ref: '#/components/schemas/C' }] }
    const Json = object({
      logic: { ...pair, discriminator: { propertyName: 'kind' } },
      a: { type: 'string' },
    })
    const member = (kind: string) =>
      object({ kind: { const: kind }, v: { type: 'string' } }, { required: ['kind'] })
    const { text } = await forms(
      api(
        { Json: { ...Json, dependentRequired: { v: ['a'] } }, B: member('b'), C: member('c') },
        { $ref: '#/components/schemas/Json' },
      ),
    )
    const names = [...text.matchAll(/^(?:export )?const (\w+)/gm)].map(match => match[1]!)
    expect(names).toContain('jsonSchema2')
    expect(names).toContain('jsonLogic2')
    expect(new Set([...names, 'jsonSchema']).size).toBe(names.length + 1)
  })

  test('a short code is the label of its choice, and x-enum-varnames gives the others', async () => {
    const A = object({
      country: { type: 'string', enum: ['CA', 'US'] },
      state: { type: 'string', enum: ['in_transit', 'x1'], 'x-enum-varnames': ['Moving', 'Done'] },
    })
    const { text } = await forms(api({ A }))
    expect(text).toContain("{ value: 'CA', label: 'CA' }")
    expect(text).toContain("{ value: 'in_transit', label: 'Moving' }")
  })
})

describe('the parts with logic', () => {
  test('a union gives one <SchemaFields>, and no field of a member', async () => {
    const { text } = await forms(fixture('forms.openapi.yaml'))
    expect(text).toContain('<SchemaFields @form={{f}} @schema={{newBookingPayment}} />')
    expect(text).not.toContain('@for="last4"')
  })

  test('the properties that an if-then names are in the part, not typed fields', async () => {
    const { text } = await forms(fixture('forms.openapi.yaml'))
    expect(text).toContain('<SchemaFields @form={{f2}} @schema={{addressLogic}} />')
    expect(text).toContain('@for="city"')
    expect(text).not.toContain('@for="zip"')
    expect(text).toContain('company?: unknown')
  })

  test('a oneOf with a codec mark and no discriminator is a part too', async () => {
    const A = object({
      pick: {
        'x-millwork': 'codec:latlng',
        oneOf: [{ $ref: '#/components/schemas/B' }, object({ c: { type: 'string' } })],
      },
    })
    const B = object({ b: { type: 'string', nullable: true } }, { title: 'The B' })
    const { text } = await forms(api({ A, B }))
    expect(text).toContain('<SchemaFields @form={{f}} @schema={{aPick}} />')
    expect(text).toContain("title: 'The B'")
    expect(text).toContain("type: ['string', 'null']")
    expect(text).not.toContain('$ref')
  })

  test('logic next to the $ref of a property, or of its items, is a part', async () => {
    const ref = { $ref: '#/$defs/B', if: { required: ['b'] }, then: { required: ['c'] } }
    const document = {
      ...object({ one: ref, many: { type: 'array', items: ref } }),
      $defs: { B: object({ b: { type: 'string' }, c: { type: 'string' } }) },
    }
    const { text, warnings } = await forms(document, { source: { path: 'a.schema.json' } })
    expect(text).toContain('<SchemaFields @form={{f}} @schema={{aOne}} />')
    expect(text).toContain('<SchemaFields @form={{f}} @schema={{aMany}} />')
    expect(warnings).toEqual([])
  })

  test('another target still gets the warning about if and then', async () => {
    const document = object({ a: { type: 'string' } }, { if: { required: ['a'] }, then: {} })
    const { warnings } = await forms(document, {
      source: { path: 'a.schema.json' },
      targets: ['formwright-forms', 'millwork'],
    })
    expect(warnings).toEqual([expect.stringContaining('"if" and "then" are not supported')])
  })

  test('a part does not have the readOnly properties', async () => {
    const A = object({
      pick: {
        'x-millwork': 'codec:latlng',
        anyOf: [
          object({ id: { readOnly: true }, b: { type: 'string' } }, { required: ['id', 'b'] }),
          object({ c: { type: 'string' } }),
        ],
      },
    })
    const { text } = await forms(api({ A }))
    expect(text).toContain("required: ['b']")
    expect(text).not.toMatch(/\bid\b/)
  })

  test('a contract with no logic does not import SchemaFields', async () => {
    const { text } = await forms(api({ A: object({ a: { type: 'string' } }) }))
    expect(text).not.toContain('SchemaFields')
  })

  test('a oneOf on an object with properties gives a warning: no form renders it', async () => {
    const A = object(
      { a: { type: 'string' } },
      { oneOf: [object({ b: { type: 'string' } }), object({ c: { type: 'string' } })] },
    )
    const { warnings } = await forms(api({ A }))
    expect(warnings).toEqual([expect.stringMatching(/A: .*oneOf/)])
  })

  test('the reader keeps the logic of an object, with each $ref in place', async () => {
    const document = {
      $schema: 'http://json-schema.org/draft-07/schema#',
      ...object({ a: { type: 'string' } }),
      allOf: [{ $ref: '#/definitions/Base' }],
      dependencies: { a: ['b'], b: { $ref: '#/definitions/Loop' } },
      definitions: {
        Base: {
          ...object({ b: { type: 'string' } }),
          if: { required: ['b'] },
          else: { required: ['a'] },
        },
        Loop: object({ c: { type: 'string' }, again: { $ref: '#/definitions/Loop' } }),
      },
    }
    const contract = await readContract(
      { source: { path: 'a.schema.json' }, targets: ['formwright-forms'] },
      { read: () => JSON.stringify(document), warn: () => {} },
    )
    expect((contract.types.get('A') as ObjectType).logic).toEqual([
      { if: { required: ['b'] }, else: { required: ['a'] } },
      {
        dependentRequired: { a: ['b'] },
        dependentSchemas: { b: object({ c: { type: 'string' } }) },
      },
    ])
  })
})
