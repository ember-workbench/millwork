# @millwork-ts/dinero

## 1.4.0

### Patch Changes

- 66a70fa: The `dinero` codec has three fixes. `equals` no longer throws when the scales of two amounts are far apart. A scale larger than 1000 on the wire is now bad input. The `currencies` option now finds a code that is not in upper case, such as `sUSD`.
- Updated dependencies [3c5f3b6]
  - @millwork-ts/core@1.4.0

## 1.3.0

### Patch Changes

- @millwork-ts/core@1.3.0

## 1.2.0

### Patch Changes

- 2910f7b: The homepage and the docs links are now on https://ember-workbench.dev/.
- Updated dependencies [2910f7b]
  - @millwork-ts/core@1.2.0

## 1.1.1

### Patch Changes

- d3f2cf3: Publish through OIDC trusted publishing only, with the Ember Workbench release kit. Each version from this release on has npm provenance.
- Updated dependencies [d3f2cf3]
  - @millwork-ts/core@1.1.1

## 1.1.0

### Patch Changes

- Updated dependencies [7b66d71]
  - @millwork-ts/core@1.1.0

## 1.0.0

### Major Changes

- 0a16254: First release of Millwork: shapes, values and wire codecs for WarpDrive and ember-data.

  - `@millwork-ts/core`: the codec contract, `Shape` and `Value`, change tracking, Standard Schema support, and the codecs that need no peer library.
  - `@millwork-ts/warp-drive`: Transformations and value, shape and shape array fields for SchemaRecord, and `@attr` transforms and decorators for legacy Models.
  - Adapter packages for Temporal, luxon, date-fns, Day.js, dinero.js, decimal libraries, libphonenumber-js, culori, js-quantities, semver, ipaddr.js, rrule, croner, WKT and geohash.

### Patch Changes

- Updated dependencies [0a16254]
  - @millwork-ts/core@1.0.0
