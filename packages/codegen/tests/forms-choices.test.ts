// The lists of allowed values of a form: `enum` and `const` of each JSON type.
import { describe, expect, test } from 'vitest'

import { generate } from '../src/generate.js'
import { api, constantOf, forms, object } from './forms-helpers.js'

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })

/** The forms of a type `A` with one property `a`. */
const one = (a: unknown, required = true, more: Record<string, unknown> = {}) =>
  forms(api({ A: object({ a }, required ? { required: ['a'] } : {}), ...more }))

/** What a form has for the property `a`. */
async function partsOf(a: unknown, required = true, more: Record<string, unknown> = {}) {
  const { text, warnings } = await one(a, required, more)
  return {
    model: /\n {2}(a\??: .*)\n/.exec(text)?.[1],
    schema: /properties: \{ (a: .*) \}(?:, required: \['a'\])? \}$/.exec(
      constantOf(text, 'aSchema') ?? '',
    )?.[1],
    control: /@control="([\w-]+)"/.exec(text)?.[1],
    start: /AFormModel => \((.*)\)/.exec(text)?.[1],
    warnings,
    text,
  }
}

const NUMBERS = "[{ value: 1, label: '1' }, { value: 2, label: '2' }]"
const optionsIn = (text: string) => constantOf(text, '\\w+Options')

describe('the choices of a number', () => {
  test.each<[string, unknown, Record<string, unknown>]>([
    ['integer', { type: 'integer', enum: [1, 2] }, {}],
    ['number', { type: 'number', enum: [1, 2] }, {}],
    ['no type', { enum: [1, 2] }, {}],
    ['a named type', ref('Level'), { Level: { type: 'integer', enum: [1, 2] } }],
    ['an allOf', { allOf: [ref('Level')] }, { Level: { type: 'integer', enum: [1, 2] } }],
  ])('%s: each option has the number, and the schema has the list', async (_, a, more) => {
    const parts = await partsOf(a, true, more)
    expect(parts.model).toBe('a?: 1 | 2 | null')
    expect(parts.schema).toBe('a: { enum: [1, 2] }')
    expect(parts.control).toBe('radio')
    expect(optionsIn(parts.text)).toBe(NUMBERS)
    expect(parts.text).toContain('@storeKey={{true}}')
    expect(parts.warnings).toEqual([])
  })

  test('the names of x-enum-varnames are the labels', async () => {
    const a = { type: 'integer', enum: [1, 2], 'x-enum-varnames': ['LOW_RISK', 'HighRisk'] }
    expect(optionsIn((await one(a)).text)).toBe(
      "[{ value: 1, label: 'Low risk' }, { value: 2, label: 'High risk' }]",
    )
  })

  test('the text and the default stay', async () => {
    const parts = await partsOf({ enum: [1, 2], title: 'The level', default: 2 })
    expect(parts.schema).toBe("a: { enum: [1, 2], title: 'The level' }")
    expect(parts.start).toBe('{ a: 2 }')
  })

  test.each<[object, string]>([
    [{ minimum: 2 }, '2, 3, 4'],
    [{ maximum: 3 }, '1, 2, 3'],
    [{ exclusiveMinimum: 1, exclusiveMaximum: 4 }, '2, 3'],
    [{ minimum: 1, exclusiveMinimum: true }, '2, 3, 4'],
    [{ multipleOf: 2 }, '2, 4'],
  ])('a value that another rule refuses is not an option: %j', async (rule, values) => {
    const Level = { type: 'integer', enum: [1, 2, 3, 4], ...rule }
    expect((await partsOf(ref('Level'), true, { Level })).schema).toBe(`a: { enum: [${values}] }`)
  })

  test('a multiple of a fraction, and the rules of text', async () => {
    const part = await partsOf({ enum: [0.1, 0.3, 0.35], multipleOf: 0.1 })
    expect(part.schema).toBe('a: { enum: [0.1, 0.3] }')
    const words = { type: ['string', 'null'], enum: ['a', 'bb', 'ccc', 'dd', null] }
    const rules = { minLength: 2, maxLength: 2, pattern: '^b' }
    expect((await partsOf({ ...words, ...rules })).schema).toBe("a: { enum: ['bb', null] }")
    const broken = await partsOf({ ...words, pattern: '(' })
    expect(broken.schema).toBe("a: { enum: ['a', 'bb', 'ccc', 'dd', null] }")
  })

  test('a list of them is a group of checkboxes', async () => {
    const parts = await partsOf({ type: 'array', items: { type: 'integer', enum: [1, 2] } })
    expect(parts.model).toBe('a?: (1 | 2)[] | null')
    expect(parts.schema).toBe("a: { type: 'array', items: { enum: [1, 2] } }")
    expect(parts.control).toBe('checkbox-group')
    expect(parts.start).toBe('{ a: [] }')
    expect(parts.warnings).toEqual([])
  })

  test('a list of them keeps its limits, also behind a $ref', async () => {
    const Levels = { type: 'array', items: { enum: [1, 2] }, minItems: 1 }
    expect((await partsOf(ref('Levels'), true, { Levels })).schema).toBe(
      "a: { type: 'array', items: { enum: [1, 2] }, minItems: 1 }",
    )
  })

  test('an optional one: a cleared choice is not in the JSON', async () => {
    const five = { enum: [1, 2, 3, 4, 5] }
    expect((await one(five, false)).text).toContain('clearedSchema<AFormModel>')
    expect((await one(five)).text).toContain('validator = jsonSchema<AFormModel>')
    // A person cannot clear radio buttons.
    expect((await one({ enum: [1, 2] }, false)).text).toContain(
      'validator = jsonSchema<AFormModel>',
    )
  })
})

