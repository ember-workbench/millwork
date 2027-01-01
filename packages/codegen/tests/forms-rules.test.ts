// The rules of a plain value of a form: also behind a `$ref`, in an `allOf`, or next to `null`.
import { describe, expect, test } from 'vitest'

import { api, constantOf, forms, object } from './forms-helpers.js'

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
const both = (...allOf: object[]) => ({ allOf })
const orNull = (schema: object) => ({ anyOf: [schema, { type: 'null' }] })
const Sku = { type: 'string', pattern: '^x', minLength: 2 }
const Qty = { type: 'integer', minimum: 1, maximum: 9 }

/** What a form has for the property `a`. */
async function partsOf(a: unknown, more: Record<string, unknown> = {}, openapi = '3.1.0') {
  const A = object({ a }, { required: ['a'] })
  const { text, warnings } = await forms({ ...api({ A, ...more }), openapi })
  return {
    schema: /properties: \{ a: (.*) \}(?:, required: \['a'\])? \}$/.exec(
      constantOf(text, 'aSchema') ?? '',
    )?.[1],
    field: /<f\.Field\s+([^>]*?)\s*\/>/.exec(text)?.[1]?.replace(/\s+/g, ' '),
    model: /\n {2}(a\??: .*)\n/.exec(text)?.[1],
    start: /AFormModel => \((.*)\)/.exec(text)?.[1],
    warnings,
    text,
  }
}

describe('the rules of a value', () => {
  test.each<[string, unknown, Record<string, unknown>, string]>([
    ['anyOf with null', orNull(Qty), {}, "{ type: ['integer', 'null'], minimum: 1, maximum: 9 }"],
    [
      'oneOf with null',
      { oneOf: [{ type: 'null' }, { type: 'number', multipleOf: 0.5 }] },
      {},
      "{ type: ['number', 'null'], multipleOf: 0.5 }",
    ],
    ['a named text', ref('Sku'), { Sku }, "{ type: 'string', minLength: 2, pattern: '^x' }"],
    ['a named number', ref('Qty'), { Qty }, "{ type: 'integer', minimum: 1, maximum: 9 }"],
    [
      'a named value or null',
      orNull(ref('Sku')),
      { Sku },
      "{ type: ['string', 'null'], minLength: 2, pattern: '^x' }",
    ],
    [
      'a named value that can be null',
      ref('N'),
      { N: { ...Sku, type: ['string', 'null'] } },
      "{ type: ['string', 'null'], minLength: 2, pattern: '^x' }",
    ],
    [
      'a named anyOf',
      ref('N'),
      { N: orNull(ref('Qty')), Qty },
      "{ type: ['integer', 'null'], minimum: 1, maximum: 9 }",
    ],
    [
      'an allOf with one part',
      { allOf: [ref('Sku')] },
      { Sku },
      "{ type: 'string', minLength: 2, pattern: '^x' }",
    ],
    [
      'an allOf of two parts',
      { allOf: [{ type: 'integer', minimum: 1 }, { maximum: 9 }] },
      {},
      "{ type: 'integer', minimum: 1, maximum: 9 }",
    ],
    [
      'a name for a name',
      ref('B'),
      { B: ref('Qty'), Qty },
      "{ type: 'integer', minimum: 1, maximum: 9 }",
    ],
    [
      'rules next to the anyOf',
      { ...orNull({ type: 'integer' }), minimum: 1, title: 'The title' },
      {},
      "{ type: ['integer', 'null'], minimum: 1, title: 'The title' }",
    ],
    [
      'a type next to the anyOf',
      { type: ['integer', 'null'], ...orNull({ minimum: 1 }) },
      {},
      "{ type: ['integer', 'null'], minimum: 1 }",
    ],
    [
      'a named list',
      ref('Rows'),
      { Rows: { type: 'array', minItems: 2, items: ref('Row') }, Row: object({ b: Sku }) },
      "{ type: 'array', items: rowSchema, minItems: 2 }",
    ],
    [
      'a named boolean that can be null',
      ref('Flag'),
      { Flag: { type: ['boolean', 'null'] } },
      "{ type: ['boolean', 'null'] }",
    ],
  ])('%s', async (_, a, more, schema) => {
    const parts = await partsOf(a, more)
    expect(parts.schema).toBe(schema)
    expect(parts.warnings).toEqual([])
  })

  test('a oneOf of two options that both accept null does not accept null', async () => {
    const Name = { type: ['string', 'null'], minLength: 2 }
    const [one, any] = ['oneOf', 'anyOf'].map(word => ({ [word]: [ref('Name'), { type: 'null' }] }))
    expect((await partsOf(one, { Name })).schema).toBe("{ type: 'string', minLength: 2 }")
    expect((await partsOf(any, { Name })).schema).toBe("{ type: ['string', 'null'], minLength: 2 }")
  })

  test('a constant or null, also behind a $ref: a choice with one option', async () => {
    for (const a of [orNull({ const: 'x' }), orNull(ref('X')), ref('Y')]) {
      const parts = await partsOf(a, { X: { const: 'x' }, Y: orNull(ref('X')) })
      expect(parts.schema).toBe("{ enum: ['x', null] }")
      expect(parts.start).toBe('{ a: null }')
      expect(parts.field).toContain('@control="select"')
      expect(parts.warnings).toEqual([])
    }
  })

  test('a oneOf with only null in two options: no value passes, so there is no field', async () => {
    const parts = await partsOf({ oneOf: [{ type: 'null' }, { const: null }] })
    expect(parts.schema).toBeUndefined()
    expect(parts.warnings).toEqual([
      'A: the form has no field for "a"; give one in the block of the form',
    ])
  })

  test('null of a named value: the start value, the model and the mark', async () => {
    const parts = await partsOf(ref('N'), { N: { type: ['string', 'null'] } })
    expect(parts.start).toBe('{ a: null }')
    expect(parts.model).toBe('a?: string | null')
    expect(parts.field).toBe('@for="a" @label="A"')
  })

  test('the control has the same rules', async () => {
    const number = await partsOf(orNull({ ...Qty, multipleOf: 2 }))
    expect(number.field).toBe(
      '@for="a" @control="number" @min={{1}} @max={{9}} @step={{2}} @label="A"',
    )
    const long = await partsOf(ref('Long'), { Long: { type: 'string', maxLength: 500 } })
    expect(long.field).toContain('@control="textarea"')
  })
})

