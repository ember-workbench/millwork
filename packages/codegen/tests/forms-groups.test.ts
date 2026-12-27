// The groups of a form that the contract can leave out, or that can be `null`.
import { describe, expect, test } from 'vitest'

import { api, constantOf, forms, object } from './forms-helpers.js'

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
const text = { type: 'string' }
const Address = object(
  { city: text, country: { type: 'string', enum: ['CA', 'US'] } },
  { required: ['city', 'country'] },
)
const Money = object({ amount: text, currency: text }, { required: ['amount', 'currency'] })

/** The forms of a type `A` with one property `a`. */
const one = (a: unknown, required: boolean, more: Record<string, unknown> = {}) =>
  forms(api({ A: object({ a }, required ? { required: ['a'] } : {}), Address, Money, ...more }))

describe('an optional group', () => {
  test('it has no start value, and the form gives it one', async () => {
    const { text, warnings } = await one(ref('Address'), false)
    expect(text).toContain('  a?: AddressFormModel\n')
    expect(text).toContain('aFormModel = (): AFormModel => ({})')
    expect(text).toContain('@model={{groupOf f.state.model "a" addressFormModel addressSchema}}')
    expect(warnings).toEqual([])
  })

  test('the form validates and saves the JSON with no empty group', async () => {
    const { text } = await one(ref('Address'), false)
    expect(text).toContain('validator = groupedSchema<AFormModel>(aSchema, { context: this })')
    expect(text).toContain('@onSubmit={{this.validator.saver @onSubmit}}')
  })

  test('its fields have no required mark, and a person can clear its choice', async () => {
    const { text } = await one(ref('Address'), false)
    expect(text).not.toContain('@required')
    expect(text).toContain('@control="select"')
    expect(text).not.toContain('@control="radio"')
  })

  test('its rules stay: a group with a value has its required fields', async () => {
    const { text } = await one(ref('Address'), false)
    expect(constantOf(text, 'addressSchema')).toContain("required: ['city', 'country']")
    expect(constantOf(text, 'aSchema')).toBe("{ type: 'object', properties: { a: addressSchema } }")
  })

  test('money is a group too', async () => {
    const { text } = await one(ref('Money'), false)
    expect(text).toContain('  a?: { amount?: string | null; currency?: string | null }\n')
    expect(text).toContain('@model={{groupOf f.state.model "a" newMoney moneyNames}}')
    expect(text).toContain('<f2.Field @for="amount" @label="Amount" />')
    expect(text).toContain('aFormModel = (): AFormModel => ({})')
  })

  test('a required group in an optional group gets its object from the form too', async () => {
    const Site = object({ address: ref('Address') }, { required: ['address'] })
    const { text } = await one(ref('Site'), false, { Site })
    expect(text).toContain('@model={{groupOf f.state.model "a" siteFormModel siteSchema}}')
    expect(text).toContain(
      '@model={{groupOf f2.state.model "address" addressFormModel addressSchema}}',
    )
    expect(text).toContain('siteFormModel = (): SiteFormModel => ({ address: addressFormModel() })')
    expect(text).not.toContain('@required')
  })

  test.each<[string, unknown]>([
    ['a list row', { type: 'array', items: ref('Row') }],
    ['a required group', ref('Row')],
  ])('an optional group in %s gives the form the same validator', async (_, a) => {
    const { text } = await one(a, true, { Row: object({ address: ref('Address') }) })
    expect(text).toContain(
      '@model={{groupOf f2.state.model "address" addressFormModel addressSchema}}',
    )
    expect(text).toContain('groupedSchema<AFormModel>')
  })

  test('an optional union, and an optional group of a member, are groups too', async () => {
    const member = (kind: string, more = {}) =>
      object({ kind: { const: kind }, ...more }, { required: ['kind'] })
    const schemas = { B: member('b', { address: ref('Address') }), C: member('c') }
    const union = { oneOf: [ref('B'), ref('C')], discriminator: { propertyName: 'kind' } }
    expect((await one(union, false, schemas)).text).toContain('groupedSchema<AFormModel>')
    expect((await one(union, true, schemas)).text).toContain('groupedSchema<AFormModel>')
    const plain = await one(union, true, { B: member('b'), C: member('c') })
    expect(plain.text).not.toContain('groupedSchema')
  })

  test('an optional group that only the logic has is a group too', async () => {
    const logic = (then: unknown) => ({
      A: object({ on: { type: 'boolean' } }, { if: { required: ['on'] }, then }),
      Address,
    })
    const place = { properties: { place: ref('Address') } }
    expect((await forms(api(logic(place)))).text).toContain('groupedSchema<AFormModel>')
    const required = await forms(api(logic({ ...place, required: ['place'] })))
    expect(required.text).not.toContain('groupedSchema')
  })

  test('an optional group with a name of Object.prototype has no field, and a warning', async () => {
    const A = object({ constructor: ref('Address'), toString: ref('Money'), a: { type: 'string' } })
    const { text, warnings } = await forms(api({ A, Address, Money }))
    expect(text).not.toContain('groupOf')
    expect(text).toContain('  constructor?: unknown\n')
    expect(warnings).toEqual([
      expect.stringContaining('A: the form has no field for "constructor" and "toString"'),
    ])
    const required = await forms(api({ A: { ...A, required: ['constructor'] }, Address, Money }))
    expect(required.text).toContain('@model={{f.state.model.constructor}}')
  })

  test('a name of the module does not take the name of a helper', async () => {
    const B = object({ kind: { const: 'b' } }, { required: ['kind'] })
    const C = object({ kind: { const: 'c' } }, { required: ['kind'] })
    const Group = object({
      of: { oneOf: [ref('B'), ref('C')], discriminator: { propertyName: 'kind' } },
      address: ref('Address'),
    })
    const { text } = await forms(api({ Group, B, C, Address }, ref('Group')))
    expect(text).toContain('const groupOf2 = {')
  })
})

