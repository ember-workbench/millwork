import { describe, expect, test } from 'vitest'

import { Shape, definitionOf, field, shape, shapeSchema, type ShapeArray } from '../../src/index.js'

class Tag extends Shape {
  static override type = 'rules-tag'
  @field(undefined, { rules: { pattern: '^[a-z]+$' } }) accessor name!: string
}

class Profile extends Shape {
  static override type = 'rules-profile'
  @field(undefined, { rules: { minLength: 2, maxLength: 5 } }) accessor handle!: string
  @field(undefined, { rules: { minimum: 0, maximum: 130, multipleOf: 1 } }) accessor age!: number
  @field(undefined, { optional: true, rules: { exclusiveMinimum: 0, exclusiveMaximum: 1 } })
  accessor ratio: number | undefined
  @field('email', { rules: { maxLength: 12 } }) accessor email!: string
  @field(Tag, { array: true, rules: { minItems: 1, maxItems: 2 } })
  accessor tags!: ShapeArray<Tag>
}

const issues = (input: unknown) => {
  const result = shapeSchema(Profile)['~standard'].validate(input)
  if (result instanceof Promise) throw new Error('sync')
  return 'issues' in result ? (result.issues ?? []) : []
}

const valid = {
  handle: 'joe',
  age: 40,
  email: 'a@b.co',
  tags: [{ name: 'x' }],
}

describe('field rules', () => {
  test('a value inside every rule gives no issue', () => {
    expect(issues(valid)).toEqual([])
  })

  test('each broken rule gives one issue with the field path and the rule name', () => {
    const found = issues({
      handle: 'j',
      age: 200.5,
      ratio: 1,
      email: 'someone@example.com',
      tags: [{ name: 'X' }, { name: 'y' }, { name: 'z' }],
    })
    expect(found.map(issue => [issue.path, issue.message])).toEqual([
      [['handle'], '[millwork] handle: minLength 2'],
      [['age'], '[millwork] age: maximum 130'],
      [['age'], '[millwork] age: multipleOf 1'],
      [['ratio'], '[millwork] ratio: exclusiveMaximum 1'],
      [['email'], '[millwork] email: maxLength 12'],
      [['tags'], '[millwork] tags: maxItems 2'],
      [['tags', 0, 'name'], '[millwork] tags.0.name: pattern ^[a-z]+$'],
    ])
  })

  test('a missing optional field skips its rules', () => {
    expect(issues({ ...valid, ratio: undefined })).toEqual([])
  })

  test('the JSON form takes the same rules, and both forms make the same definition', () => {
    const Json = shape({
      type: 'rules-tag',
      fields: [{ name: 'name', rules: { pattern: '^[a-z]+$' } }],
    })
    expect(definitionOf(Json)).toEqual(definitionOf(Tag))
  })

  test('rules are frozen JSON in the definition', () => {
    const definition = definitionOf(Profile).fields.find(f => f.name === 'handle')
    expect(definition?.rules).toEqual({ minLength: 2, maxLength: 5 })
    expect(Object.isFrozen(definition?.rules)).toBe(true)
  })
})

test('multipleOf is exact for decimal numbers', () => {
  const Cents = shape({
    type: 'rules-cents',
    fields: [{ name: 'price', rules: { multipleOf: 0.01 } }],
  })
  const issues = (price: number) => {
    const result = shapeSchema(Cents)['~standard'].validate({ price })
    return 'issues' in result ? result.issues?.length : 0
  }
  for (const price of [19.99, 0.3, -1.1, 0, 5, 1e21]) expect(issues(price), String(price)).toBe(0)
  for (const price of [1.005, 1e-7]) expect(issues(price), String(price)).toBe(1)
})

test('multipleOf accepts a number that code calculated from the limit', () => {
  for (const [multipleOf, n] of [
    [0.1, 0.1 * 7],
    [1.1, 1.1 * 3],
    [0.01, 0.01 * 35],
  ] as const) {
    const Calculated = shape({
      type: `rules-calculated-${multipleOf}`,
      fields: [{ name: 'n', rules: { multipleOf } }],
    })
    expect(shapeSchema(Calculated)['~standard'].validate({ n }), String(n)).not.toHaveProperty(
      'issues',
    )
  }
})

test('multipleOf with a limit that is not a usable number gives no error', () => {
  const at = (multipleOf: number) => {
    const Odd = shape({
      type: `rules-odd-${multipleOf}`,
      fields: [{ name: 'n', rules: { multipleOf } }],
    })
    return shapeSchema(Odd)['~standard'].validate({ n: 5 })
  }
  expect('issues' in at(0)).toBe(true)
  expect('issues' in at(Number.NaN)).toBe(true)
})
