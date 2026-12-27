// What a generated form saves for an empty value: the helpers of the module run here.
import { describe, expect, test } from 'vitest'

import { api, forms, object } from './forms-helpers.js'
import { runtimeOf } from './forms-runtime.js'

const text = { type: 'string' }
const flag = { type: 'boolean' }
const names = { type: 'array', items: { type: 'string', enum: ['mon', 'tue'] } }
const orNull = (schema: object) => ({ anyOf: [schema, { type: 'null' }] })

type Json = Record<string, unknown>
const rowsOf = (model: Json) => model['a'] as Json[]

/** The form of a type `A` with the property `a`, over a model of the app. */
async function open(a: unknown, model: Json, more: Json = {}) {
  const { text: source } = await forms(api({ A: object({ name: text, a }, more) }))
  return { form: runtimeOf(source), model }
}

const Prefs = object({ nick: text, days: names }, { title: 'Prefs' })
const Address = object(
  { city: { type: 'string', minLength: 2 }, main: flag },
  { title: 'Address', required: ['city'] },
)

/** A save that ends when `end` runs. */
function slowSave() {
  let end = () => {}
  const done = new Promise<void>(resolve => (end = resolve))
  return { save: () => done, end: () => end() }
}

describe('a group of the app that nobody changes', () => {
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

describe('data that the contract refuses, with no change by a person', () => {
  test('a group with no value is left out', async () => {
    for (const a of [{}, { city: '' }]) {
      const { form, model } = await open(Address, { name: 'v', a })
      form.groupOf(model, 'a', undefined, 'addressSchema')
      expect(await form.submit(model)).toEqual({ name: 'v' })
    }
  })

  test('a group with data that has no field is not left out: the form shows the error', async () => {
    const { form, model } = await open(orNull(Address), { a: { id: 7, city: '' } })
    const group = form.groupOf(model, 'a', undefined, 'addressOrNullSchema')
    expect(await form.submit(model)).toEqual(['a.city'])
    group['city'] = 'Paris'
    expect(await form.submit(model)).toEqual({ a: { id: 7, city: 'Paris' } })
    group['city'] = ''
    expect(await form.submit(model)).toEqual({ a: null })
    // The app shows the form again with the same model.
    form.groupOf(model, 'a', undefined, 'addressOrNullSchema')
    expect(await form.submit(model)).toEqual({ a: null })
  })
})

describe('a group that <SchemaFields> renders', () => {
  const Home = object({ to: orNull(Address) }, { title: 'Home' })
  const logic = { dependentRequired: { name: ['a'] } }

  test('it keeps its data with no field, as a group of a nested form does', async () => {
    const { form, model } = await open(Home, { a: { to: { id: 7, city: '' } } }, logic)
    form.fill(model)
    expect(await form.submit(model)).toEqual(['a.to.city'])
  })

  test('a row with a loop that the app adds to its list', async () => {
    const Lines = object({ lines: { type: 'array', items: object({ sku: text }) } })
    const { form, model } = await open({ ...Lines, title: 'Lines' }, {}, logic)
    form.fill(model)
    const loop: Json = {}
    loop['self'] = loop
    const row = { sku: 'x', loop }
    ;((model['a'] as Json)['lines'] as unknown[]).push(row)
    expect(await form.submit(model)).toEqual({ a: { lines: [row] } })
  })
})

describe('what the form makes itself is not data', () => {
  test('a new group, with null or nothing in its place', async () => {
    const { form, model } = await open(orNull(Address), { name: 'v' })
    form.groupOf(model, 'a')
    expect(await form.submit(model)).toEqual({ name: 'v' })
    const server = await open(orNull(Address), { name: 'v', a: null })
    server.form.groupOf(server.model, 'a')
    expect(await server.form.submit(server.model)).toEqual({ name: 'v', a: null })
  })

  test('the objects and lists that <SchemaFields> needs', async () => {
    const Line = object({ sku: text }, { title: 'Line' })
    const lines = { type: 'array', items: Line }
    const Cart = object({ lines, gift: orNull(object({ note: text }, { title: 'Gift' })) })
    const logic = { dependentRequired: { name: ['a'] } }
    for (const a of [{}, { lines: [] }, { lines: [{ sku: 'x' }] }]) {
      const { form, model } = await open(Cart, { a: structuredClone(a) }, logic)
      form.fill(model)
      expect((model['a'] as Json)['lines']).toBeInstanceOf(Array)
      expect(await form.submit(model)).toEqual({ a })
    }
    const none = await open(Cart, {}, logic)
    none.form.fill(none.model)
    expect(await none.form.submit(none.model)).toEqual({})
    const nullable = object({ lines: { ...lines, type: ['array', 'null'] } }, { title: 'Cart' })
    const server = await open(nullable, { a: { lines: null } }, logic)
    server.form.fill(server.model)
    expect(await server.form.submit(server.model)).toEqual({ a: { lines: null } })
  })

  test('the start values of a new group, also in a group in it, do not fill it', async () => {
    const Inner = object({ unit: { ...text, default: 'm' } }, { title: 'Inner' })
    const Outer = object({ size: Inner, tag: text }, { title: 'Outer', required: ['size', 'tag'] })
    const { form, model } = await open(Outer, {})
    const group = form.groupOf(model, 'a', () => ({ size: { unit: 'm' } }))
    expect(await form.submit(model)).toEqual({})
    ;(group['size'] as Json)['unit'] = 'cm'
    expect(await form.submit(model)).toEqual(['a.tag'])
  })

  test('a checkbox that a person turns on and off again does not fill a new group', async () => {
    const on = orNull(flag)
    const Consent = object({ on, city: text }, { title: 'C', required: ['on', 'city'] })
    // The start value of a required checkbox that can be null is `null`.
    for (const start of [{}, { on: null }, { on: false }]) {
      const { form, model } = await open(Consent, {})
      const group = form.groupOf(model, 'a', () => ({ ...start }))
      group['on'] = true
      expect(await form.submit(model)).toEqual(['a.city'])
      group['on'] = false
      expect(await form.submit(model)).toEqual({})
    }
  })

  test('a copy of the model has the same groups', async () => {
    const { form, model } = await open(Address, {})
    form.groupOf(model, 'a', () => ({ main: true }))
    const copy = { ...model, name: 'v' }
    form.groupOf(copy, 'a')
    expect(await form.submit(copy)).toEqual({ name: 'v' })
  })

  test('data that the app puts into a group that the form made', async () => {
    const { form, model } = await open(Prefs, {})
    Object.assign(form.groupOf(model, 'a'), { extra: { id: 7 } })
    expect(await form.submit(model)).toEqual({ a: { extra: { id: 7 } } })
    const Size = object({ unit: { ...text, default: 'kg' }, on: flag }, { title: 'Size' })
    const Box = object({ size: Size, tag: text }, { title: 'Box' })
    const make = () => ({ size: { unit: 'kg' } })
    // The app gives data, also when it is the same as the start values.
    for (const size of [{ unit: 'kg' }, { on: false }, { id: 7 }, { unit: '' }]) {
      const box = await open(Box, {})
      box.form.groupOf(box.model, 'a', make)['size'] = size
      expect(await box.form.submit(box.model)).toEqual({ a: { size } })
    }
  })
})

describe('an empty value goes as it is, else as null, else it is left out', () => {
  test.each<[string, object, unknown, unknown, Json]>([
    ['a text', text, 'x', '', { a: '' }],
    ['a list', names, ['mon'], [], { a: [] }],
    ['a text with a rule', { ...text, minLength: 2 }, 'xy', '', {}],
    ['a number', { type: 'integer' }, 4, null, {}],
    ['a number that can be null', { type: ['integer', 'null'] }, 4, null, { a: null }],
    ['a list with a limit', { ...names, minItems: 1 }, ['mon'], [], {}],
    [
      'a list with a limit that can be null',
      { ...names, type: ['array', 'null'], minItems: 1 },
      ['mon'],
      [],
      { a: null },
    ],
  ])('%s', async (_, a, value, empty, json) => {
    // `b` is a group that can be empty, so the form has the helpers.
    const A = object({ a, b: Address })
    const { text: source } = await forms(api({ A }))
    const form = runtimeOf(source)
    const model: Json = { a: value }
    form.groupOf(model, 'b')
    expect(await form.submit(model)).toEqual({ a: value })
    model['a'] = empty
    expect(await form.submit(model)).toEqual(json)
    // The app can write a value into the open model: the start of the form does not count.
    const late: Json = {}
    form.groupOf(late, 'b')
    late['a'] = empty
    expect(await form.submit(late)).toEqual(json)
  })

  test('a required one is an error when the contract refuses it', async () => {
    const A = object({ a: Address, b: orNull(Address) }, { required: ['a'] })
    const form = runtimeOf((await forms(api({ A }))).text)
    expect(await form.submit({ a: { city: '' }, b: { city: '' } })).toEqual(['a.city'])
  })

  test.each<[string, object, Json, Json, Json]>([
    ['a group with no rule', orNull(Prefs), { nick: 'Jo' }, { nick: '' }, { a: { nick: '' } }],
    ['a group that can be null', orNull(Address), { city: 'Oslo' }, { city: '' }, { a: null }],
    ['a group that cannot be null', Address, { city: 'Oslo' }, { city: '' }, {}],
  ])('%s', async (_, a, value, empty, json) => {
    const { form, model } = await open(a, { a: value })
    Object.assign(form.groupOf(model, 'a'), empty)
    expect(await form.submit(model)).toEqual(json)
  })

  test('an empty list of the model that requires a list of the form: both are left out', async () => {
    const lines = { type: 'array', items: object({ sku: text }, { title: 'Line' }), minItems: 1 }
    const count = { type: 'integer' }
    for (const [code, empty] of [
      [{ ...names, minItems: 1 }, []],
      [count, null],
    ] as const) {
      const A = object({ code, lines, b: Prefs }, { dependentRequired: { code: ['lines'] } })
      const form = runtimeOf((await forms(api({ A }))).text)
      const model: Json = { code: empty }
      form.groupOf(model, 'b')
      form.fill(model)
      expect(await form.submit(model)).toEqual({})
    }
  })

  test('a cleared text that required a list: both are left out', async () => {
    const lines = { type: 'array', items: object({ sku: text }, { title: 'Line' }), minItems: 1 }
    const code = { type: 'string', minLength: 2 }
    const A = object({ code, lines }, { dependentRequired: { code: ['lines'] } })
    const form = runtimeOf(
      (await forms(api({ A: { ...A, properties: { ...A.properties, b: Prefs } } }))).text,
    )
    const model: Json = { code: 'xy' }
    form.groupOf(model, 'b')
    form.fill(model)
    expect(await form.submit(model)).toEqual(['lines'])
    model['code'] = ''
    expect(await form.submit(model)).toEqual({})
  })

  test('a cleared number goes first: the empty list that it made wrong stays', async () => {
    const then = { properties: { tags: { minItems: 1 } } }
    const A = object(
      { count: { type: 'integer' }, tags: names, b: Prefs },
      { if: { required: ['count'] }, then },
    )
    const form = runtimeOf((await forms(api({ A }))).text)
    expect(await form.submit({ count: null, tags: [] })).toEqual({ tags: [] })
  })

  test('null of a group comes before an old value that stays on the server', async () => {
    const Short = object({ code: { type: 'string', minLength: 2 } }, { title: 'Short' })
    const cleared = async (a: object) => {
      const { form, model } = await open(a, { a: { code: 'xy', id: 7 } })
      form.groupOf(model, 'a')['code'] = ''
      return form.submit(model)
    }
    expect(await cleared(orNull(Short))).toEqual({ a: null })
    // The form has no field for `id`, so the group stays.
    expect(await cleared(Short)).toEqual({ a: { id: 7 } })
  })

  test('a checkbox that is off keeps its group, but not when a required value is empty', async () => {
    const News = object({ on: { ...flag, default: true } }, { title: 'News' })
    const code = { type: 'string', minLength: 2 }
    const cleared = async (more: Json) => {
      const Box = object({ code, news: News }, { title: 'Box', ...more })
      const { form, model } = await open(orNull(Box), { a: { code: 'xy' } })
      const group = form.groupOf(model, 'a')
      form.groupOf(group, 'news', () => ({ on: true }))['on'] = false
      const full = { a: { code: 'xy', news: { on: false } } }
      expect(
        await form.submit(model, () => Promise.reject(new Error('offline'))).catch(() => 0),
      ).toBe(0)
      group['code'] = ''
      const before = await form.submit(model)
      // After the save, the same model gives the same JSON.
      expect(await form.submit(model)).toEqual(before)
      group['code'] = 'xy'
      expect(await form.submit(model)).toEqual(full)
      return before
    }
    expect(await cleared({})).toEqual({ a: { news: { on: false } } })
    expect(await cleared({ required: ['code'] })).toEqual({ a: null })
  })

  test('a constant in a group of the app does not keep the group', async () => {
    const kind = { const: 'home' }
    const Home = object({ kind, city: { ...text, minLength: 2 } }, { required: ['kind', 'city'] })
    const { form, model } = await open(orNull({ ...Home, title: 'Home' }), {
      a: { kind: 'home', city: 'Oslo' },
    })
    form.groupOf(model, 'a')['city'] = ''
    expect(await form.submit(model)).toEqual({ a: null })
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

  test('a checkbox with the default "on" that a person turns off, in a group and a row', async () => {
    const News = object({ on: { ...flag, default: true }, city: text }, { title: 'News' })
    const { form, model } = await open(News, {})
    form.groupOf(model, 'a', () => ({ on: true }))['on'] = false
    expect(await form.submit(model)).toEqual({ a: { on: false } })
    const Row = object({
      on: { ...flag, default: true },
      unit: { ...text, default: 'kg' },
      in: News,
    })
    const rows = await open({ type: 'array', items: { ...Row, title: 'Row' } }, { a: [] })
    const row = { on: true, unit: 'kg' }
    rows.model['a'] = [row]
    rows.form.groupOf(row, 'in', () => ({ on: true }))
    Object.assign(row, { on: false, unit: '' })
    expect(await rows.form.submit(rows.model)).toEqual({ a: [{ on: false, unit: '' }] })
  })

  test('a default that a person clears in a new group with another value', async () => {
    const Size = object({ unit: { ...text, default: 'kg' }, tag: text }, { title: 'Size' })
    const { form, model } = await open(Size, {})
    const group = form.groupOf(model, 'a', () => ({ unit: 'kg' }))
    group['unit'] = ''
    expect(await form.submit(model)).toEqual({})
    group['tag'] = 'x'
    expect(await form.submit(model)).toEqual({ a: { unit: '', tag: 'x' } })
  })

  test('a checkbox of a group of the app that a person turns off', async () => {
    const News = object({ on: flag }, { title: 'News' })
    const { form, model } = await open(orNull(News), { a: { on: true } })
    form.groupOf(model, 'a')['on'] = false
    expect(await form.submit(model)).toEqual({ a: { on: false } })
  })

  test('a checkbox that must be on: off is null or an error, and not "left out"', async () => {
    const yes = { const: true }
    const consent = await open(yes, { a: true })
    consent.model['a'] = false
    expect(await consent.form.submit(consent.model)).toEqual(['a'])
    const C = object({ yes, city: text }, { title: 'C' })
    const inGroup = await open(C, { a: { yes: true } })
    inGroup.form.groupOf(inGroup.model, 'a')['yes'] = false
    expect(await inGroup.form.submit(inGroup.model)).toEqual(['a.yes'])
    const D = object({ yes: { enum: [true, null] }, in: C }, { title: 'D' })
    const nullable = await open(D, { a: { yes: true } })
    nullable.form.groupOf(nullable.model, 'a')['yes'] = false
    expect(await nullable.form.submit(nullable.model)).toEqual({ a: { yes: null } })
  })

  test('a new group with a value has its start values too', async () => {
    const Stock = object({ count: { type: 'integer' }, on: flag, nick: text }, { title: 'Stock' })
    const { form, model } = await open(Stock, {})
    const group = form.groupOf(model, 'a', () => ({ count: 3, on: false }))
    group['nick'] = 'x'
    expect(await form.submit(model)).toEqual({ a: { count: 3, on: false, nick: 'x' } })
  })
})

describe('an optional checkbox that must be on', () => {
  const news = { const: true }
  const formOf = async (A: object) => runtimeOf((await forms(api({ A }))).text)

  test('a person turns it on and off again: it is left out, also in the next save', async () => {
    const form = await formOf(object({ news, name: text }))
    const model: Json = { name: 'v' }
    form.write(model, 'news', true)
    form.write(model, 'news', false)
    expect(await form.submit(model)).toEqual({ name: 'v' })
    expect(await form.submit(model)).toEqual({ name: 'v' })
    form.write(model, 'news', true)
    expect(await form.submit(model)).toEqual({ name: 'v', news: true })
    form.write(model, 'news', false)
    expect(await form.submit(model)).toEqual(['news'])
  })

  test('off is an error when the app or a save gave "on"', async () => {
    const form = await formOf(object({ news }))
    const server: Json = { news: true }
    form.write(server, 'news', false)
    expect(await form.submit(server)).toEqual(['news'])
    // The app writes the value after a person changed it.
    const late: Json = {}
    form.write(late, 'news', true)
    form.write(late, 'news', false)
    late['news'] = true
    form.write(late, 'news', false)
    expect(await form.submit(late)).toEqual(['news'])
    // The app gives `false`: no person changed it.
    expect(await form.submit({ news: false })).toEqual(['news'])
    const reset: Json = {}
    form.write(reset, 'news', true)
    reset['news'] = false
    expect(await form.submit(reset)).toEqual(['news'])
  })

  test('off in a copy of the model: the server can have "on", so it is an error', async () => {
    const form = await formOf(object({ news }))
    const server: Json = { news: true }
    form.write(server, 'news', false)
    const copy = { ...server }
    form.write(copy, 'news', true)
    form.write(copy, 'news', false)
    expect(await form.submit(copy)).toEqual(['news'])
    // `null` of the app says "off" too.
    const empty: Json = { news: null }
    form.write(empty, 'news', true)
    form.write(empty, 'news', false)
    expect(await form.submit(empty)).toEqual({})
  })

  test('a save that runs, and a save that fails', async () => {
    const form = await formOf(object({ news }))
    const model: Json = {}
    form.write(model, 'news', true)
    const offline = form.submit(model, () => Promise.reject(new Error('offline')))
    await expect(offline).rejects.toThrow('offline')
    form.write(model, 'news', false)
    expect(await form.submit(model)).toEqual({})
    form.write(model, 'news', true)
    const { save, end } = slowSave()
    const first = form.submit(model, save)
    await new Promise(resolve => setTimeout(resolve))
    form.write(model, 'news', false)
    end()
    expect(await first).toEqual({ news: true })
    expect(await form.submit(model)).toEqual(['news'])
  })

  test('a change while the form checks the model: the value in the JSON counts', async () => {
    const form = await formOf(object({ news }))
    const model: Json = {}
    form.write(model, 'news', true)
    const first = form.save(model, json => json)
    form.write(model, 'news', false)
    expect(await first).toEqual({ news: true })
    expect(await form.submit(model)).toEqual(['news'])
  })

  test('in a group: the rules are the same after a save, and the group can go away', async () => {
    const Box = object(
      { news, code: { ...text, minLength: 2 } },
      { title: 'Box', required: ['code'] },
    )
    const form = await formOf(object({ box: orNull(Box) }))
    const model: Json = {}
    const box = form.groupOf(model, 'box')
    form.write(box, 'news', true)
    form.write(box, 'news', false)
    expect(await form.submit(model)).toEqual({})
    form.write(box, 'code', 'xy')
    expect(await form.submit(model)).toEqual({ box: { code: 'xy' } })
    expect(await form.submit(model)).toEqual({ box: { code: 'xy' } })
    form.write(box, 'code', '')
    expect(await form.submit(model)).toEqual({ box: null })
  })

  test('in a part with logic, and only a form with such a checkbox has the adapter', async () => {
    const then = { properties: { news } }
    const A = object({ on: flag }, { if: { required: ['on'] }, then })
    const { text: source } = await forms(api({ A }))
    expect(source).toContain('@adapter={{tickAdapter}}')
    const model: Json = { on: true }
    const form = runtimeOf(source)
    form.write(model, 'news', true)
    form.write(model, 'news', false)
    expect(await form.submit(model)).toEqual({ on: true })
    const logicOf = (value: object, more = {}) =>
      object({ on: flag }, { if: { required: ['on'] }, then: { properties: { value }, ...more } })
    const listed = await forms(api({ A: logicOf({ enum: [true] }) }))
    expect(listed.text).toContain('@adapter={{tickAdapter}}')
    const others = [
      object({ news }, { required: ['news'] }),
      object({ news }, { properties: { a: Prefs } }),
      // `null` says that it is off.
      object({ news: { enum: [true, null] } }),
      logicOf({ enum: [true, false] }),
      logicOf(news, { required: ['value'] }),
    ]
    for (const A of others) {
      const other = await forms(api({ A }))
      expect(other.text).toContain('@adapter={{pojoAdapter}}')
      expect(other.text).not.toContain('tickAdapter')
    }
  })
})

describe('a form that stays open after a save', () => {
  test('a group that the form saved is data: a person can clear it', async () => {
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

  test('what a person writes in an empty group while a save runs is in the next JSON', async () => {
    const { form, model } = await open(Address, { name: 'v' })
    const group = form.groupOf(model, 'a')
    const { save, end } = slowSave()
    const first = form.submit(model, save)
    await new Promise(resolve => setTimeout(resolve))
    group['city'] = 'Paris'
    end()
    expect(await first).toEqual({ name: 'v' })
    expect(await form.submit(model)).toEqual({ name: 'v', a: { city: 'Paris' } })
  })

  test('a group that a person clears while its save runs', async () => {
    const { form, model } = await open(orNull(Address), {})
    const group = form.groupOf(model, 'a')
    group['city'] = 'Paris'
    const { save, end } = slowSave()
    const first = form.submit(model, save)
    await new Promise(resolve => setTimeout(resolve))
    group['city'] = ''
    end()
    expect(await first).toEqual({ a: { city: 'Paris' } })
    expect(await form.submit(model)).toEqual({ a: null })
  })

  test('a group that the app gives after the start is data', async () => {
    const { form, model } = await open(orNull(Address), {})
    form.groupOf(model, 'a')
    model['a'] = { city: 'Paris' }
    const group = form.groupOf(model, 'a')
    expect(await form.submit(model)).toEqual({ a: { city: 'Paris' } })
    group['city'] = ''
    expect(await form.submit(model)).toEqual({ a: null })
    model['a'] = {}
    const Free = await open(Prefs, {})
    Free.form.groupOf(Free.model, 'a')
    Free.model['a'] = {}
    Free.form.groupOf(Free.model, 'a')
    expect(await Free.form.submit(Free.model)).toEqual({ a: {} })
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

  test('a value with no field stays the same object: a file, a function, or a loop', async () => {
    const loop: Json = { children: [] }
    ;(loop['children'] as unknown[]).push({ parent: loop })
    const file = new Date(0)
    const { form, model } = await open(Prefs, { file, loop, a: { loop } })
    const group = form.groupOf(model, 'a', undefined, 'prefsSchema')
    expect(await form.submit(model)).toEqual({ file, loop, a: { loop } })
    group['nick'] = 'x'
    expect(await form.submit(model)).toEqual({ file, loop, a: { loop, nick: 'x' } })
    const made = await open(Prefs, {})
    form.groupOf(made.model, 'a')['loop'] = loop
    expect(await form.submit(made.model)).toEqual({ a: { loop } })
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
  test('a checkbox that must be on: null says that it is off, and else it is an error', async () => {
    for (const [on, json] of [
      [{ enum: [true, null] }, { on: null }],
      [{ const: true }, ['on']],
    ] as const) {
      const { text: source } = await forms(api({ A: object({ on }) }))
      expect(await runtimeOf(source).submit({ on: true })).toEqual({ on: true })
      expect(await runtimeOf(source).submit({ on: false })).toEqual(json)
    }
  })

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
    const form = runtimeOf(source)
    expect(await form.submit({ a: '', b: null })).toEqual(['a'])
    // The message is the one of the rule, and not "Required".
    expect(await form.messages({ a: '', b: null })).toEqual(['Wrong'])
    expect(await form.messages({ b: 1 })).toEqual(['Required'])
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

  test('a key with no value is not in the JSON, and the form does not stop', async () => {
    const Row = object({ count: { type: 'integer' }, note: text }, { title: 'Row' })
    const rows = { type: 'array', items: Row }
    const A = object({ a: code, name: text, rows }, { required: ['name'] })
    const form = runtimeOf((await forms(api({ A }))).text)
    const more: Json = { id: 7 }
    more['self'] = more
    const model = { a: undefined, name: 'v', rows: [{ count: null, note: undefined }], more }
    expect(await form.submit(model)).toEqual({ name: 'v', rows: [{}], more })
    expect('a' in model).toBe(true)
    // A required one has its error.
    expect(await form.messages({ a: undefined, name: undefined, rows: [] })).toEqual(['Required'])
    // A field of a class can be on its prototype.
    class Data {
      name = 'v'
      get a() {
        return undefined
      }
    }
    Object.defineProperty(Data.prototype, 'a', { enumerable: true })
    expect(await form.submit(new Data() as unknown as Json)).toEqual({ name: 'v' })
  })

  test('an error that the validator throws for another reason stays', async () => {
    const list = { type: 'array', items: { enum: [1, 2] }, minItems: 1 }
    const { form } = await open(code, {})
    const broken = Object.defineProperty({}, 'a', {
      enumerable: true,
      get: () => {
        throw new Error('broken')
      },
    })
    await expect(form.submit(broken as Json)).rejects.toThrow('broken')
    await expect(form.submit(undefined as unknown as Json)).rejects.toThrow('not supported')
    const hole = await open(list, {})
    await expect(hole.form.submit({ a: [undefined] })).rejects.toThrow('not supported')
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
