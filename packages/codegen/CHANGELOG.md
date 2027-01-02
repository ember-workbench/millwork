# @millwork-ts/codegen

## 1.4.0

### Minor Changes

- 9562be3: Add the target `formwright-forms`. It writes `forms.gts`, with one Glimmer form component for each input type of the contract.

  - The target is opt-in: add `'formwright-forms'` to `targets`. A config with no `targets` gives the same output as before.
  - An input type is a request body in OpenAPI and JSON:API, an `input` in GraphQL, and the root type in JSON Schema.
  - Each property gets a typed `<f.Field>`, a nested form or a list. A property with no control, such as a list of text, gives a warning.
  - A union, and a part with `if`, `then` and `else` or with dependent properties, renders `<SchemaFields>` with the schema of that part.
  - Each form has the type of its model, `OrderFormModel`, and a function that makes a new one, `orderFormModel()`. The model is the JSON of the request.
  - The app needs `@ember-formwright/ember` and `@ember-formwright/json-schema`, 4.4 or later.

### Patch Changes

- 9ec4d79: Codegen now gives valid output for contracts that it did not handle.

  - Quotes, line breaks and comment ends in the text of the contract are escaped.
  - A path parameter such as `{order-id}` or `{class}` gets a safe name, and a colon in a path is not a parameter.
  - `exclusiveMinimum: true` and `exclusiveMaximum: true` of OpenAPI 3.0 become limits.
  - A `oneOf` or `anyOf` with `type: 'null'` makes the field nullable.
  - The `$ref` of a response or a request body is followed. One that names another file, or nothing, stops the run, as the `$ref` of a schema does.
  - A GraphQL type that holds itself no longer makes codegen fail.
  - A JSON:API contract can have a response or a relationship that is an enum or a union.
  - The factories give sample values that obey `multipleOf`, the limits, the pattern and the length rules.
  - The `codecs` option also sets the type of a list.
  - The mocks have no unused parameter.
  - Two enum values with one member name stop the run. `x-enum-varnames` gives the names.
  - `--config` with no file is an error.

- e30dc06: The forms of `formwright-forms` accept an empty optional group and each kind of allowed value.

  - A person can leave out an optional object, money value or union. When one of its fields has a value, its required fields count.
  - `@onSubmit` of such a form gets a copy of the model. What nobody changed goes back as it came. An empty value or group goes back empty, or as `null` when the contract refuses that, and it is left out only when the contract refuses both.
  - An object, a list, a money value and a union can be `null`: by `type`, `nullable`, `oneOf` or `anyOf`, also behind a `$ref`. The form accepts `null` in its model, shows an empty group, and sends `null` or no value.
  - An `enum` or a `const` of numbers, booleans or more than one type, with `null` or with no `type`, gives a choice with the right options, a checkbox or a constant. A constant or `null` is a choice with a blank. The JSON keeps the type of each value, and the form refuses a value that is not in the list.
  - A list of values that a control cannot show, and a `null` branch of a schema with logic, now give a warning.
  - A `oneOf` with a `null` option and a discriminator with no `mapping` does not stop the run.
  - For each target: an `enum` with no text and no `type`, such as `{ enum: [0, 1] }`, is a number or a boolean, and the mocks use its first value. It stopped a run with `harnessed`, and it gave an enum class with no member.

- 1497ec3: The forms of `formwright-forms` have the rules of a value that has more than one schema.

  - The rules behind a `$ref`, in an `allOf`, and in an `anyOf` or a `oneOf` with `null` (as FastAPI writes an optional value) are in the form and in its control. They were gone with no warning. The strictest rule counts.
  - The form accepts `null` of a named text or number that can be `null`.
  - An `allOf` of plain values gets a field, and so does a value with its `type` next to an `anyOf`.
  - In OpenAPI 3.0, a rule next to a `$ref` does not count in a form.
  - In a part with logic, a number that can be `null` gets a number control. It had a text control, and the form refused each number.
  - When a person clears an optional value and the contract refuses the empty value, `@onSubmit` gets `null` in its place, or no value. The form showed an error before.
  - Codegen gives a warning for a rule that such a form does not check.
  - A `pattern` that JavaScript cannot read, such as `(?i)^x`, gives a warning. It stopped the form at each submit.
  - A person can turn an optional `const: true` checkbox on and off again. The form leaves the value out. It showed an error that a person could not remove.
  - An open form accepts a new `@model` that has no object for a union, or for an object in a part with logic. The page stopped before.
  - An empty optional list that another empty value requires does not stop the form.
  - A form with a value that a person can clear leaves out a key with the value `undefined`. Such a key stopped the submit with no message.
  - For each target: a `$ref` that leads back to itself with no object between stops the run with a clear error, and not with "Maximum call stack size exceeded". A type that holds itself through an object with no name, such as the items of a named list, now gives its output. It stopped the run with the same message.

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