describe('more than one part: the strictest rule', () => {
  test.each<[string, object, string]>([
    [
      'bounds',
      both({ type: 'integer', minimum: 1, maximum: 9 }, { minimum: 3, maximum: 20 }),
      "{ type: 'integer', minimum: 3, maximum: 9 }",
    ],
    [
      'a bound and an exclusive bound',
      both({ type: 'number', minimum: 1 }, { exclusiveMinimum: 1 }, { exclusiveMinimum: 0 }),
      "{ type: 'number', minimum: 1, exclusiveMinimum: 1 }",
    ],
    [
      'lengths',
      both({ type: 'string', minLength: 1, maxLength: 9 }, { minLength: 3, maxLength: 5 }),
      "{ type: 'string', minLength: 3, maxLength: 5 }",
    ],
    [
      'steps',
      both({ type: 'number', multipleOf: 0.4 }, { multipleOf: 0.6 }),
      "{ type: 'number', multipleOf: 1.2 }",
    ],
    [
      'steps of integers',
      both({ type: 'integer', multipleOf: 4 }, { multipleOf: 6 }),
      "{ type: 'integer', multipleOf: 12 }",
    ],
    [
      'two patterns',
      both({ type: 'string', pattern: '^x' }, { pattern: 'y$' }, { pattern: '^x' }),
      "{ type: 'string', pattern: '^x', anyOf: [{ pattern: 'y$' }] }",
    ],
    [
      'number and integer',
      both({ type: 'number' }, { type: 'integer', minimum: 1 }),
      "{ type: 'integer', minimum: 1 }",
    ],
    [
      'a format in one part',
      both({ type: 'string', maxLength: 9 }, { format: 'date' }),
      "{ type: 'string', format: 'date', maxLength: 9 }",
    ],
    [
      'two formats',
      both({ type: 'string', format: 'uri' }, { format: 'email' }),
      "{ type: 'string', format: 'uri', anyOf: [{ format: 'email' }] }",
    ],
    [
      'a list and a bound',
      both({ type: 'integer', enum: [1, 2, 3] }, { minimum: 2 }),
      '{ enum: [2, 3] }',
    ],
  ])('%s', async (_, a, schema) => {
    const parts = await partsOf(a)
    expect(parts.schema).toBe(schema)
    expect(parts.warnings).toEqual([])
  })

  test('the boolean flags of OpenAPI 3.0 count in their own part', async () => {
    const Low = { type: 'number', minimum: 5, exclusiveMinimum: true }
    const parts = await partsOf(both(ref('Low'), { minimum: 1, maximum: 9 }), { Low }, '3.0.3')
    expect(parts.schema).toBe("{ type: 'number', minimum: 1, maximum: 9, exclusiveMinimum: 5 }")
  })

  test.each<[string, object]>([
    ['bounds', both({ type: 'integer', minimum: 5 }, { maximum: 1 })],
    ['an exclusive bound', both({ type: 'number', minimum: 5 }, { exclusiveMaximum: 5 })],
    ['no integer in the range', both({ type: 'integer', minimum: 1.2 }, { maximum: 1.8 })],
    ['no step in the range', both({ type: 'integer', multipleOf: 7 }, { minimum: 8, maximum: 13 })],
    [
      'no step above a limit',
      both({ type: 'integer', multipleOf: 5 }, { exclusiveMinimum: 5, maximum: 9 }),
    ],
    [
      'no step below a limit',
      both({ type: 'integer', multipleOf: 5 }, { minimum: 6, exclusiveMaximum: 10 }),
    ],
    ['lengths', both({ type: 'string', minLength: 5 }, { maxLength: 1 })],
    ['types', both({ type: 'string' }, { type: 'integer' })],
    ['a list with no value', both({ enum: [1, 2] }, { minimum: 5 })],
    ['a constant', both({ const: 'x' }, { minLength: 2 })],
    ['a constant next to a $ref', { ...ref('Sku'), const: 'y' }],
  ])('two parts that no value can pass (%s): no field, and the warning', async (_, a) => {
    const { text, warnings } = await partsOf(a, { Sku })
    expect(text).not.toContain('@for="a"')
    expect(warnings).toEqual([
      'A: the form has no field for "a"; give one in the block of the form',
    ])
  })

  test('a value that is just in the range has a field', async () => {
    const parts = await partsOf(
      both({ type: 'integer', multipleOf: 5 }, { minimum: 5, maximum: 9 }),
    )
    expect(parts.schema).toBe("{ type: 'integer', minimum: 5, maximum: 9, multipleOf: 5 }")
  })

  test('one schema that no value can pass stays as it is', async () => {
    const parts = await partsOf({ type: 'integer', minimum: 5, maximum: 1 })
    expect(parts.schema).toBe("{ type: 'integer', minimum: 5, maximum: 1 }")
    expect(parts.warnings).toEqual([])
  })
})

