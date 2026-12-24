import is from '@sindresorhus/is'

import { defineCodec } from '../codec.js'
import { fail, plainNumber } from '../internal.js'

/** A point on the earth in degrees. The value is a frozen plain object. */
export interface LatLng {
  readonly lat: number
  readonly lng: number
}

/** Options of the `latlng` codec. */
export interface LatLngOptions {
  /** The order in a tuple or a string. The default is `'latlng'`. GeoJSON uses `'lnglat'`. */
  order?: 'latlng' | 'lnglat'
  /**
   * The wire form on serialize. The default is `'object'` (`{ lat, lng }`). `'long-object'` is
   * `{ latitude, longitude }`. All forms are read, whatever this option is.
   */
  wire?: 'object' | 'long-object' | 'tuple' | 'string'
}

/** The raw forms of the `latlng` codec. */
export type LatLngRaw =
  { lat: number; lng: number } | { latitude: number; longitude: number } | [number, number] | string

/** The `latlng` codec. It checks that the latitude is in ±90 and the longitude is in ±180. */
export const latlng = defineCodec<LatLngRaw, LatLng, LatLngOptions | undefined>({
  name: 'latlng',
  isValue: (input): input is LatLng =>
    is.plainObject(input) && valid(input['lat'], 90) && valid(input['lng'], 180),
  equals: (a, b) => a.lat === b.lat && a.lng === b.lng,
  parse(raw, options) {
    let pair: unknown[] = []
    if (is.array(raw)) pair = raw
    else if (is.string(raw)) {
      const terms = raw.split(',').map(term => term.trim())
      pair = terms.map(term => (/^[+-]?\d+(?:\.\d+)?$/.test(term) ? Number(term) : Number.NaN))
    } else if (is.plainObject(raw)) {
      const point = raw as Record<string, unknown>
      return point['latitude'] === undefined
        ? make(point['lat'], point['lng'])
        : make(point['latitude'], point['longitude'])
    }
    if (pair.length !== 2) fail('latlng: not a pair')
    return options?.order === 'lnglat' ? make(pair[1], pair[0]) : make(pair[0], pair[1])
  },
  format({ lat, lng }, options) {
    const pair: [number, number] = options?.order === 'lnglat' ? [lng, lat] : [lat, lng]
    switch (options?.wire) {
      case 'long-object':
        return { latitude: lat, longitude: lng }
      case 'tuple':
        return pair
      case 'string':
        return pair.map(plainNumber).join(',')
      default:
        return { lat, lng }
    }
  },
})

function valid(input: unknown, limit: number): input is number {
  return is.number(input) && Math.abs(input) <= limit
}

function make(lat: unknown, lng: unknown): LatLng {
  if (!valid(lat, 90) || !valid(lng, 180)) fail('latlng: out of range or not a number')
  return { lat, lng }
}
