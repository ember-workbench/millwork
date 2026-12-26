// What a generated form saves for an empty value: the helpers of the module run here.
import { describe, expect, test } from 'vitest'

import { api, forms, object } from './forms-helpers.js'
import { runtimeOf } from './forms-runtime.js'

const text = { type: 'string' }
const names = { type: 'array', items: { type: 'string', enum: ['mon', 'tue'] } }
const orNull = (schema: object) => ({ anyOf: [schema, { type: 'null' }] })

type Json = Record<string, unknown>
const rowsOf = (model: Json) => model['a'] as Json[]

/** The form of a type `A` with the property `a`, over a model from the server. */
async function open(
  a: unknown,
  model: Record<string, unknown>,
  more: Record<string, unknown> = {},
) {
  const { text: source } = await forms(api({ A: object({ name: text, a }, more) }))
  const form = runtimeOf(source)
  return { form, model: form.open(model) }
}

const Prefs = object({ nick: text, days: names }, { title: 'Prefs' })
const Address = object(
  { city: { type: 'string', minLength: 2 }, main: { type: 'boolean' } },
  { title: 'Address', required: ['city'] },
)

describe('a group from the server that nobody changes', () => {
  test.each<[string, object, unknown]>([
    ['with no property', Prefs, {}],
    ['with an empty text', Prefs, { nick: '' }],
    ['with an empty list', Prefs, { days: [] }],
    ['with null', object({ nick: { type: ['string', 'null'] } }, { title: 'P' }), { nick: null }],
    ['that can be null', orNull(Prefs), { nick: '', days: [] }],
    ['with a checkbox that is off', Prefs, { on: false }],
    ['with data that has no field', Prefs, { id: 'x' }],
  ])('%s: the form saves it as it is', async (_, a, value) => {
    const { form, model } = await open(a, { name: 'v', a: structuredClone(value) })
    form.groupOf(model, 'a')
    expect(await form.submit(model)).toEqual({ name: 'v', a: value })
  })

  test('a group in a group, and a group in a list row', async () => {
    const Row = object({ in: Prefs }, { title: 'Row' })
    const data = { a: [{ in: {} }, { in: { nick: '' } }, {}] }
    const { form, model } = await open({ type: 'array', items: Row }, structuredClone(data))
    for (const row of rowsOf(model)) form.groupOf(row, 'in')
    expect(await form.submit(model)).toEqual(data)
    const Outer = object({ in: Prefs }, { title: 'Outer' })
    const outer = await open(Outer, { a: { in: {} } })
    outer.form.groupOf(outer.form.groupOf(outer.model, 'a'), 'in')
    expect(await outer.form.submit(outer.model)).toEqual({ a: { in: {} } })
  })
})

describe('data from the server that the contract refuses, with no change by a person', () => {
  test('a group with no value is left out', async () => {
    for (const a of [{}, { city: '' }]) {
      const { form, model } = await open(Address, { name: 'v', a })
      expect(await form.submit(model)).toEqual({ name: 'v' })
    }
  })

  test('a group with data that has no field is not left out: the form shows the error', async () => {
    const { form, model } = await open(orNull(Address), { a: { id: 7, city: '' } })
    expect(await form.submit(model)).toEqual(['a.city'])
  })
})

describe('an empty value where the server has nothing', () => {
  test('a list that <SchemaFields> adds is not in the JSON', async () => {
    const { form, model } = await open(
      Prefs,
      { a: { nick: 'Jo' } },
      { dependentRequired: { name: ['a'] } },
    )
    Object.assign(model['a'] as Json, { days: [] })
    expect(await form.submit(model)).toEqual({ a: { nick: 'Jo' } })
  })

  test('null that <SchemaFields> changes into an empty list goes back as null', async () => {
    const Lists = object({ days: { ...names, type: ['array', 'null'] } }, { title: 'Lists' })
    const logic = { dependentRequired: { name: ['a'] } }
    for (const a of [Lists, orNull(Lists)]) {
      const { form, model } = await open(a, { a: { days: null } }, logic)
      Object.assign(model['a'] as Json, { days: [] })
      expect(await form.submit(model)).toEqual({ a: { days: null } })
    }
  })

  test('a checkbox that a person turns on and off changes no group of the server', async () => {
    const { form, model } = await open(orNull(Address), { a: { city: '' } })
    form.groupOf(model, 'a')['main'] = false
    expect(await form.submit(model)).toEqual({})
    const free = await open(orNull(object({ on: { type: 'boolean' } }, { title: 'F' })), { a: {} })
    free.form.groupOf(free.model, 'a')['on'] = false
    expect(await free.form.submit(free.model)).toEqual({ a: {} })
  })

  test('a text that a person writes and clears again is not in the JSON', async () => {
    const { form, model } = await open(Prefs, {})
    model['name'] = ''
    expect(await form.submit(model)).toEqual({})
  })

  test('a required one stays, when the contract accepts it', async () => {
    const Named = object({ nick: text, days: names }, { title: 'N', required: ['nick', 'days'] })
    const { form, model } = await open(orNull(Named), {}, { required: ['name'] })
    model['name'] = ''
    const group = form.groupOf(model, 'a', () => ({ days: [] }))
    group['nick'] = ''
    expect(await form.submit(model)).toEqual({ name: '' })
    group['days'] = ['tue']
    expect(await form.submit(model)).toEqual({ name: '', a: { nick: '', days: ['tue'] } })
  })
})