describe('the keywords next to a $ref', () => {
  const a = { ...ref('Sku'), minLength: 5, title: 'The title' }

  test('OpenAPI 3.1: they count', async () => {
    expect((await partsOf(a, { Sku })).schema).toBe(
      "{ type: 'string', minLength: 5, pattern: '^x', title: 'The title' }",
    )
  })

  test('OpenAPI 3.0: they do not count, but the text and `nullable` do', async () => {
    const parts = await partsOf({ ...a, nullable: true }, { Sku }, '3.0.3')
    expect(parts.schema).toBe(
      "{ type: ['string', 'null'], minLength: 2, pattern: '^x', title: 'The title' }",
    )
    const integer = "{ type: 'integer', minimum: 1, maximum: 9 }"
    for (const more of [{ enum: [1] }, { const: 1 }, { type: 'string', enum: ['a'] }]) {
      const parts = await partsOf(ref('N'), { N: { ...ref('Qty'), ...more }, Qty }, '3.0.3')
      expect(parts.schema).toBe(integer)
      expect((await partsOf({ ...ref('Qty'), ...more }, { Qty }, '3.0.3')).schema).toBe(integer)
    }
  })

  test('draft-07: they do not count', async () => {
    const document = {
      $schema: 'http://json-schema.org/draft-07/schema#',
      ...object({ a: { $ref: '#/definitions/Sku', minLength: 5 } }),
      definitions: { Sku },
    }
    const { text } = await forms(document, { source: { path: 'a.schema.json' } })
    expect(constantOf(text, 'aSchema')).toContain(
      "a: { type: 'string', minLength: 2, pattern: '^x' }",
    )
  })
})

