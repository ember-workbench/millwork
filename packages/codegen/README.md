# @millwork-ts/codegen

Generate the typed parts of the Ember Workbench from one API contract.

One OpenAPI 3.0 or 3.1, JSON:API, GraphQL or JSON Schema (2020-12 or draft-07) contract gives:

- **WarpDrive** resource schemas and record types (SchemaRecord, or legacy mode).
- **Millwork** shape and value classes, with the contract rules.
- **[real-enums](https://ember-workbench.dev/real-enums/)** classes.
- **[Formwright](https://ember-workbench.dev/ember-formwright/)** validators (Standard Schema).
  The opt-in target `formwright-forms` also writes a Glimmer form for each input type. It needs
  `@ember-formwright/ember` and `@ember-formwright/json-schema`, 4.4 or later.
- **[harnessed](https://ember-workbench.dev/harnessed/)** factories, mock state and API harnesses.
- Request builders, and for REST and GraphQL a handler that turns each response into JSON:API.
  A JSON Schema has no operations, so it gives no requests and no API harnesses.

**Guide:** [ember-workbench.dev/millwork/codegen](https://ember-workbench.dev/millwork/codegen/)

## Install

```bash
pnpm add -D @millwork-ts/codegen
pnpm add @millwork-ts/core @millwork-ts/warp-drive @millwork-ts/contract @real-enums/core
pnpm add -D @harnessed-ts/mock   # the mocks
pnpm add -D graphql              # GraphQL contracts only
```

The output goes through Prettier when the app has it (an optional peer).

## Use

```ts
// millwork.config.ts
import { defineConfig } from '@millwork-ts/codegen'

export default defineConfig({
  source: { path: 'api/openapi.yaml' },
  out: 'app/generated',
  dates: '@millwork-ts/temporal',
})
```

```bash
npx millwork-codegen            # write the files
npx millwork-codegen --check    # fail when a file differs from the contract
npx millwork-codegen --watch    # write again when the contract (or a file that it refs) changes
npx millwork-codegen explain    # show how each type was classified, and why
```

A TypeScript config needs Node 22.18 or later. On an older Node, use `millwork.config.mjs` or
`millwork.config.json`.

## Config

| Key             | Use                                                                                          |
| --------------- | -------------------------------------------------------------------------------------------- |
| `source`        | `{ path, kind? }`. With no kind, codegen reads the file and decides by its keys.             |
| `out`           | The output directory. The default is `app/generated`.                                        |
| `targets`       | `warp-drive`, `millwork`, `real-enums`, `formwright`, `harnessed`, `formwright-forms`.       |
| `door`          | `'schema-record'` (the default) or `'legacy'`.                                               |
| `dates`         | The Millwork date package, such as `@millwork-ts/temporal`. There is no default.             |
| `scalars`       | GraphQL custom scalars to codecs: `{ DateTime: 'datetime' }`.                                |
| `codecs`        | Replace the codec of one field: `{ 'Order.total': { name: 'money', options: {...} } }`       |
| `classify`      | Replace the classifier: `{ Address: 'value' }`.                                              |
| `extend`        | Use your own class for a type: `{ Address: '../models/address.js' }`.                        |
| `baseUrl`       | The API base URL for the requests and the mocks.                                             |
| `decorators`    | `'standard'` (the default), or `'legacy'` for Ember apps: `declare` fields and `http` mocks. |
| `enumAccessors` | `false` removes the `@is()` accessors from the enum classes.                                 |

## JSON Schema

```ts
export default defineConfig({
  source: { path: 'schemas/order.schema.json' }, // or { kind: 'json-schema', path }
  dates: '@millwork-ts/temporal',
})
```

- A `$schema`, `$defs`, `definitions` or `properties` key selects the JSON Schema reader.
  Codegen reads 2020-12 and draft-07. With no `$schema`, the reader uses 2020-12.
  `kind: 'json-schema'` selects the reader for any file.
- Each entry of `$defs` (2020-12) or `definitions` (draft-07) becomes a named type. The root
  schema becomes a type too. Its name is `x-millwork-name`, then `title`, then the file name.
- A relative `$ref` (`./address.schema.json#/$defs/Address`) loads that file. A URL `$ref`, or
  a `$ref` out of the folder of the source file, stops the run.
- A `oneOf` of named schemas becomes a union when one property is required in each member and
  has a different `const` in each.
- An object is an entity only with `x-millwork: entity` or `classify`.
- Codegen warns on `if`, `then`, `else`, `patternProperties`, `prefixItems` and `$dynamicRef`,
  and keeps the other rules of the field.

## Formwright forms

The opt-in target `formwright-forms` writes `forms.gts`. Give a form its model and `@onSubmit`:

```gts
import { OrderForm, orderFormModel } from 'my-app/generated/forms'

const order = orderFormModel()

<template><OrderForm @model={{order}} @onSubmit={{save}} /></template>
```

The model is the JSON of the request, and `@onSubmit` gets that JSON.

**Groups that can be empty.** An object that the contract can leave out, or that can be `null`, is
a group of fields that a person can leave empty. The contract can say it with `required`,
`type: ['object', 'null']`, `nullable: true`, or `null` in a `oneOf` or an `anyOf`. The same is
true for money and for a union.

- An empty group is not in the JSON that `@onSubmit` gets, or it is `null`. The form sends only
  what the contract accepts. When the contract accepts both, a group that was `null`, or that the
  model had and a person cleared, is `null`.
- When one field of the group has a value, the required fields of the group count.
- When a person clears each field again, the group is empty again. A choice in such a group is a
  `select`, because a person cannot clear radio buttons.
- The start values of a new group, and a checkbox that is off, do not fill the group.
- The fields of such a group have no required mark.
- The model can have `null` or no value for the group. The form then makes its object.
- In a form with such a group, a cleared value is not in the JSON when the contract does not
  accept `null` or an empty text.

**Allowed values.** `enum` and `const` can have text, numbers and booleans, with or without a
`type`, and also behind a `$ref`. The JSON has the value of the contract with its type: `1` stays
the number `1`.

- A list of values is a choice. `x-enum-varnames` gives the labels. `null` in the list gives a
  `select` that a person can clear. An array of such values is a group of checkboxes.
- A constant has no field, and the form sends it. `const: true` is a checkbox that must be on,
  because a form does not say "yes" for a person.

Codegen gives a warning for each property that a form cannot show, and for a schema with logic
that does not accept the `null` of the contract. Examples are a list of text, and an `enum` with
an object in it.

## Names

- A path parameter that is not an identifier gets a safe name: `{order-id}` is `orderId`.
- Two enum values with the same member name, such as `+1` and `-1`, stop the run. In OpenAPI and
  JSON Schema, `x-enum-varnames` gives the member names.

## Classification

An object becomes an entity, a shape or a value, in this order:

1. A mark: `x-millwork: entity | shape | value`, `@millwork(kind: ...)` in GraphQL, or `classify`.
2. Entity: a JSON:API resource, a GraphQL type with `id: ID!`, or an object with `id` that a
   response gives at the top level. A JSON Schema has no responses, so only a mark makes an
   entity.
3. Value: each property is `readOnly`.
4. Shape: every other object.

See [ADR 0015](https://ember-workbench.dev/millwork/docs/adr/0015-codegen-classification/index.html).
