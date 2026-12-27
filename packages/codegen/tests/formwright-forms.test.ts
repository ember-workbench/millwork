// The formwright-forms target: one Glimmer form for each input type of the contract.
import { describe, expect, test } from 'vitest'

import { ALL_TARGETS, type Config } from '../src/config.js'
import { generate, readContract } from '../src/generate.js'
import type { ObjectType } from '../src/ir.js'
import { api, forms, object } from './forms-helpers.js'
import { fixture } from './helpers.js'

const RAW = (text: string) => text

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

describe('each kind of property', () => {
  const text = { title: 'The title', description: 'The hint.' }
  const money = object(
    { amount: { type: 'number' }, currency: { type: 'string' } },
    { required: ['amount'] },
  )
  const few = { type: 'string', enum: ['a', 'b', 'c', 'd'] }
  const pair = {
    oneOf: [{ $ref: '#/components/schemas/B' }, { $ref: '#/components/schemas/C' }],
    discriminator: { propertyName: 'kind' },
  }
  const member = (kind: string) =>
    object({ kind: { const: kind }, v: { type: 'string' } }, { required: ['kind'] })

  /** The forms of a type `A` with one property `a`. */
  const one = (a: unknown, more: Record<string, unknown> = {}) =>
    forms(api({ A: object({ a }, more), B: member('b'), C: member('c') }))
  const required = { required: ['a'] }

  /** The schema of the property `a`, on one line. */
  const schemaOf = (source: string) =>
    /const a(?:Schema|A) = (\{.*?\n\}|\{.*?\}\n)/s
      .exec(source)![1]!
      .replace(/\s+/g, ' ')
      .replace(/, (?=[}\]])/g, ' ')
      .trim()

  test.each<[string, unknown, string]>([
    [
      'a list of choices',
      { type: 'array', nullable: true, items: few, minItems: 1, ...text },
      "a: { type: ['array', 'null'], items: { type: 'string', enum: ['a', 'b', 'c', 'd'] }, minItems: 1, title: 'The title', description: 'The hint.' }",
    ],
    [
      'a choice',
      { ...few, nullable: true, ...text },
      "a: { type: ['string', 'null'], enum: ['a', 'b', 'c', 'd', null], title: 'The title', description: 'The hint.' }",
    ],
    [
      'money',
      { ...money, ...text },
      "a: { type: 'object', properties: { amount: { type: 'number' }, currency: { type: 'string' } }, required: ['amount', 'currency'], title: 'The title', description: 'The hint.' }",
    ],
    [
      'a list of objects',
      { type: 'array', items: { $ref: '#/components/schemas/B' }, maxItems: 2, ...text },
      "a: { type: 'array', items: bSchema, maxItems: 2, title: 'The title', description: 'The hint.' }",
    ],
    ['a union', { ...pair, title: 'The title' }, "a: { title: 'The title', oneOf: [ {"],
    [
      'a schema',
      {
        'x-millwork': 'codec:latlng',
        oneOf: [object({ b: { type: 'string' } }), object({ c: { type: 'string' } })],
        description: 'The hint.',
      },
      "a: { oneOf: [ { type: 'object', properties: { b: { type: 'string' } } }, { type: 'object', properties: { c: { type: 'string' } } } ], description: 'The hint.' }",
    ],
  ])('the schema of %s has its rules, its title and its description', async (_, a, expected) => {
    expect(schemaOf((await one(a)).text)).toContain(expected)
  })

  test('the title of a property wins over the title of its schema', async () => {
    const options = [object({ b: { type: 'string' } }), object({ c: { type: 'string' } })]
    const Place = { 'x-millwork': 'codec:latlng', title: 'The place', oneOf: options }
    const A = object({ a: { $ref: '#/components/schemas/Place', title: 'The title' } })
    const { text } = await forms(api({ A, Place }))
    expect(text).toContain("title: 'The title'")
    expect(text).not.toContain("title: 'The place'")
  })

  test.each<[string, unknown, string]>([
    ['a required choice that can be null', { ...few, nullable: true }, '({ a: null })'],
    ['a required list of choices', { type: 'array', items: few }, '({ a: [] })'],
    ['a required choice', few, '({})'],
    ['a required property with no type that can be null', { nullable: true }, '({})'],
  ])('%s has its start value', async (_, a, start) => {
    expect((await one(a, required)).text).toContain(`aFormModel = (): AFormModel => ${start}`)
  })

  test('a constant has no field, and it has a start value only when it is required', async () => {
    const a = { type: 'string', const: 'x' }
    expect((await one({ ...a })).text).toContain('=> ({})')
    const { text } = await one({ ...a }, required)
    expect(text).toContain("=> ({ a: 'x' })")
    expect(text).not.toContain('@for="a"')
  })

  test('a nested form in a part with logic has no start value', async () => {
    const A = object(
      { on: { type: 'boolean' }, b: { $ref: '#/components/schemas/B' } },
      { dependentRequired: { on: ['b'] } },
    )
    const { text } = await forms(api({ A, B: member('b') }))
    expect(text).toContain('  b?: BFormModel')
    expect(text).toContain('aFormModel = (): AFormModel => ({})')
  })

  test.each<[string, unknown, string]>([
    ['four choices', few, 'radio'],
    ['four choices or null', { ...few, nullable: true }, 'select'],
    ['five choices', { ...few, enum: ['a', 'b', 'c', 'd', 'e'] }, 'select'],
    ['a list of choices', { type: 'array', items: few }, 'checkbox-group'],
  ])('%s have the control for their number', async (_, a, control) => {
    expect((await one(a)).text).toContain(`@control="${control}"`)
  })

  test.each<[string, unknown, string]>([
    ['no limit', { type: 'number' }, '@control="number" @label="A" />'],
    [
      'limits',
      { type: 'number', minimum: 0, maximum: 9, multipleOf: 0.5 },
      '@control="number" @min={{0}} @max={{9}} @step={{0.5}} @label="A" />',
    ],
  ])('a number with %s has a number control', async (_, a, args) => {
    expect((await one(a)).text).toContain(`<f.Field @for="a" ${args}`)
  })

  test('a money amount that is a number has a number control and a number in the model', async () => {
    const { text } = await one(money, required)
    expect(text).toContain('a: { amount?: number | null; currency?: string | null }')
    expect(text).toContain('<f2.Field @for="amount" @control="number" @label="Amount"')
  })

  test.each<[string, string, unknown]>([
    ['a name that is not a path', 'a.b', { type: 'string' }],
    [
      'money with an amount of no type',
      'a',
      { 'x-millwork': 'codec:money', ...object({ amount: {}, currency: { type: 'string' } }) },
    ],
    ['an object with nothing to edit', 'a', object({ id: { readOnly: true } })],
  ])('%s gets no field, and a warning', async (_, name, property) => {
    const { text, warnings } = await forms(
      api({ A: object({ [name]: property, b: { type: 'string' } }) }),
    )
    expect(text).not.toContain(`@for="${name}"`)
    expect(warnings).toEqual([expect.stringContaining(`A: the form has no field for "${name}"`)])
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
  test('a form fills its model, so a new @model has each object', async () => {
    const kind = (value: string) => object({ kind: { const: value } }, { required: ['kind'] })
    const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
    const pay = { oneOf: [ref('B'), ref('C')], discriminator: { propertyName: 'kind' } }
    const Box = object({ pay }, { required: ['pay'] })
    const schemas = { Box, B: kind('b'), C: kind('c') }
    const properties = { name: { type: 'string' }, pay, box: ref('Box') }
    // With a group that can be empty, the form must know what it adds.
    const grouped = await forms(api({ ...schemas, A: object(properties) }))
    expect(grouped.text).toContain('@model={{fill @model aPay}}')
    expect(grouped.text).toContain(
      '@model={{fill (groupOf f.state.model "box" boxFormModel boxSchema) boxPay}}',
    )
    expect(grouped.text).toContain('keep(value[field.key], had)')
    const plain = await forms(
      api({ ...schemas, A: object(properties, { required: ['pay', 'box'] }) }),
    )
    expect(plain.text).toContain('@model={{fill @model aPay}}')
    expect(plain.text).toContain('@model={{fill f.state.model.box boxPay}}')
    expect(plain.text).not.toContain('keep(')
  })

  test('a list row with a part: the form knows what it adds to the row', async () => {
    const pick = {
      'x-millwork': 'codec:latlng',
      oneOf: [object({ b: { type: 'string' } }), object({ c: { type: 'string' } })],
    }
    const rows = { type: 'array', items: object({ pick }, { title: 'Row' }) }
    const Box = object({ d: { type: 'string' } })
    const box = { $ref: '#/components/schemas/Box' }
    const { text } = await forms(api({ A: object({ rows, box }), Box }))
    expect(text).toMatch(/{{#if \(fill f2\.state\.model rowPick\)}}\s*<SchemaFields @form={{f2}}/)
    const row = object({ pick }, { title: 'Row', required: ['pick'] })
    const plain = await forms(api({ A: object({ rows: { type: 'array', items: row } }) }))
    expect(plain.text).not.toContain('fillContainers')
    // The logic of this row has no object.
    const then = { required: ['c'] }
    const logic = object(
      { b: { type: 'string' }, c: { type: 'string' } },
      { title: 'Row', if: { required: ['b'] }, then },
    )
    const simple = await forms(
      api({ A: object({ rows: { type: 'array', items: logic }, box }), Box }),
    )
    expect(simple.text).toContain('<SchemaFields @form={{f2}} @schema={{rowLogic}} />')
    expect(simple.text).not.toContain('(fill ')
  })

  test('a union that a rule touches: the form fills its model', async () => {
    const kind = (value: string) => object({ kind: { const: value } }, { required: ['kind'] })
    const pay = { oneOf: [kind('b'), kind('c')], 'x-millwork': 'codec:latlng' }
    const then = { required: ['pay'] }
    const A = object({ on: { type: 'boolean' }, pay }, { if: { required: ['on'] }, then })
    const { text } = await forms(api({ A }))
    expect(text).toContain('@model={{fill @model aLogic}}')
  })

  test('a part with only plain values needs no object', async () => {
    const then = { properties: { b: { type: 'string' } } }
    const A = object({ a: { type: 'string' } }, { if: { required: ['a'] }, then })
    const { text } = await forms(api({ A }))
    expect(text).toContain('<SchemaFields @form={{f}} @schema={{aLogic}} />')
    expect(text).not.toContain('fillContainers')
  })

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

  test('logic next to a $ref in another file reads the $ref from that file', async () => {
    const files: Record<string, unknown> = {
      'a.schema.json': object({ a: { $ref: 'b.schema.json#/properties/b' } }),
      'b.schema.json': {
        ...object({ b: { $ref: '#/$defs/C', if: { required: ['c'] } } }),
        $defs: { C: object({ c: { type: 'string' } }) },
      },
    }
    const contract = await readContract(
      { source: { path: 'a.schema.json' }, targets: ['formwright-forms'] },
      { read: path => JSON.stringify(files[path.split('/').pop()!]) },
    )
    const [a] = (contract.types.get('A') as ObjectType).fields
    expect(a!.schema).toEqual({ ...object({ c: { type: 'string' } }), if: { required: ['c'] } })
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