describe('choices that can be null', () => {
  test.each<[string, unknown, Record<string, unknown>]>([
    ['two types', { type: ['string', 'null'], enum: ['a', 'b', null] }, {}],
    ['no type', { enum: ['a', null, 'b'] }, {}],
    ['a named type', ref('E'), { E: { type: ['string', 'null'], enum: ['a', 'b', null] } }],
    ['a named nullable', ref('E'), { E: { type: 'string', enum: ['a', 'b'], nullable: true } }],
    ['anyOf', { anyOf: [{ enum: ['a', 'b'] }, { type: 'null' }] }, {}],
  ])('text by %s: a select, and the schema accepts null', async (_, a, more) => {
    const parts = await partsOf(a, true, more)
    expect(parts.model).toBe("a?: 'a' | 'b' | null")
    expect(parts.schema).toMatch(
      /^a: \{ (type: \['string', 'null'\], )?enum: \['a', 'b', null\] \}$/,
    )
    expect(parts.control).toBe('select')
    expect(parts.start).toBe('{ a: null }')
    expect(parts.text).not.toContain('@required')
  })

  test('numbers', async () => {
    const parts = await partsOf({ type: ['integer', 'null'], enum: [1, 2, null] })
    expect(parts.schema).toBe('a: { enum: [1, 2, null] }')
    expect(parts.control).toBe('select')
    expect(optionsIn(parts.text)).toBe(NUMBERS)
  })

  test.each<[string, unknown, Record<string, unknown>]>([
    ['no type', { enum: ['a', null] }, {}],
    ['two types', { type: ['string', 'null'], enum: ['a', null] }, {}],
    ['a named enum', ref('E'), { E: { enum: ['a', null] } }],
  ])('the items of a list, by %s: null can be in the data', async (_, items, more) => {
    const parts = await partsOf({ type: 'array', items }, true, more)
    expect(parts.schema).toBe("a: { type: 'array', items: { enum: ['a', null] } }")
    expect(parts.model).toBe("a?: ('a' | null)[] | null")
    expect(parts.control).toBe('checkbox-group')
  })

  test('only null: a constant, and a list of it has no field', async () => {
    expect((await partsOf({ enum: [null] })).schema).toBe('a: { const: null }')
    const { warnings } = await partsOf({ type: 'array', items: { enum: [null] } })
    expect(warnings).toEqual([expect.stringContaining('the form has no field for "a"')])
  })

  test('a type with null and a list with no null: the contract does not accept null', async () => {
    const parts = await partsOf({ type: ['string', 'null'], enum: ['a', 'b'] })
    expect(parts.schema).toBe("a: { enum: ['a', 'b'] }")
    expect(parts.control).toBe('radio')
  })
})

describe('the choices of a boolean', () => {
  test('both values: a checkbox', async () => {
    for (const a of [{ type: 'boolean', enum: [true, false] }, { enum: [true, false] }]) {
      const parts = await partsOf(a)
      expect(parts.schema).toBe("a: { type: 'boolean' }")
      expect(parts.control).toBe('checkbox')
      expect(parts.text).not.toContain('@required')
    }
  })

  test.each([{ type: 'boolean', enum: [true] }, { type: 'boolean', const: true }, { const: true }])(
    'only true: a checkbox that must be on (%j)',
    async a => {
      const parts = await partsOf(a)
      expect(parts.schema).toBe("a: { type: 'boolean', const: true }")
      expect(parts.control).toBe('checkbox')
      expect(parts.start).toBe('{ a: false }')
      expect(parts.text).toContain('@required={{true}}')
    },
  )

  test('only true or null', async () => {
    const parts = await partsOf({ type: ['boolean', 'null'], enum: [true, null] })
    expect(parts.schema).toBe("a: { type: ['boolean', 'null'], enum: [true, null] }")
    expect(parts.text).not.toContain('@required')
  })
})

