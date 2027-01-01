// Spike S2 (plan section 6): nested writes in the `@warp-drive/json-api` cache. The upstream
// issue draft is in docs/adr/upstream-nested-setattr.md. The strategy is in
// docs/adr/0005-nested-write-strategy/index.html.
import { recordIdentifierFor } from '@warp-drive/core'
import { checkout } from '@warp-drive/core/reactive'
import { describe, expect, test } from 'vitest'

import { keepsSiblingEdits, polarisStore, push, resource, warpDriveVersion } from './-store.js'

function setup(attributes: Parameters<typeof resource>[2]) {
  const store = polarisStore({
    schemas: [
      {
        type: 'order',
        identity: { kind: '@id', name: 'id' },
        fields: [
          { kind: 'field', name: 'shipTo' },
          { kind: 'field', name: 'note' },
        ],
      },
    ],
  })
  const key = recordIdentifierFor(store.push(resource('order', '1', attributes)))
  return { cache: store.cache, key }
}

describe(`S2 on @warp-drive/json-api ${warpDriveVersion}`, () => {
  test('two nested edits in one top-level field are both kept', () => {
    const { cache, key } = setup({ shipTo: { city: 'A', zip: '1' } })
    cache.setAttr(key, ['shipTo', 'city'], 'B')
    cache.setAttr(key, ['shipTo', 'zip'], '2')
    expect(cache.getAttr(key, 'shipTo')).toEqual({ city: 'B', zip: '2' })
    expect(cache.changedAttrs(key)).toEqual({
      shipTo: [
        { city: 'A', zip: '1' },
        { city: 'B', zip: '2' },
      ],
    })
  })

  test('one nested edit set back to the remote value clears the change', () => {
    const { cache, key } = setup({ shipTo: { city: 'A', zip: '1' } })
    cache.setAttr(key, ['shipTo', 'city'], 'B')
    cache.setAttr(key, ['shipTo', 'city'], 'A')
    expect(cache.getAttr(key, 'shipTo')).toEqual({ city: 'A', zip: '1' })
    expect(cache.changedAttrs(key)).toEqual({})
  })

  test('reverting a nested edit checks the sibling edit for this WarpDrive version', () => {
    const remote = { city: 'A', zip: '1' }
    const edited = { city: 'A', zip: '2' }
    const { cache, key } = setup({ shipTo: remote })
    cache.setAttr(key, ['shipTo', 'city'], 'B')
    cache.setAttr(key, ['shipTo', 'zip'], '2')
    cache.setAttr(key, ['shipTo', 'city'], 'A')
    expect(cache.getAttr(key, 'shipTo')).toEqual(keepsSiblingEdits ? edited : remote)
    expect(cache.changedAttrs(key)).toEqual(keepsSiblingEdits ? { shipTo: [remote, edited] } : {})
  })

  // Upstream bug: with no remote value, `setAttr` calls `structuredClone(undefined)` and then
  // writes a key on `undefined`. This is a runtime TypeError, not a dev-mode assert (the spikes
  // run with DEBUG off, so asserts are compiled out).
  test.fails('a nested write on a field with no remote value creates the object', () => {
    const { cache, key } = setup({})
    cache.setAttr(key, ['shipTo', 'city'], 'B')
    expect(cache.getAttr(key, 'shipTo')).toEqual({ city: 'B' })
  })

  test('the nested write on a field with no remote value throws (the actual behavior)', () => {
    const { cache, key } = setup({})
    expect(() => cache.setAttr(key, ['shipTo', 'city'], 'B')).toThrow(TypeError)
  })

  test('a whole top-level write keeps every edit (the Millwork strategy)', () => {
    const { cache, key } = setup({ shipTo: { city: 'A', zip: '1' } })
    cache.setAttr(key, 'shipTo', { city: 'B', zip: '2' })
    cache.setAttr(key, 'shipTo', { city: 'A', zip: '2' })
    expect(cache.getAttr(key, 'shipTo')).toEqual({ city: 'A', zip: '2' })
    expect(cache.changedAttrs(key)).toEqual({
      shipTo: [
        { city: 'A', zip: '1' },
        { city: 'A', zip: '2' },
      ],
    })
  })

  test('a whole top-level write on a field with no remote value works', () => {
    const { cache, key } = setup({})
    cache.setAttr(key, 'shipTo', { city: 'B' })
    expect(cache.getAttr(key, 'shipTo')).toEqual({ city: 'B' })
  })

  test('a whole top-level write equal in JSON but not by reference still shows as a change', () => {
    // The simple path compares with `!==`. So Millwork must compare with the codec `equals`
    // and write the remote reference back to clear a change.
    const remote = { city: 'A', zip: '1' }
    const { cache, key } = setup({ shipTo: remote })
    cache.setAttr(key, 'shipTo', { ...remote })
    expect(Object.keys(cache.changedAttrs(key))).toEqual(['shipTo'])
    expect(cache.getRemoteAttr(key, 'shipTo')).toBe(remote)
    cache.setAttr(key, 'shipTo', remote)
    expect(cache.changedAttrs(key)).toEqual({})
  })
})