describe('a value in a part with logic', () => {
  const Tags = { type: 'array', items: { type: 'string', enum: ['a', 'b'] }, maxItems: 2 }
  const Union = { oneOf: [object({ b: { type: 'string' } }), object({ c: { type: 'string' } })] }
  const named = { Sku, Qty, Tags, Union, Any: { maxLength: 2 }, Five: { const: 5 } }
  const rules = [{ minLength: 3 }, { enum: ['xy'] }]
  /** An object with more than one schema stays as it is: the form shows its fields. */
  const objects = [
    both({ type: 'object', additionalProperties: { type: 'string' } }, { minProperties: 1 }),
    both({ properties: { b: { type: 'string' } } }, { title: 'B' }),
    both({ required: ['b'] }, { title: 'B' }),
  ]
  const notThree = { ...Qty, type: ['integer', 'null'], anyOf: [{ not: { const: 3 } }] }

  /** The schema of `a` that `<SchemaFields>` gets. */
  async function logicOf(a: unknown, more: Record<string, unknown> = {}, openapi = '3.1.0') {
    const then = { properties: { a } }
    const A = object({ on: { type: 'boolean' } }, { if: { required: ['on'] }, then })
    const { text } = await forms({ ...api({ A, ...more }), openapi })
    const logic = new Function(`return ${constantOf(text, 'aLogic')}`)()
    return logic.allOf[0].then.properties.a
  }

  test.each<[string, unknown, object]>([
    ['a named one', ref('Sku'), Sku],
    [
      'one that can be null has a type, so it gets its control',
      { ...orNull(ref('Qty')), title: 'T' },
      { ...Qty, title: 'T', type: ['integer', 'null'] },
    ],
    [
      'the strictest rule next to a $ref',
      { ...ref('Qty'), minimum: 0, maximum: 5 },
      { type: 'integer', minimum: 1, maximum: 5 },
    ],
    [
      'a rule with no strictest value stays',
      { ...ref('Qty'), not: { const: 3 }, minimum: 0 },
      { ...Qty, not: { const: 3 } },
    ],
    [
      'two rules with no strictest value',
      { allOf: [{ ...Qty, not: { const: 3 } }, { not: { const: 4 } }] },
      { ...Qty, anyOf: [{ allOf: [{ not: { const: 3 } }, { not: { const: 4 } }] }] },
    ],
    [
      'a choice of rules next to a $ref',
      { ...ref('Qty'), oneOf: [{ minimum: 5 }, { multipleOf: 2 }] },
      { ...Qty, anyOf: [{ oneOf: [{ minimum: 5 }, { multipleOf: 2 }] }] },
    ],
    [
      'two patterns',
      { ...ref('Sku'), pattern: 'y$' },
      { ...Sku, pattern: 'y$', anyOf: [{ pattern: '^x' }] },
    ],
    [
      'an allOf',
      { allOf: [ref('Sku'), { maxLength: 9 }], title: 'T' },
      { ...Sku, maxLength: 9, title: 'T' },
    ],
    [
      'a pattern that JavaScript cannot read, or null',
      orNull({ type: 'string', pattern: '(?i)^x' }),
      { type: ['string', 'null'] },
    ],
    ['not, or null', orNull({ ...Qty, not: { const: 3 } }), notThree],
    ['a named list', { ...ref('Tags'), maxItems: 5 }, Tags],
    [
      'a named list with a stricter rule',
      { ...ref('Tags'), maxItems: 1 },
      { ...Tags, maxItems: 1 },
    ],
    ['a list or null', orNull(ref('Tags')), { ...Tags, type: ['array', 'null'] }],
    [
      'two rules for the items',
      { allOf: [ref('Tags'), { uniqueItems: true, items: { maxLength: 1 } }] },
      { ...Tags, anyOf: [{ uniqueItems: true, items: { maxLength: 1 } }] },
    ],
    [
      'a value with no type',
      { ...ref('Any'), maxLength: 9, title: 'T' },
      { maxLength: 2, title: 'T' },
    ],
    [
      'two options with no type that both accept null',
      { oneOf: [{ maxLength: 2 }, { type: 'null' }] },
      { maxLength: 2, anyOf: [{ not: { type: 'null' } }] },
    ],
    [
      'an allOf with no type',
      { allOf: [ref('Any'), { pattern: '^x' }] },
      { maxLength: 2, pattern: '^x' },
    ],
    [
      'the items with the values give the options',
      { ...ref('Tags'), items: { maxLength: 1 } },
      { ...Tags, anyOf: [{ items: { maxLength: 1 } }] },
    ],
    [
      'two patterns and a choice with no type',
      { ...ref('Any'), allOf: [{ pattern: '^x' }, { pattern: 'y$' }], anyOf: rules },
      {
        maxLength: 2,
        pattern: '^x',
        allOf: [{ pattern: '^x' }, { pattern: 'y$' }],
        anyOf: [{ allOf: [{ pattern: 'y$' }, { anyOf: rules }] }],
      },
    ],
    ['a union or null', orNull(ref('Union')), orNull(Union)],
    ...objects.map(a => ['an object with a rule', a, a] as [string, unknown, object]),
    [
      'null, when no other value can pass',
      { anyOf: [both(Qty, { minimum: 10 }), { type: 'null' }] },
      { enum: [null], 'x-formwright': { hidden: true } },
    ],
    ['a constant with no type', { ...ref('Five'), minimum: 1 }, { minimum: 1, enum: [5] }],
    [
      'a choice',
      orNull({ type: 'string', enum: ['a', 'b'] }),
      { type: ['string', 'null'], enum: ['a', 'b', null] },
    ],
  ])('%s', async (_, a, schema) => {
    expect(await logicOf(a, named)).toEqual(schema)
  })

  test('OpenAPI 3.0: a rule next to the $ref of a list or of a value with no type', async () => {
    expect(await logicOf({ ...ref('Tags'), maxItems: 1 }, named, '3.0.3')).toEqual(Tags)
    expect(await logicOf({ ...ref('Any'), maxLength: 1 }, named, '3.0.3')).toEqual({ maxLength: 2 })
    expect(await logicOf({ ...ref('Any'), enum: ['a'] }, named, '3.0.3')).toEqual({ maxLength: 2 })
    const not = { ...ref('Any'), not: { const: 'a' } }
    expect(await logicOf(not, named, '3.0.3')).toEqual({ maxLength: 2 })
    const inner = { allOf: [{ ...ref('Any'), minLength: 1 }] }
    expect(await logicOf(inner, named, '3.0.3')).toEqual({ maxLength: 2 })
    const list = { ...ref('Tags'), uniqueItems: true, items: { maxLength: 1 } }
    expect(await logicOf(list, named, '3.0.3')).toEqual(Tags)
  })

  test.each<[string, object]>([
    ['type', { type: 'integer' }],
    ['format', { format: 'email' }],
    ['const', { const: 'a' }],
  ])('OpenAPI 3.0: %s next to a $ref does not count', async (_, rule) => {
    expect(await logicOf({ ...ref('Any'), ...rule }, named, '3.0.3')).toEqual({ maxLength: 2 })
  })

  const listRules = {
    additionalItems: false,
    contains: { const: 'x' },
    maxContains: 1,
    minContains: 1,
    prefixItems: [{ const: 'x' }],
    unevaluatedItems: false,
    uniqueItems: true,
  }

  test.each(Object.entries(listRules))(
    'the rule %s of a list: each part keeps its own, and in OpenAPI 3.0 it does not count',
    async (word, rule) => {
      expect(await logicOf({ ...ref('Tags'), [word]: rule }, named, '3.0.3')).toEqual(Tags)
      const a = { allOf: [ref('Tags'), { [word]: rule }] }
      expect(await logicOf(a, named)).toEqual({ ...Tags, anyOf: [{ [word]: rule }] })
    },
  )

  test.each<[string, unknown]>([
    ['bounds', both(Qty, { minimum: 10 })],
    ['a list of values', both({ enum: [1, 2] }, { minimum: 5 })],
    ['a constant next to a $ref', { ...ref('Five'), minimum: 7 }],
  ])('no value can pass (%s): no field, and the warning', async (_, a) => {
    const then = { properties: { a, b: { const: true } } }
    const fields = { on: { type: 'boolean' } }
    const logic = { if: { required: ['on'] }, then }
    const { text, warnings } = await forms(api({ ...named, A: object(fields, logic) }))
    expect(constantOf(text, 'aLogic')).toContain(
      'a: { enum: [], "x-formwright": { hidden: true } }',
    )
    const warning = 'A: the form has no field for "a"; give one in the block of the form'
    expect(warnings).toEqual([warning])
    // The object has a field for the property: the part only refuses its value.
    const own = await forms(api({ ...named, A: object({ ...fields, a: Qty }, logic) }))
    expect(own.warnings).toEqual([])
    const choice = { 'x-millwork': 'codec:latlng', oneOf: [object({ a }), object({ c: Sku })] }
    expect((await forms(api({ ...named, A: object({ choice }) }))).warnings).toEqual([warning])
  })

  test('a value that the contract hides on purpose gives no warning', async () => {
    const a = { enum: ['x'], 'x-formwright': { hidden: true } }
    const A = object(
      { on: { type: 'boolean' } },
      { dependentSchemas: { on: { properties: { a } } } },
    )
    expect((await forms(api({ A }))).warnings).toEqual([])
  })

  test('no value can pass: the form has no helper for a checkbox', async () => {
    const then = { properties: { a: both({ enum: [1, 2] }, { minimum: 5 }) } }
    const A = object({ on: { type: 'boolean' } }, { if: { required: ['on'] }, then })
    expect((await forms(api({ A }))).text).not.toContain('tickAdapter')
  })

  test('a rule that leads back to its object has an end', async () => {
    const B = object({ code: { ...ref('Sku'), not: ref('B') } }, { title: 'B' })
    const A = object({ on: { type: 'boolean' } }, { if: { required: ['on'] }, then: ref('B') })
    const { text } = await forms(api({ A, B, Sku }))
    expect(text).toContain("pattern: '^x'")
  })

  test('a named one keeps the order of the contract', async () => {
    expect(Object.keys(await logicOf(ref('Sku'), { Sku }))).toEqual(Object.keys(Sku))
  })

  test('OpenAPI 3.0: `nullable` next to a $ref counts, and a rule does not', async () => {
    const a = { ...ref('Qty'), nullable: true, minimum: 5 }
    expect(await logicOf(a, { Qty }, '3.0.3')).toEqual({ ...Qty, type: ['integer', 'null'] })
  })
})