describe('a constant', () => {
  test.each<[unknown, string, string]>([
    [{ type: 'integer', const: 5 }, '5', '5'],
    [{ const: 5 }, '5', '5'],
    [{ const: false }, 'false', 'false'],
    [{ const: null }, 'null', 'null'],
    [{ const: '' }, "''", "''"],
    [{ const: { b: [1] } }, '{ b: [1] }', '{ b: [1] }'],
    [{ anyOf: [{ const: 5 }] }, '5', '5'],
  ])('%j has no field, a start value and its rule', async (a, type, value) => {
    const parts = await partsOf(a)
    expect(parts.model).toBe(`a?: ${type}`)
    expect(parts.schema).toBe(`a: { const: ${value} }`)
    expect(parts.start).toBe(`{ a: ${value} }`)
    expect(parts.control).toBeUndefined()
    expect(parts.text).not.toContain('@for="a"')
    expect(parts.warnings).toEqual([])
  })

  test('an optional one has no start value', async () => {
    expect((await partsOf({ const: 5 }, false)).start).toBe('{}')
  })

  test.each<[object, string]>([
    [{ const: 'x' }, "'x'"],
    [{ type: 'string', const: 'x' }, "'x'"],
    [{ const: 5 }, '5'],
    [{ const: false }, 'false'],
  ])('%j or null is a choice with a blank: the form does not pick one', async (constant, value) => {
    const parts = await partsOf({ anyOf: [constant, { type: 'null' }] })
    expect(parts.model).toBe(`a?: ${value} | null`)
    expect(parts.schema).toContain(`enum: [${value}, null]`)
    expect(parts.start).toBe('{ a: null }')
    expect(parts.control).toBe('select')
    expect(optionsIn(parts.text)).toContain(`[{ value: ${value}, label: `)
    expect(parts.warnings).toEqual([])
  })

  test('its default is the start value, and `nullable` counts too', async () => {
    const parts = await partsOf({ anyOf: [{ const: 'x' }, { type: 'null' }], default: 'x' })
    expect(parts.start).toBe("{ a: 'x' }")
    const { control } = await partsOf({ type: 'string', const: 'x', nullable: true })
    expect(control).toBe('select')
  })

  test('an object or null has no field, and gives a warning', async () => {
    const parts = await partsOf({ anyOf: [{ const: { b: 1 } }, { type: 'null' }] })
    expect(parts.warnings).toEqual([expect.stringContaining('the form has no field for "a"')])
  })
})

describe('choices of more than one kind', () => {
  test('each option keeps its JSON type', async () => {
    const parts = await partsOf({ enum: ['auto', 0, 1.5, true] })
    expect(parts.model).toBe("a?: 'auto' | 0 | 1.5 | true | null")
    expect(parts.schema).toBe("a: { enum: ['auto', 0, 1.5, true] }")
    expect(optionsIn(parts.text)).toBe(
      "[ { value: 'auto', label: 'Auto' }, { value: 0, label: '0' }, { value: 1.5, label: '1.5' }, { value: true, label: 'True' } ]",
    )
  })

  test('a value that the type or another list does not accept is not an option', async () => {
    const wrong = await partsOf({ type: 'integer', enum: [1, 'x', 2.5, 2] })
    expect(wrong.schema).toBe('a: { enum: [1, 2] }')
    const Level = { type: 'integer', enum: [1, 2, 3] }
    const less = await partsOf({ allOf: [ref('Level')], enum: [2, 3, 4] }, true, { Level })
    expect(less.schema).toBe('a: { enum: [2, 3] }')
  })

  test.each<[string, unknown]>([
    ['an object', { enum: ['a', { b: 1 }] }],
    ['a list', { enum: [[1], [2]] }],
    ['two values with one text', { enum: [1, '1'] }],
    ['no value', { type: 'integer', enum: ['x'] }],
  ])('%s: a control cannot show it, so there is no field, and a warning', async (_, a) => {
    const { text, warnings } = await one(a)
    expect(text).not.toContain('@for="a"')
    expect(warnings).toEqual([expect.stringContaining('A: the form has no field for "a"')])
  })
})

describe('the other targets', () => {
  test('they do not change when the forms are on', async () => {
    const A = object({
      level: { type: 'integer', enum: [1, 2] },
      state: { type: ['string', 'null'], enum: ['a', null] },
      five: { type: 'integer', const: 5 },
      address: { type: ['object', 'null'], properties: { city: { type: 'string' } } },
    })
    const run = (targets: Array<'millwork' | 'real-enums' | 'formwright' | 'formwright-forms'>) =>
      generate(
        { source: { path: 'api.json' }, targets },
        { read: () => JSON.stringify(api({ A })), warn: () => {}, format: (text: string) => text },
      )
    const without = await run(['millwork', 'real-enums', 'formwright'])
    const all = await run(['millwork', 'real-enums', 'formwright', 'formwright-forms'])
    for (const [path, text] of without) expect(all.get(path)).toBe(text)
  })
})
