import { expect, test } from 'vitest'

import { latlng } from '../src/index.js'
import { conformance } from './conformance.js'

test('latlng reads each wire form', () => {
  const at = { lat: 43.65, lng: -79.38 }
  expect(latlng.hydrate({ lat: 43.65, lng: -79.38 })).toEqual(at)
  expect(latlng.hydrate({ latitude: 43.65, longitude: -79.38 })).toEqual(at)
  expect(latlng.hydrate([43.65, -79.38])).toEqual(at)
  expect(latlng.hydrate([-79.38, 43.65], { order: 'lnglat' })).toEqual(at)
  expect(latlng.hydrate('43.65, -79.38')).toEqual(at)
  expect(latlng.serialize(at, { wire: 'tuple', order: 'lnglat' })).toEqual([-79.38, 43.65])
})

conformance(latlng, {
  samples: [
    { raw: { lat: 43.65, lng: -79.38 } },
    { raw: { latitude: 1, longitude: 2 }, canonical: { lat: 1, lng: 2 } },
    { raw: { latitude: 1, longitude: 2 }, options: { wire: 'long-object' } },
    { raw: [1, 2], options: { wire: 'tuple' } },
    { raw: [2, 1], options: { wire: 'tuple', order: 'lnglat' } },
    { raw: '1,2', options: { wire: 'string' } },
  ],
  bad: [
    { lat: 91, lng: 0 },
    { lat: 0, lng: 181 },
    [1],
    [1, 2, 3],
    '1;2',
    'a,b',
    { lat: '1', lng: 2 },
    5,
  ],
})

test('latlng writes a string that it can read, also for a very small number', () => {
  const at = { lat: 0.0000001, lng: -0.00000025 }
  const raw = latlng.serialize(at, { wire: 'string' })
  expect(raw).toBe('0.0000001,-0.00000025')
  expect(latlng.hydrate(raw)).toEqual(at)
})