describe('a group that can be null', () => {
  test.each<[string, unknown, Record<string, unknown>]>([
    ['the type', { ...Address, title: 'AAddress', type: ['object', 'null'] }, {}],
    ['nullable', { allOf: [ref('Address')], nullable: true }, {}],
    ['anyOf', { anyOf: [ref('Address'), { type: 'null' }] }, {}],
    ['oneOf', { oneOf: [{ type: 'null' }, ref('Address')] }, {}],
    ['a named type', ref('Maybe'), { Maybe: { ...Address, type: ['object', 'null'] } }],
    ['a named anyOf', ref('Maybe'), { Maybe: { anyOf: [ref('Address'), { type: 'null' }] } }],
    ['a named nullable', ref('Maybe'), { Maybe: { ...Address, nullable: true } }],
  ])('by %s: the model, the start value and the schema accept null', async (_, a, more) => {
    const { text } = await one(a, true, more)
    expect(text).toMatch(/ {2}a: \w+FormModel \| null\n/)
    expect(text).toContain('aFormModel = (): AFormModel => ({ a: null })')
    expect(text).toMatch(/const \w+OrNullSchema = \{\n? *type: \['object', 'null'\]/)
    expect(constantOf(text, 'aSchema')).toContain('OrNullSchema')
    expect(text).toContain('groupedSchema<AFormModel>')
  })

  test('an optional one has no start value', async () => {
    const { text } = await one({ anyOf: [ref('Address'), { type: 'null' }] }, false)
    expect(text).toContain('  a?: AddressFormModel | null\n')
    expect(text).toContain('aFormModel = (): AFormModel => ({})')
  })

  test('money', async () => {
    const { text } = await one({ anyOf: [ref('Money'), { type: 'null' }] }, true)
    expect(text).toContain('  a: { amount?: string | null; currency?: string | null } | null\n')
    expect(constantOf(text, 'aSchema')).toContain("a: { type: ['object', 'null'], properties:")
  })

  test('a list: it needs no other validator, because an empty list is a value', async () => {
    const list = { type: ['array', 'null'], items: ref('Address') }
    const { text } = await one(list, true)
    expect(text).toContain('  a: AddressFormModel[] | null\n')
    expect(text).toContain('{{#let (listOf f "a") as |List2|}}')
    expect(text).toContain('<List2 @for="a" @legend="A" @add={{addressFormModel}} as |l2|>')
    expect(text).toContain('aFormModel = (): AFormModel => ({ a: [] })')
    expect(constantOf(text, 'aSchema')).toContain(
      "a: { type: ['array', 'null'], items: addressSchema }",
    )
    expect(text).not.toContain('groupedSchema')
  })

  test.each<[string, unknown]>([
    ['the type', { type: ['array', 'null'], items: ref('Address'), minItems: 1, maxItems: 3 }],
    ['anyOf', { anyOf: [ref('Some'), { type: 'null' }] }],
  ])('a list by %s with a limit: an empty one is null in the JSON', async (_, a) => {
    const Some = { type: 'array', items: ref('Address'), minItems: 1, maxItems: 3 }
    const { text } = await one(a, true, { Some })
    expect(constantOf(text, 'aSchema')).toContain(
      'items: addressSchema, minItems: 1, maxItems: 3 }',
    )
    expect(text).toContain('clearedSchema<AFormModel>')
  })

  test('a union: each branch accepts null, so <SchemaFields> still shows the branches', async () => {
    const member = (kind: string) => object({ kind: { const: kind } }, { required: ['kind'] })
    const union = {
      oneOf: [ref('B'), ref('C'), { type: 'null' }],
      discriminator: { propertyName: 'kind', mapping: { b: ref('B').$ref, c: ref('C').$ref } },
    }
    const { text } = await one(union, true, { B: member('b'), C: member('c') })
    expect(text).toContain('  a?: BFormModel | CFormModel | null\n')
    expect(constantOf(text, 'aA')).toMatch(/a: \{ type: \['object', 'null'\], anyOf: \[ \{ title/)
    expect(constantOf(text, 'aA')).toContain('allOf: [bOrNullSchema]')
  })

  test('a union with a discriminator, a null option and no mapping does not stop the run', async () => {
    const member = (kind: string) => object({ kind: { const: kind } }, { required: ['kind'] })
    const union = {
      oneOf: [ref('B'), ref('C'), { type: 'null' }],
      discriminator: { propertyName: 'kind' },
    }
    const { text } = await one(union, true, { B: member('b'), C: member('c') })
    expect(text).toContain('  a?: BFormModel | CFormModel | null\n')
  })

  test('an object with logic: each part of its rules accepts null', async () => {
    const Place = object(
      { city: text, zip: text },
      { required: ['city'], if: { required: ['city'] }, then: { required: ['zip'] } },
    )
    const { text: source } = await one({ anyOf: [ref('Place'), { type: 'null' }] }, true, { Place })
    expect(constantOf(source, 'placeOrNullSchema')).toBe(
      "{ type: ['object', 'null'], properties: { city: { type: 'string' } }, required: ['city'], allOf: [ { type: ['object', 'null'], properties: { zip: { type: 'string' } }, allOf: [{ if: { required: ['city'] }, then: { required: ['zip'] } }] } ] }",
    )
  })
})

describe('a schema with logic that can be null', () => {
  const B = object({ b: { type: 'string' } })
  const C = object({ c: { type: 'string' } })

  test('<SchemaFields> shows a null branch as text, so there is no field, and a warning', async () => {
    const a = { 'x-millwork': 'codec:latlng', oneOf: [B, C, { type: 'null' }] }
    const { text, warnings } = await one(a, true)
    expect(text).not.toContain('SchemaFields')
    expect(warnings).toEqual([expect.stringContaining('A: the form has no field for "a"')])
  })

  test('nullable: the form shows the branches, and a warning says that it refuses null', async () => {
    const a = { 'x-millwork': 'codec:latlng', oneOf: [B, C], nullable: true }
    const { text, warnings } = await one(a, true)
    expect(text).toContain('<SchemaFields @form={{f}} @schema={{fill f.state.model aA}} />')
    expect(warnings).toEqual([expect.stringContaining('A: the form does not accept null for "a"')])
    expect((await one(a, false)).warnings).toEqual([])
  })
})

describe('GraphQL', () => {
  test('an input object with no "!" can be left out, and can be null', async () => {
    const schema = `
      type Query { ok: Boolean }
      input Place { city: String! }
      input Trip { from: Place!, to: Place, stops: [Place!] }`
    const { text } = await forms(schema, { source: { path: 'a.graphql' } })
    expect(text).toContain('  from: PlaceFormModel\n')
    expect(text).toContain('  to?: PlaceFormModel | null\n')
    expect(text).toContain('  stops: PlaceFormModel[] | null\n')
    expect(text).toContain('@model={{groupOf f.state.model "to" placeFormModel placeOrNullSchema}}')
    expect(constantOf(text, 'tripSchema')).toContain("stops: { type: ['array', 'null']")
  })
})

describe('no group that can be empty', () => {
  test('a required group keeps its rules and its marks, and the form has no helper', async () => {
    const { text } = await one(ref('Address'), true)
    expect(text).toContain('  a: AddressFormModel\n')
    expect(text).toContain('aFormModel = (): AFormModel => ({ a: addressFormModel() })')
    expect(text).toContain('@model={{f.state.model.a}}')
    expect(text).toContain('@control="radio"')
    expect(text).toContain('<f2.Field @for="city" @label="City" @required={{true}} />')
    expect(text).toContain('validator = jsonSchema<AFormModel>(aSchema, { context: this })')
    expect(text).toContain('@onSubmit={{@onSubmit}}')
    expect(text).not.toContain('groupOf')
  })

  test('a type in a required and in an optional place keeps the marks of the required one', async () => {
    const { text } = await forms(
      api({
        A: object({ home: ref('Address'), work: ref('Address') }, { required: ['home'] }),
        Address,
      }),
    )
    expect(text.match(/@control="radio"/g)).toHaveLength(1)
    expect(text.match(/@control="select"/g)).toHaveLength(1)
    expect(text.match(/@required=\{\{true\}\}/g)).toHaveLength(2)
  })
})