describe('a group from the server that a person clears', () => {
  test('null comes before an old value that stays on the server', async () => {
    const Short = object({ code: { type: 'string', minLength: 2 } }, { title: 'Short' })
    const cleared = async (a: object, more: object) => {
      const { form, model } = await open(a, { a: { code: 'xy', ...more } })
      form.groupOf(model, 'a')['code'] = ''
      return form.submit(model)
    }
    // The form has no field for `id`, so the group is not empty.
    expect(await cleared(orNull(Short), { id: 7 })).toEqual({ a: null })
    expect(await cleared(Short, { id: 7 })).toEqual({ a: { id: 7 } })
    const Free = object({ code: text }, { title: 'Free' })
    expect(await cleared(orNull(Free), { id: 7 })).toEqual({ a: { code: '', id: 7 } })
  })

  test('null comes first, when the contract accepts it', async () => {
    const { form, model } = await open(orNull(Prefs), { a: { nick: 'Jo', days: ['mon'] } })
    Object.assign(form.groupOf(model, 'a'), { nick: '', days: [] })
    expect(await form.submit(model)).toEqual({ a: null })
  })

  test('then the group with its empty values', async () => {
    const { form, model } = await open(Prefs, { a: { nick: 'Jo', days: ['mon'] } })
    Object.assign(form.groupOf(model, 'a'), { nick: '', days: [] })
    expect(await form.submit(model)).toEqual({ a: { nick: '', days: [] } })
  })

  test('it is left out only when the contract accepts nothing else', async () => {
    const { form, model } = await open(Address, { a: { city: 'Paris' } })
    form.groupOf(model, 'a')['city'] = ''
    expect(await form.submit(model)).toEqual({})
  })

  test('a list that can be null and has a limit: null comes before "left out"', async () => {
    const days = { ...names, type: ['array', 'null'], minItems: 1 }
    const { form, model } = await open(days, { a: ['mon'] })
    model['a'] = []
    expect(await form.submit(model)).toEqual({ a: null })
  })

  test('an empty list with a limit from the server is left out', async () => {
    const days = { ...names, type: ['array', 'null'], minItems: 1 }
    const { form, model } = await open(object({ days, nick: text }), { a: { nick: 'v', days: [] } })
    form.groupOf(model, 'a')
    expect(await form.submit(model)).toEqual({ a: { nick: 'v' } })
  })
})