describe(`S2 whole-object writes through a schema-object on ${warpDriveVersion}`, () => {
  type Order = { shipTo: object; payment: object }

  async function setup() {
    const store = polarisStore({
      schemas: [
        {
          type: 'order',
          identity: { kind: '@id', name: 'id' },
          fields: [
            { kind: 'schema-object', name: 'shipTo', type: 'address' },
            {
              kind: 'schema-object',
              name: 'payment',
              type: 'payment',
              options: { polymorphic: true, type: '$type' },
            },
          ],
        },
        {
          type: 'address',
          identity: null,
          fields: [
            { kind: 'field', name: 'city' },
            { kind: 'field', name: 'zip' },
          ],
        },
        {
          type: 'card',
          identity: null,
          fields: [
            { kind: 'field', name: '$type' },
            { kind: 'field', name: 'last4' },
          ],
        },
      ],
    })
    const record = push<Order>(
      store,
      resource('order', '1', {
        shipTo: { city: 'A', zip: '1' },
        payment: { $type: 'card', last4: '1' },
      }),
    )
    return {
      cache: store.cache,
      key: recordIdentifierFor(record),
      editable: await checkout<Order>(record),
    }
  }

  test('a direct whole-value cache write shows through the schema-object (the strategy)', async () => {
    const { cache, key, editable } = await setup()
    const remote = cache.getRemoteAttr(key, 'shipTo')
    cache.setAttr(key, 'shipTo', { city: 'B', zip: '2' })
    expect(editable.shipTo).toMatchObject({ city: 'B', zip: '2' })
    cache.setAttr(key, 'shipTo', remote!)
    expect(editable.shipTo).toMatchObject({ city: 'A', zip: '1' })
    expect(cache.changedAttrs(key)).toEqual({})
  })

  test('the setter copies the object, so an equal object still shows as a change', async () => {
    const { cache, key, editable } = await setup()
    editable.shipTo = { city: 'A', zip: '1' }
    expect(Object.keys(cache.changedAttrs(key))).toEqual(['shipTo'])
  })

  // Upstream bug: `setSchemaObjectField` checks the keys against `schema.fields({ type:
  // field.type })`. For a polymorphic field, `field.type` names no ObjectSchema, so the read of
  // that missing schema throws a TypeError.
  test.fails('a whole-object write to a polymorphic schema-object works', async () => {
    const { cache, key, editable } = await setup()
    editable.payment = { $type: 'card', last4: '2' }
    expect(cache.getAttr(key, 'payment')).toEqual({ $type: 'card', last4: '2' })
  })

  test('the whole-object write to a polymorphic schema-object throws (the actual behavior)', async () => {
    const { editable } = await setup()
    expect(() => {
      editable.payment = { $type: 'card', last4: '2' }
    }).toThrow(TypeError)
  })
})