test('a union: each value of an option has a schema with no allOf, so it has its control', async () => {
  const kind = (name: string, a: unknown) =>
    object({ kind: { const: name }, [name]: a }, { required: ['kind', name] })
  const schemas = {
    Sku,
    X: kind('x', { ...ref('Sku'), pattern: 'y$' }),
    Y: kind('y', both({ type: 'string', format: 'uri' }, { format: 'email' })),
  }
  const pay = { oneOf: [ref('X'), ref('Y')], discriminator: { propertyName: 'kind' } }
  const { text } = await forms(api({ ...schemas, A: object({ pay }) }))
  expect(constantOf(text, 'xSchema')).toContain("pattern: 'y$', anyOf: [{ pattern: '^x' }] }")
  expect(constantOf(text, 'ySchema')).toContain("format: 'uri', anyOf: [{ format: 'email' }] }")
})

test('a limit that JavaScript writes with an exponent has no exponent in the template', async () => {
  const field = async (a: object) => (await partsOf(orNull({ type: 'number', ...a }))).field
  expect(await field({ multipleOf: 1.5e-7, minimum: -1e-9, maximum: 1e21 })).toBe(
    '@for="a" @control="number" @min={{-0.000000001}} @max={{1000000000000000000000}} @step={{0.00000015}} @label="A"',
  )
  // `toFixed` has no text for it.
  expect(await field({ multipleOf: 1e-120, maximum: 0.5 })).toBe(
    '@for="a" @control="number" @max={{0.5}} @label="A"',
  )
})

