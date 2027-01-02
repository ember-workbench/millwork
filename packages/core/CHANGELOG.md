# @millwork-ts/core

## 1.4.0

### Patch Changes

- 3c5f3b6: Core has eight fixes.

  - `money`: a scale larger than 1000 on the `minor-scaled` or `snapshot` wire is bad input. It made `equals` block for seconds.
  - `ratio`: the codec reads a negative term, and writes a very small or a very large term with no exponent.
  - `latlng`: the `string` wire has no exponent, so the codec can read it again.
  - `mime-type` and `parseRfc9557` keep a parameter or an annotation with the name `__proto__`.
  - `parseIsoDuration`: a unit that is not a safe integer is bad input.
  - `multipleOf` in the field rules accepts each decimal multiple: 19.99 is a multiple of 0.01.
  - `ShapeArray.move` from an index that has no member changes nothing.

## 1.3.0

No changes in this release.

## 1.2.0

### Patch Changes

- 2910f7b: The homepage and the docs links are now on https://ember-workbench.dev/.

## 1.1.1

### Patch Changes

- d3f2cf3: Publish through OIDC trusted publishing only, with the Ember Workbench release kit. Each version from this release on has npm provenance.

## 1.1.0

### Minor Changes

- 7b66d71: Add codegen. `@millwork-ts/codegen` (the `millwork-codegen` CLI) reads one OpenAPI, JSON:API or
  GraphQL contract and writes the WarpDrive schemas, the Millwork shapes and values, the
  real-enums classes, the Formwright validators and the harnessed mocks. `@millwork-ts/contract`
  has the run-time helpers that the generated code uses.

  Core: a field takes `rules` (`minLength`, `pattern`, `minimum`, `maxItems` and the other JSON
  Schema keywords). `shapeSchema` checks them. Hydrate does not (ADR 0016).

## 1.0.0

### Major Changes

- 0a16254: First release of Millwork: shapes, values and wire codecs for WarpDrive and ember-data.

  - `@millwork-ts/core`: the codec contract, `Shape` and `Value`, change tracking, Standard Schema support, and the codecs that need no peer library.
  - `@millwork-ts/warp-drive`: Transformations and value, shape and shape array fields for SchemaRecord, and `@attr` transforms and decorators for legacy Models.
  - Adapter packages for Temporal, luxon, date-fns, Day.js, dinero.js, decimal libraries, libphonenumber-js, culori, js-quantities, semver, ipaddr.js, rrule, croner, WKT and geohash.
