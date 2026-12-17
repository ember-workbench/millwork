# @millwork-ts/codegen

## 1.4.0

No changes in this release.

## 1.3.0

### Minor Changes

- 720df5f: Document JSON Schema input. The CLI help text names JSON Schema, says that `--watch` watches each file that a JSON Schema `$ref` names, and says how codegen selects the reader. The README has a JSON Schema section.
- b292bec: A JSON Schema can be in many files. The reader loads each file that a relative `$ref` names (for example `./address.schema.json#/$defs/Address`) through the `read` option, one time for each file. A type from another file gets a source with that file name. A `$ref` that is a URL, or that resolves out of the folder of the source file, stops the run. Two files that give the same type name stop the run with the two pointers; `x-millwork-name` on a definition gives its type name. The reader writes one warning for each schema with `if`, `then`, `else`, `patternProperties`, `prefixItems` or `$dynamicRef`, and continues. `--watch` watches each file of the file graph. The new `sourceFiles` function gives these files, and `CliIo` gets an optional `signal` that stops `--watch`. A `$ref` in a file resolves in that file, also through `allOf` and through a `$ref` to a part of a schema. A `$ref` to an `$anchor`, to the root of the source file, with a bad percent escape, or with `\` in its path stops the run with a contract error. With no `$schema` key, a file with `$defs`, `definitions` or `properties` also goes to the JSON Schema reader.
- cdc41dd: Read JSON Schema files (2020-12 and draft-07) with the new source kind `json-schema`. With no `source.kind`, codegen reads the file and decides by its keys: `openapi`, `__schema` or `$schema`. Each entry of `$defs` or `definitions` becomes a named type, and the root schema becomes a type with the name from `x-millwork-name`, `title` or the file name. A `oneOf` or `anyOf` of named schemas with a required `const` property becomes a union. An object is an entity only with `x-millwork: entity` or `classify` in the config. A JSON Schema gives no requests, no normalizers and no API harnesses: the mocks file has the factories only. For each contract, a field reads the first item of `examples` when it has no `example`.

### Patch Changes

- 110f6bf: Move the schema code of the OpenAPI reader to a shared schema walker (`read/schema.ts`). The OpenAPI output does not change. A local `$ref` to a part of a named schema, for example `#/components/schemas/A/properties/b`, now resolves. Before, codegen stopped with "$ref not found".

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