describe('a value with a codec', () => {
  test('a named date, with null', async () => {
    const parts = await partsOf(ref('Day'), { Day: { type: ['string', 'null'], format: 'date' } })
    expect(parts.schema).toBe("{ type: ['string', 'null'], format: 'date' }")
    expect(parts.field).toBe('@for="a" @control="date" @label="A"')
  })

  test('a named text with a codec mark keeps its rules', async () => {
    const Price = { type: 'string', pattern: '^[0-9.]+$', 'x-millwork': 'codec:decimal' }
    const parts = await partsOf(orNull(ref('Price')), { Price })
    expect(parts.schema).toBe("{ type: ['string', 'null'], pattern: '^[0-9.]+$' }")
  })

  test('the type of the contract counts, and not the one of the codec', async () => {
    const Price = { type: 'number', minimum: 1, 'x-millwork': 'codec:decimal' }
    const parts = await partsOf(ref('Price'), { Price })
    expect(parts.schema).toBe("{ type: 'number', minimum: 1 }")
    expect(parts.field).toContain('@control="number"')
  })

  test('money behind the same shapes stays money', async () => {
    const Money = object({ amount: { type: 'integer' }, currency: { type: 'string' } })
    for (const a of [ref('Money'), orNull(ref('Money')), { allOf: [ref('Money')] }]) {
      expect((await partsOf(a, { Money })).text).toContain('<f2.Field @for="amount"')
    }
  })
})

describe('a rule that a form cannot check', () => {
  test.each<[string, object, string]>([
    ['a format', { type: 'string', format: 'idn-hostname' }, '"format: idn-hostname"'],
    ['not', { type: 'string', not: { const: 'x' } }, '"not"'],
    ['both', { type: 'string', format: 'iri', not: {} }, '"format: iri" and "not"'],
    ['a list', { type: 'array', items: object({ b: Sku }), uniqueItems: true }, '"uniqueItems"'],
    [
      'a second choice',
      { type: 'integer', oneOf: [{ minimum: 1 }], anyOf: [{ maximum: 9 }] },
      '"anyOf"',
    ],
  ])('%s behind a $ref gives a warning', async (_, N, rules) => {
    const { warnings } = await partsOf(ref('N'), { N })
    expect(warnings).toEqual([`A: the form does not check ${rules} of "a"`])
  })

  test('a pattern that JavaScript cannot read gives a warning, and does not stop the form', async () => {
    const parts = await partsOf(orNull({ type: 'string', pattern: '(?i)^x', minLength: 2 }))
    expect(parts.schema).toBe("{ type: ['string', 'null'], minLength: 2 }")
    expect(parts.warnings).toEqual(['A: the form does not check "pattern" of "a"'])
  })

  test('a choice in one part, and a format in another: each option passes, or has its error', async () => {
    const parts = await partsOf({ allOf: [{ enum: ['', 'x', '2026-01-31'] }, { format: 'date' }] })
    expect(parts.schema).toBe("{ enum: ['x', '2026-01-31'], anyOf: [{ format: 'date' }] }")
  })

  test('a format that the validator knows is in the schema', async () => {
    const parts = await partsOf(ref('Host'), { Host: { type: 'string', format: 'hostname' } })
    expect(parts.schema).toBe("{ type: 'string', format: 'hostname' }")
    expect(parts.warnings).toEqual([])
  })

  test('a format that is only a hint gives no warning', async () => {
    const Id = { type: 'integer', format: 'int64' }
    const Key = { type: 'string', format: 'password' }
    for (const N of [Id, Key]) expect((await partsOf(ref('N'), { N })).warnings).toEqual([])
  })
})

