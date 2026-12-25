import is from '@sindresorhus/is'

import { defineCodec } from '../codec.js'
import { fail } from '../internal.js'

/** A GeoJSON position: `[lng, lat]` or `[lng, lat, alt]`. */
export type Position = readonly number[]

/** A GeoJSON geometry (RFC 7946). */
export type Geometry =
  | { readonly type: 'Point'; readonly coordinates: Position }
  | { readonly type: 'MultiPoint' | 'LineString'; readonly coordinates: readonly Position[] }
  | {
      readonly type: 'MultiLineString' | 'Polygon'
      readonly coordinates: readonly (readonly Position[])[]
    }
  | {
      readonly type: 'MultiPolygon'
      readonly coordinates: readonly (readonly (readonly Position[])[])[]
    }
  | { readonly type: 'GeometryCollection'; readonly geometries: readonly Geometry[] }

/** A GeoJSON feature. */
export interface Feature {
  readonly type: 'Feature'
  readonly geometry: Geometry | null
  readonly properties: Readonly<Record<string, unknown>> | null
  readonly id?: string | number
}

/** A GeoJSON feature collection. */
export interface FeatureCollection {
  readonly type: 'FeatureCollection'
  readonly features: readonly Feature[]
}

/** Any GeoJSON object. */
export type GeoJson = Geometry | Feature | FeatureCollection

/** The list that each type needs. A `Feature` has no list. */
const LISTS: ReadonlyMap<string, string> = new Map([
  ['Point', 'coordinates'],
  ['MultiPoint', 'coordinates'],
  ['LineString', 'coordinates'],
  ['MultiLineString', 'coordinates'],
  ['Polygon', 'coordinates'],
  ['MultiPolygon', 'coordinates'],
  ['GeometryCollection', 'geometries'],
  ['FeatureCollection', 'features'],
])

// A shallow check: the type and the member that the type needs. It does not walk coordinates.
function isGeoJson(input: unknown): input is GeoJson {
  if (!is.plainObject(input) || !is.string(input['type'])) return false
  if (input['type'] === 'Feature') return 'geometry' in input && 'properties' in input
  const list = LISTS.get(input['type'])
  return !is.undefined(list) && is.array(input[list])
}

/**
 * The `geojson` codec: a typed pass-through with a shallow type check. The value is a
 * deep-frozen copy; the raw is not frozen. Serialize gives a copy that is not frozen.
 */
export const geojson = defineCodec<GeoJson, GeoJson>({
  name: 'geojson',
  isValue: isGeoJson,
  // shortcut: key order counts in this compare; use a deep structural compare if servers reorder keys.
  equals: (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b),
  parse: raw => (isGeoJson(raw) ? structuredClone(raw) : fail('geojson: not a GeoJSON object')),
  format: value => structuredClone(value),
})
