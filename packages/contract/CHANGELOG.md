# @millwork-ts/contract

## 1.4.0

### Patch Changes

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

### Minor Changes

- 7b66d71: Add codegen. `@millwork-ts/codegen` (the `millwork-codegen` CLI) reads one OpenAPI, JSON:API or
  GraphQL contract and writes the WarpDrive schemas, the Millwork shapes and values, the
  real-enums classes, the Formwright validators and the harnessed mocks. `@millwork-ts/contract`
  has the run-time helpers that the generated code uses.

  Core: a field takes `rules` (`minLength`, `pattern`, `minimum`, `maxItems` and the other JSON
  Schema keywords). `shapeSchema` checks them. Hydrate does not (ADR 0016).

### Patch Changes

- Updated dependencies [7b66d71]
  - @millwork-ts/core@1.1.0