describe('a pattern that JavaScript cannot read', () => {
  const code = { type: 'string', pattern: '(?i)^x', minLength: 2 }
  const warning = 'A: the form does not check "pattern" of "a"'

  test('in the only schema of a text: the form works, and the run gives a warning', async () => {
    const parts = await partsOf({ ...code, title: 'Code' })
    expect(parts.schema).toBe("{ type: 'string', minLength: 2, title: 'Code' }")
    expect(parts.warnings).toEqual([warning])
    expect((await partsOf({ ...code, pattern: '^x' })).warnings).toEqual([])
  })

  test.each<[string, unknown]>([
    ['in a part with logic', code],
    ['the same, behind a $ref', ref('Code')],
    ['the same, or null', orNull(ref('Code'))],
  ])('%s', async (_, a) => {
    const then = { properties: { a } }
    const A = object({ on: { type: 'boolean' } }, { if: { required: ['on'] }, then })
    const { text, warnings } = await forms(api({ A, Code: code }))
    expect(text).toContain('minLength: 2')
    expect(text).not.toContain('(?i)')
    expect(warnings).toEqual([warning])
  })

  test('in a choice with no discriminator, and next to the $ref of an object', async () => {
    const B = object({ code }, { title: 'B' })
    const C = object({ c: { type: 'string' } }, { title: 'C' })
    for (const a of [
      { 'x-millwork': 'codec:latlng', oneOf: [B, C] },
      { ...ref('B'), if: { required: ['code'] }, then: { required: ['c'] } },
    ]) {
      const { text, warnings } = await forms(api({ A: object({ a }), B }))
      expect(text).toContain('minLength: 2')
      expect(text).not.toContain('(?i)')
      expect(warnings).toEqual(['A: the form does not check "pattern" of "code"'])
    }
  })

  test('a value or a name that only looks like a pattern stays', async () => {
    const then = {
      properties: {
        pattern: { type: 'string', enum: ['(?i)'] },
        b: { const: { pattern: '(?i)' } },
      },
    }
    const A = object({ on: { type: 'boolean' } }, { if: { required: ['on'] }, then })
    const { text, warnings } = await forms(api({ A }))
    expect(constantOf(text, 'aLogic')).toContain("pattern: { type: 'string', enum: ['(?i)'] }")
    expect(constantOf(text, 'aLogic')).toContain("b: { const: { pattern: '(?i)' } }")
    expect(warnings).toEqual([])
  })
})