describe('a value that a person sets', () => {
  test.each<[string, object, unknown]>([
    ['false in a list of values', { enum: [false, 'basic', 'full'] }, false],
    ['false in a list with null', { enum: [false, null] }, false],
    ['an empty text in a list of values', { enum: ['', 'a', 1] }, ''],
    ['zero', { type: 'integer' }, 0],
  ])('%s: it is in the JSON of a new group', async (_, level, value) => {
    const { form, model } = await open(object({ level }, { title: 'T' }), {})
    form.groupOf(model, 'a')['level'] = value
    expect(await form.submit(model)).toEqual({ a: { level: value } })
  })

  test('a checkbox that a person turns on and off again does not fill a new group', async () => {
    const { form, model } = await open(Address, {})
    form.groupOf(model, 'a')['main'] = false
    expect(await form.submit(model)).toEqual({})
  })

  test('a checkbox with the default "on" that a person turns off does', async () => {
    const News = object({ on: { type: 'boolean', default: true } }, { title: 'News' })
    const { form, model } = await open(News, {})
    form.groupOf(model, 'a', () => ({ on: true }))['on'] = false
    expect(await form.submit(model)).toEqual({ a: { on: false } })
  })

  test('a checkbox from the server that a person turns off', async () => {
    const News = object({ on: { type: 'boolean' } }, { title: 'News' })
    const { form, model } = await open(orNull(News), { a: { on: true } })
    form.groupOf(model, 'a')['on'] = false
    expect(await form.submit(model)).toEqual({ a: { on: false } })
  })

  test('a checkbox that must be on, from the server: off is an error, not "left out"', async () => {
    const consent = await open({ const: true }, { a: true })
    consent.model['a'] = false
    expect(await consent.form.submit(consent.model)).toEqual(['a'])
    const inGroup = await open(object({ yes: { const: true } }, { title: 'C' }), {
      a: { yes: true },
    })
    inGroup.form.groupOf(inGroup.model, 'a')['yes'] = false
    expect(await inGroup.form.submit(inGroup.model)).toEqual(['a.yes'])
  })

  test('a new group with a value has its start values too', async () => {
    const properties = { count: { type: 'integer' }, on: { type: 'boolean' }, nick: text }
    const Stock = object(properties, { title: 'Stock' })
    const { form, model } = await open(Stock, {})
    const group = form.groupOf(model, 'a', () => ({ count: 3, on: false }))
    group['nick'] = 'x'
    expect(await form.submit(model)).toEqual({ a: { count: 3, on: false, nick: 'x' } })
  })

  test('the start values of a new group, also in a group in it, do not fill it', async () => {
    const Inner = object({ unit: { ...text, default: 'm' } }, { title: 'Inner' })
    const Outer = object({ size: Inner, tag: text }, { title: 'Outer', required: ['size', 'tag'] })
    const { form, model } = await open(Outer, {})
    const group = form.groupOf(model, 'a', () => ({ size: { unit: 'm' } }))
    expect(await form.submit(model)).toEqual({})
    ;(group['size'] as Record<string, unknown>)['unit'] = 'cm'
    expect(await form.submit(model)).toEqual(['a.tag'])
  })
})

describe('a form that stays open after a save', () => {
  test('a group that the form saved counts as one that the server has', async () => {
    const { form, model } = await open(orNull(Address), { name: 'v' })
    const group = form.groupOf(model, 'a')
    group['city'] = 'Paris'
    expect(await form.submit(model)).toEqual({ name: 'v', a: { city: 'Paris' } })
    group['city'] = ''
    expect(await form.submit(model)).toEqual({ name: 'v', a: null })
    expect(await form.submit(model)).toEqual({ name: 'v', a: null })
  })

  test('a save that fails changes nothing', async () => {
    const { form, model } = await open(orNull(Address), {})
    const group = form.groupOf(model, 'a')
    group['city'] = 'Paris'
    const fail = () => Promise.reject(new Error('offline'))
    await expect(form.submit(model, fail)).rejects.toThrow('offline')
    group['city'] = ''
    expect(await form.submit(model)).toEqual({})
  })

  test('a change of the JSON by the app does not change what the form remembers', async () => {
    const { form, model } = await open(orNull(Address), { a: { city: 'Paris' } })
    const group = form.groupOf(model, 'a')
    await form.submit(model)
    group['city'] = ''
    expect(await form.submit(model)).toEqual({ a: null })
  })
})

describe('the model', () => {
  test('a model with accessors, as @tracked makes them', async () => {
    class Model {
      get name() {
        return 'Bo'
      }
      get a() {
        return { city: 'Oslo' }
      }
    }
    const { form, model } = await open(Address, new Model() as never)
    expect(await form.submit(model)).toEqual({ name: 'Bo', a: { city: 'Oslo' } })
  })

  test('a submit does not change the model', async () => {
    const { form, model } = await open(Prefs, { a: null, name: '' })
    form.groupOf(model, 'a')
    const before = structuredClone(model)
    await form.submit(model)
    expect(model).toEqual(before)
  })

  test('a value with no field stays the same object: a file, or a record with a loop', async () => {
    const loop: Record<string, unknown> = {}
    loop['self'] = Object.assign(Object.create({ kind: 'record' }), { loop })
    const file = new Date(0)
    const { form, model } = await open(Prefs, { file, record: loop['self'] })
    form.groupOf(model, 'a')
    expect(await form.submit(model)).toEqual({ file, record: loop['self'] })
  })

  test('a name of Object.prototype is not a value', async () => {
    const { form, model } = await open(Prefs, {})
    const group = form.groupOf(model, 'toString')
    expect(group).toEqual({})
    expect(Object.hasOwn(model, 'toString')).toBe(true)
  })
})

