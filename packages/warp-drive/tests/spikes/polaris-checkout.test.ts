// Spike: Polaris-mode records and writes. Do they need `checkout`, and how does change tracking
// look? Also: a write through a schema-object uses the nested cache path, so the S2 bug reaches
// the record API.
import { recordIdentifierFor } from '@warp-drive/core'
import { checkout, commit } from '@warp-drive/core/reactive'
import { describe, expect, test } from 'vitest'

import { keepsSiblingEdits, polarisStore, push, resource, warpDriveVersion } from './-store.js'

type Order = { note: string; shipTo: { city: string; zip: string } }

function setup() {
  const store = polarisStore({
    schemas: [
      {
        type: 'order',
        identity: { kind: '@id', name: 'id' },
        fields: [
          { kind: 'field', name: 'note' },
          { kind: 'schema-object', name: 'shipTo', type: 'address' },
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
    ],
  })
  const record = push<Order>(
    store,
    resource('order', '1', { note: 'n', shipTo: { city: 'A', zip: '1' } }),
  )
  return { store, record, key: recordIdentifierFor(record) }
}

describe(`Polaris mode on @warp-drive/core ${warpDriveVersion}`, () => {
  test('a Polaris record is immutable: a write throws', () => {
    const { record } = setup()
    expect(() => {
      record.note = 'x'
    }).toThrow()
    expect(() => {
      record.shipTo.city = 'x'
    }).toThrow()
  })

  test('checkout gives an editable copy; the immutable record keeps the remote state', async () => {
    const { store, record, key } = setup()
    const editable = await checkout<Order>(record)
    editable.note = 'changed'
    expect(editable.note).toBe('changed')
    expect(record.note).toBe('n')
    expect(store.cache.changedAttrs(key)).toEqual({ note: ['n', 'changed'] })
    expect(store.cache.hasChangedAttrs(key)).toBe(true)
  })

  test('change tracking is per top-level field; a nested write shows the whole object', async () => {
    const { store, record, key } = setup()
    const editable = await checkout<Order>(record)
    editable.shipTo.city = 'B'
    expect(store.cache.changedAttrs(key)).toEqual({
      shipTo: [
        { city: 'A', zip: '1' },
        { city: 'B', zip: '1' },
      ],
    })
  })

  test('rollbackAttrs drops every local change of the resource', async () => {
    const { store, record, key } = setup()
    const editable = await checkout<Order>(record)
    editable.note = 'changed'
    editable.shipTo.city = 'B'
    expect(store.cache.rollbackAttrs(key).sort()).toEqual(['note', 'shipTo'])
    expect(editable.note).toBe('n')
    expect(editable.shipTo.city).toBe('A')
  })

  test('commit moves the local changes into the remote state', async () => {
    const { store, record, key } = setup()
    const editable = await checkout<Order>(record)
    editable.note = 'changed'
    await commit(editable)
    expect(store.cache.hasChangedAttrs(key)).toBe(false)
    expect(record.note).toBe('changed')
  })

  test('reverting a schema-object edit checks the sibling edit for this WarpDrive version', async () => {
    const { record } = setup()
    const editable = await checkout<Order>(record)
    editable.shipTo.city = 'B'
    editable.shipTo.zip = '2'
    editable.shipTo.city = 'A'
    expect(editable.shipTo.city).toBe('A')
    expect(editable.shipTo.zip).toBe(keepsSiblingEdits ? '2' : '1')
  })
})
