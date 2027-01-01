// Spike S3 (plan section 6): `record.field === record.field` for a Transformation that returns
// an object. The decision is in docs/adr/0002-memo-cache/index.html. This file has the facts of
// WarpDrive that the memo needs. ../transformation.test.ts tests the memo of the product.
import { recordIdentifierFor } from '@warp-drive/core'
import { describe, expect, test } from 'vitest'

import { polarisStore, push, resource, transformation, warpDriveVersion } from './-store.js'

type RawMoney = { amount: number; currency: string }
type Money = Readonly<RawMoney>
type Order = { total: Money; subtotal: Money }

let hydrateCount = 0
const money = transformation<RawMoney, Money>(
  'money',
  raw => {
    hydrateCount++
    return Object.freeze({ ...raw! })
  },
  value => ({ ...value }),
)

function setup() {
  const store = polarisStore({
    schemas: [
      {
        type: 'order',
        identity: { kind: '@id', name: 'id' },
        fields: [
          { kind: 'field', name: 'total', type: 'money', options: { field: 'total' } },
          { kind: 'field', name: 'subtotal', type: 'money', options: { field: 'subtotal' } },
        ],
      },
    ],
    transformations: [money],
  })
  const record = push<Order>(
    store,
    resource('order', '1', {
      total: { amount: 1, currency: 'USD' },
      subtotal: { amount: 2, currency: 'USD' },
    }),
  )
  return { store, record }
}

describe(`S3 on @warp-drive/core ${warpDriveVersion}`, () => {
  test('with no memo, each read hydrates again and gives a new object', () => {
    const { record } = setup()
    hydrateCount = 0
    expect(record.total).not.toBe(record.total)
    expect(hydrateCount).toBe(2)
  })

  test('the raw cache value is the same reference between reads', () => {
    const { store, record } = setup()
    const key = recordIdentifierFor(record)
    expect(store.cache.getRemoteAttr(key, 'total')).toBe(store.cache.getRemoteAttr(key, 'total'))
    expect(store.cache.getAttr(key, 'total')).toBe(store.cache.getAttr(key, 'total'))
  })
})