describe('a long list', () => {
  test('the validator runs a few times, not one time for each empty value', async () => {
    const Row = object(
      { size: object({ unit: text }, { title: 'Size' }), count: { type: 'integer' }, tag: Address },
      { title: 'Row', required: ['size'] },
    )
    const rows = Array.from({ length: 400 }, () => ({ size: {}, count: 1 }))
    const { form, model } = await open({ type: 'array', items: Row }, { a: rows })
    for (const row of rowsOf(model)) {
      form.groupOf(row, 'tag')
      row['count'] = null
    }
    const saved = (await form.submit(model)) as { a: unknown[] }
    expect(saved.a).toHaveLength(400)
    expect(saved.a[399]).toEqual({ size: {} })
    expect(form.runs).toBeLessThanOrEqual(20)
  })
})

describe('a form with no group: a value that a person clears', () => {
  const days = { type: 'array', items: { enum: ['a', 'b', 'c'] }, minItems: 1 }
  const code = { type: 'string', minLength: 2 }

  test.each<[string, object, unknown, unknown]>([
    ['a number', { type: 'integer' }, null, {}],
    ['a text with a rule', code, '', {}],
    ['a text with a rule that can be null', { ...code, type: ['string', 'null'] }, '', { a: null }],
    ['a list with a limit', days, [], {}],
    ['a list with a limit that can be null', { ...days, type: ['array', 'null'] }, [], { a: null }],
  ])('%s', async (_, a, cleared, json) => {
    const { form, model } = await open(a, { a: 'x', name: '' })
    model['a'] = cleared
    expect(await form.submit(model)).toEqual({ ...(json as Json), name: '' })
  })

  test('a required one is an error at its place', async () => {
    const strict = object({ a: code, b: { type: 'integer' } }, { required: ['a'] })
    const { text: source } = await forms(api({ A: strict }))
    expect(await runtimeOf(source).submit({ a: '', b: null })).toEqual(['a'])
  })

  test('a value in a list row, and a text that makes another value required', async () => {
    const Row = object({ count: { type: 'integer' } }, { title: 'Row' })
    const rows = await open({ type: 'array', items: Row }, { a: [{ count: 1 }, { count: null }] })
    expect(await rows.form.submit(rows.model)).toEqual({ a: [{ count: 1 }, {}] })
    const { text: source } = await forms(
      api({ A: object({ a: code, b: code }, { dependentRequired: { a: ['b'] } }) }),
    )
    expect(await runtimeOf(source).submit({ a: '' })).toEqual({})
  })

  test('with nothing cleared, the app gets the object of the model', async () => {
    const { text: source } = await forms(api({ A: object({ a: { type: 'integer' } }) }))
    const model = { a: 1, more: new Date(0) }
    let saved: unknown
    await runtimeOf(source).save(model, json => (saved = json))
    expect(saved).toBe(model)
  })

  test('an item of a list with a wrong value is an error', async () => {
    const list = { type: 'array', items: { enum: ['a', 'b'] }, minItems: 1 }
    const { form, model } = await open(list, { a: [''] })
    expect(await form.submit(model)).toEqual(['a.0'])
  })

  test('a long list: the validator runs a few times, not one time for each empty value', async () => {
    const Row = object({ count: { type: 'integer' }, code }, { title: 'Row', required: ['code'] })
    const rows = Array.from({ length: 400 }, () => ({ count: null, code: 'abc' }))
    const { form, model } = await open({ type: 'array', items: Row }, { a: rows })
    const saved = (await form.submit(model)) as { a: unknown[] }
    expect(saved.a[399]).toEqual({ code: 'abc' })
    // The model of the form has its own rows.
    expect(rows[399]).toEqual({ count: null, code: 'abc' })
    expect(form.runs).toBeLessThanOrEqual(6)
  })

  test('the copy has the fields of a class with @tracked, and no other object is a copy', async () => {
    const { text: source } = await forms(api({ A: object({ a: { type: 'integer' }, name: text }) }))
    const file = new Date(0)
    // `@tracked` puts an accessor on the class, and not on the object.
    const fields = Object.defineProperty({}, 'name', { get: () => 'v', enumerable: true })
    const model = Object.assign(Object.create(fields) as Json, { a: null, file })
    const saved: Json[] = []
    await runtimeOf(source).save(model, json => saved.push(json as Json))
    expect(saved).toEqual([{ name: 'v', file }])
    expect(saved[0]?.['file']).toBe(file)
  })

  test('a type with the name of the helper', async () => {
    const Cleared = object({ a: { type: 'integer' } })
    const { text: source } = await forms(api({ Cleared }, { $ref: '#/components/schemas/Cleared' }))
    expect(source).toContain('clearedSchema<ClearedFormModel>(clearedSchema2, { context: this })')
    expect(await runtimeOf(source, 'Cleared').submit({ a: null })).toEqual({})
  })
})
