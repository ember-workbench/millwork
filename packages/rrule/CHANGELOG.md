# @millwork-ts/rrule

## 1.4.0

### Patch Changes

- 5769c9f: The `rrule` codec now treats these rules as bad input: an `INTERVAL` below 1, a `BYMONTHDAY` of 0 only, a `BYEASTER` that is not a number, and an `EXRULE` that breaks a rule for `RRULE` lines, such as `FREQ=SECONDLY`. rrule can iterate most of them with no end.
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
