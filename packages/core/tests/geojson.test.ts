import { expect, test } from 'vitest'

import { geojson, type Feature, type Geometry } from '../src/index.js'
import { conformance } from './conformance.js'

const point: Geometry = { type: 'Point', coordinates: [-79.38, 43.65] }

test('geojson gives a deep-frozen copy, and does not freeze the raw', () => {
  const raw: Feature = {
    type: 'Feature',
    geometry: structuredClone(point),
    properties: { name: 'x' },
  }
  const value = geojson.hydrate(raw)
  expect(value).toEqual(raw)
  expect(Object.isFrozen(raw)).toBe(false)
  expect(Object.isFrozen(value)).toBe(true)
  expect(Object.isFrozen((value as { geometry: object }).geometry)).toBe(true)
  expect(Object.isFrozen(geojson.serialize(value))).toBe(false)
})

conformance(geojson, {
  samples: [
    { raw: point },
    {
      raw: {
        type: 'LineString',
        coordinates: [
          [0, 0],
          [1, 1],
        ],
      },
    },
    { raw: { type: 'GeometryCollection', geometries: [point] } },
    { raw: { type: 'Feature', geometry: null, properties: null } },
    { raw: { type: 'FeatureCollection', features: [] } },
  ],
  bad: [
    { type: 'Circle', coordinates: [0, 0] },
    { type: 'Point' },
    { type: 'Feature', properties: {} },
    { type: 'Feature', geometry: null },
    { type: 'FeatureCollection' },
    { type: 'GeometryCollection' },
    'Point',
  ],
})