describe('a $ref that names itself', () => {
  test.each<[string, Record<string, unknown>]>([
    ['two names', { N: ref('M'), M: ref('N') }],
    ['a list of itself', { N: { type: 'array', items: ref('N') } }],
    ['an allOf', { N: { allOf: [ref('N')] } }],
    ['an anyOf with null', { N: orNull(ref('N')) }],
  ])('%s: the run stops with a clear error', async (_, more) => {
    await expect(partsOf(ref('N'), more)).rejects.toThrow(/\$ref names itself: #\/components/)
  })
})

test('two names for one part are not a loop', async () => {
  const D = { allOf: [object({ d: { type: 'string' } })] }
  const Two = (name: string) => ({ allOf: [ref('D'), object({ [name]: Sku })] })
  const A = { allOf: [ref('B'), ref('C')] }
  const { text } = await forms(api({ A, B: Two('b'), C: Two('c'), D }))
  for (const name of ['b', 'c', 'd']) expect(text).toContain(`<f.Field @for="${name}"`)
})

test('an object with no type, or null, by a oneOf: the form accepts null', async () => {
  const Place = { properties: { city: { type: 'string' } } }
  const { text } = await partsOf({ oneOf: [ref('Place'), { type: 'null' }] }, { Place })
  expect(text).toContain('  a: PlaceFormModel | null\n')
})

describe('a form with an optional plain value', () => {
  const one = (a: unknown, more: Record<string, unknown> = {}) =>
    forms(api({ A: object({ a, name: { type: 'string' } }, { required: ['name'] }), ...more }))
  const seven = ['a', 'b', 'c', 'd', 'e', 'f', 'g']

  test.each<[string, unknown]>([
    ['a number', { type: 'integer' }],
    ['a number with a fraction', { type: 'number' }],
    ['a text with a rule', { type: 'string', minLength: 2 }],
    ['a text with a pattern', { type: 'string', pattern: '^x' }],
    ['a text with a format', { type: 'string', format: 'date' }],
    ['a text with a format that can be null', { type: ['string', 'null'], format: 'date' }],
    ['a named text with a rule', ref('Sku')],
    ['a select', { type: 'string', enum: seven }],
    ['a list with a limit', { type: 'array', items: { type: 'string', enum: seven }, minItems: 1 }],
  ])('%s: the form can leave out a cleared value', async (_, a) => {
    const { text } = await one(a, { Sku })
    expect(text).toContain('validator = clearedSchema<AFormModel>(aSchema, { context: this })')
    expect(text).toContain('@onSubmit={{this.validator.saver @onSubmit}}')
    expect(text).toContain('@model={{@model}}')
    expect(text).not.toContain('groupOf')
  })

  test.each<[string, unknown]>([
    ['a text with no rule', { type: 'string' }],
    ['a text with a pattern that an empty text matches', { type: 'string', pattern: '^x?$' }],
    ['a number that can be null', { type: ['integer', 'null'] }],
    ['a checkbox', { type: 'boolean' }],
    ['radio buttons', { type: 'string', enum: ['a', 'b'] }],
    ['radio buttons with numbers', { enum: [1, 2] }],
    ['the longest list of radio buttons', { type: 'string', enum: seven.slice(0, 4) }],
    ['radio buttons with a rule', { type: 'string', enum: ['aa', 'bb'], minLength: 2 }],
    ['a text with a pattern that JavaScript cannot read', { type: 'string', pattern: '(?i)^x' }],
    ['a list with no limit', { type: 'array', items: { type: 'string', enum: seven } }],
    ['a number or null with a rule for a text', { type: ['integer', 'null'], minLength: 2 }],
  ])('%s needs no helper', async (_, a) => {
    const { text } = await one(a)
    expect(text).toContain('validator = jsonSchema<AFormModel>')
  })

  test('a value that only the logic has', async () => {
    const logic = (then: unknown) => ({
      A: object({ on: { type: 'boolean' } }, { if: { required: ['on'] }, then }),
    })
    const code = { properties: { code: { type: 'string', minLength: 2 } } }
    const constant = { properties: { code: { const: 'x' } } }
    const nullable = { ...orNull({ type: 'string', minLength: 2 }) }
    const required = { properties: { code: nullable }, required: ['code'] }
    for (const part of [code, constant, required])
      expect((await forms(api(logic(part)))).text).toContain('clearedSchema<AFormModel>')
    expect((await forms(api(logic({ ...code, required: ['code'] })))).text).not.toContain(
      'clearedSchema',
    )
  })

  const then = (code: unknown, more: object = {}) =>
    forms(
      api({
        A: object(
          { on: { type: 'boolean' } },
          { if: { required: ['on'] }, then: { properties: { code }, ...more } },
        ),
      }),
    )
  const long = { minLength: 2 }
  const plain = { maxLength: 9 }

  test.each<[string, unknown]>([
    ['an allOf in an option', { anyOf: [plain, { allOf: [plain, long] }] }],
    ['an option of an anyOf', { anyOf: [plain, long] }],
    ['an option of a oneOf', { oneOf: [plain, long] }],
  ])('a rule of the logic in %s: the form can leave out a cleared value', async (_, code) => {
    expect((await then(code)).text).toContain('clearedSchema<AFormModel>')
  })

  test.each<[string, unknown]>([
    ['a constant that is a checkbox', { const: false }],
    ['a constant null', { const: null }],
    ['a constant that is an empty text', { const: '' }],
    ['radio buttons with a rule', { type: 'string', enum: ['aa', 'bb'], minLength: 2 }],
    ['a pattern that JavaScript cannot read', { type: 'string', pattern: '(?i)^x' }],
    ['options with no rule for an empty text', { anyOf: [plain, { pattern: '^x?$' }] }],
  ])('%s in the logic needs no helper', async (_, code) => {
    expect((await then(code)).text).toContain('validator = jsonSchema<AFormModel>')
  })

  test.each(['anyOf', 'oneOf'])('a required value of the logic with null in its %s', async word => {
    const required = { required: ['code'] }
    const code = (...options: object[]) => ({ [word]: options })
    const nullable = code(long, plain, { type: 'null' })
    expect((await then(nullable, required)).text).toContain('clearedSchema<AFormModel>')
    expect((await then(code(long, plain), required)).text).not.toContain('clearedSchema')
  })

  test('one module has one helper: the helper of a group does this too', async () => {
    const Place = object({ city: { type: 'string' } })
    const A = object({ count: { type: 'integer' } })
    const B = object({ place: ref('Place') })
    const { text } = await forms(
      api(
        { A, B, Place },
        {
          type: 'array',
          items: { oneOf: [ref('A'), ref('B')], discriminator: { propertyName: 'kind' } },
        },
      ),
    )
    expect(text).toContain('validator = groupedSchema<AFormModel>')
    expect(text).toContain('validator = groupedSchema<BFormModel>')
    expect(text).not.toContain('clearedSchema')
  })
})
