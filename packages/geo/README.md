# @millwork-ts/geo

Millwork codecs for WKT with [betterknown](https://github.com/placemark/betterknown) and for geohash with
[ngeohash](https://github.com/sunng87/node-geohash).

## Install

Install the peer of each codec that you use.

```bash
pnpm add @millwork-ts/geo @millwork-ts/core betterknown ngeohash
```

Or copy the source into your app, so that you can change it
([Copy the source](https://ember-workbench.dev/millwork/guide/#copy)). To copy one
entry and install only its peer, name it:

```bash
npx @millwork-ts/cli add geo            # both codecs
npx @millwork-ts/cli add geo-wkt        # wkt only
npx @millwork-ts/cli add geo-geohash    # geohash only
```

## Entry points

| Entry                      | Codecs                     | Peers                     |
| -------------------------- | -------------------------- | ------------------------- |
| `@millwork-ts/geo`         | `wkt`, `geohash`, `codecs` | `betterknown`, `ngeohash` |
| `@millwork-ts/geo/wkt`     | `wkt`                      | `betterknown`             |
| `@millwork-ts/geo/geohash` | `geohash`                  | `ngeohash`                |

The root entry loads both peers. If you use only one codec, import its entry.

## Codecs

| Codec     | Value                                     | Raw                     |
| --------- | ----------------------------------------- | ----------------------- |
| `wkt`     | a frozen GeoJSON geometry                 | `"POINT(-79.38 43.65)"` |
| `geohash` | a frozen `{ lat, lng, error, precision }` | `"dpz83d"`              |

### wkt

- The codec writes WKT in the betterknown form, with a space after the keyword, such as
  `"POINT (1 2)"`. It reads both `"POINT(1 2)"` and `"POINT (1 2)"`.
- The codec reads lower-case keywords, such as `"point(1 2)"`, and writes upper case.
- The codec does not read EWKT, such as `"SRID=4326;POINT(1 2)"`. GeoJSON has no SRID, so a
  write would remove it.
- There is no WKB codec. PostGIS hex WKB is EWKB with an SRID, so a write would remove the SRID.
- The codec does not read `EMPTY` geometries, such as `"POINT EMPTY"`. They are bad input,
  because betterknown gives no geometry for them.
- betterknown needs no `Buffer`, so the entry loads in a browser.

### geohash

- `lat` and `lng` are the center of the cell. `error` is the half-size of the cell in
  degrees. `precision` is the length of the hash.
- The codec reads upper case and writes lower case.

## Options

| Codec     | Option      | Type     | Use                                                                                      |
| --------- | ----------- | -------- | ---------------------------------------------------------------------------------------- |
| `geohash` | `precision` | `number` | The length of the hash that the codec writes. The default is the precision of the value. |

## Equality

- `wkt`: `equals` compares the WKT form.
- `geohash`: `equals` compares the point and the precision. `"dpz83d"` equals `"DPZ83D"`.
  `"dpz83"` is a different cell.

## Example with WarpDrive

Register the codecs before the store calls `transformations()`, because `transformations()`
reads the registry when it runs. See the
[`@millwork-ts/warp-drive` README](https://github.com/ember-workbench/millwork/tree/main/packages/warp-drive#the-store).

```ts
import { codecs } from '@millwork-ts/geo'
import { registerCodecs, valueField } from '@millwork-ts/warp-drive'
import { withDefaults } from '@warp-drive/core/reactive'

registerCodecs(codecs)

export const StoreSchema = withDefaults({
  type: 'store',
  fields: [valueField('area', 'wkt'), valueField('cell', 'geohash', { precision: 7 })],
})
```
