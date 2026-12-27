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

- When one field of the group has a value, the required fields of the group count.
- The start values of a new group, and a checkbox that a person turns on and off, do not fill it.
- A choice in such a group is a `select`, because a person cannot clear radio buttons. The fields
  have no required mark.
- The model can have `null` or no value for the group. The form then makes its object. It does the
  same when the app gives the open form a new model.

**What `@onSubmit` gets from a form with such a group.** It gets a copy of the model. The form
remembers only the groups and lists that it made itself.

| Value in the form                                            | In the JSON                                                                                                                     |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| Not empty, also `false` and `0`                              | That value, or the form shows an error                                                                                          |
| An empty text, number, choice or list (`''`, `null`, `[]`)   | The empty value. When the contract refuses it: `null`. **Left out** when the contract refuses both                              |
| A group that the form made, with only its start values       | Left out, or `null` when the model had `null`. When the contract requires it, the form shows the errors                         |
| A group of the model, or one that a save sent, now empty     | The group with its empty values. When the contract refuses it: `null`. **Left out** when it refuses both                        |
| A checkbox that is off, but the contract accepts only `true` | `null` when the contract accepts it. **Left out** when it had no value before a person changed it. Else the form shows an error |

These rules are the same before and after a save, and for a value that the app writes into the
open model. When nobody changes the form and the contract accepts the model, the JSON is the JSON
of the model.

A group is empty when its fields have no value. Two things do not keep a group that the contract
refuses with a required value empty: a checkbox that is off, and data that has no field, such as an
`id`. But a group that is already empty when the form first shows it, and that has such data, does
not go away: the form shows the errors.

**What `@onSubmit` gets from a form with no such group.** It gets the object of the model. An empty
value that the contract refuses follows the table: then `@onSubmit` gets a copy of the model, with
`null` or with nothing in the place of that value. The other values stay the same objects. In a
part with logic, `<SchemaFields>` adds an empty list for a list of objects that the model does not
have, and the form sends it.

**Give no key with the value `undefined`.** The validator of Formwright 4.4.0 throws for such a key.
The form then does nothing at a submit, and shows no message. A reset can also write `undefined`. A
form leaves the key out when it has a group that can be empty, or an optional value that the
contract refuses when it is empty, such as a number. A form with none of these does not.

Each form can thus leave out a value that a person cleared. An optional `integer` that cannot be
`null` is an example, or an optional address that needs its city. The reason is always that the
contract has no way to say "empty". With a `PUT`, the value is gone. **With a `PATCH`, the server
keeps the old value, and the form says that it saved.** To clear such a value with a `PATCH`,
permit `null` in the contract.

Know these points before you use a form with a group that can be empty:

- `@onSubmit` gets a copy. `@didSubmit` and the `save()` of a model get the object in `@model`,
  with the empty groups in it. Send only what `@onSubmit` gets.
- The form writes the groups into the object in `@model`. Give it a copy, not a record of a store.
- When the app gives a group new data, it must give a new object. The form cannot see a value that
  the app writes into an object that the form made, and that a person clears again.
- A deep copy of an open model also has the groups that the form made. In the copy, they are data.
  A shallow copy (`{ ...model }`) keeps the same groups.
- Do not give the form a copy of its open model. The form does not know what a person did in the
  first object, so it can show an error at a checkbox that must be on, and that is off again.
- The model must be a plain object. In a class with `@tracked` fields, or in a `trackedObject`, a
  group with no value stops the render.
- Formwright 4.4.0 shows the errors of the option of a union with the fewest errors. When more than
  one rule fails in the option that a person chose, the only message can be "Choose one of the
  options", at the choice of the option. The form then cannot leave an empty value out, and a person
  must fill it.
- The form shows the default of a field in a new group. When a person changes nothing in the group,
  that default is not in the JSON. A new list row always has its defaults.

**Rules of a value.** A text or a number can have more than one schema: behind a `$ref`, in an
`allOf`, or in an `anyOf` or a `oneOf` next to `null`, as FastAPI writes an optional value. All of
them count. The form and its control have the strictest of each rule, and the form accepts `null`
when the contract accepts it.

- The rules next to a `$ref` count in OpenAPI 3.1 and in JSON Schema 2020-12. They do not count in
  OpenAPI 3.0 and in draft-07. In OpenAPI, `nullable: true` next to a `$ref` always counts.
- When no value can pass all the schemas, the form has no field for the value, and codegen gives a
  warning.
- Outside a part with logic, a form does not check `not`, `if`, `uniqueItems`, `contains`,
  `prefixItems`, an `anyOf` with more than one option for a value, and a `format` that its validator
  does not know. Codegen gives a warning for such a rule of a value with more than one schema. It
  gives no warning when the rule is in the only schema of the value.
- A form does not check a `pattern` that JavaScript cannot read, such as `(?i)^x` from Python.
  Codegen always gives a warning for it.
- A type can hold itself, for example a comment with a list of replies. But a `$ref` that leads back
  to itself with no object between stops the run with an error.

**Allowed values.** `enum` and `const` can have text, numbers and booleans, with or without a
`type`, and also behind a `$ref`. The JSON has the value of the contract with its type: `1` stays
the number `1`.

- A list of values is a choice. `x-enum-varnames` gives the labels. `null` in the list gives a
  `select` that a person can clear. An array of such values is a group of checkboxes.
- A constant has no field. The form sends it when it is required. An optional constant is not sent,
  but one that the model has stays.
- A constant or `null` (`Literal['x'] | None` in FastAPI) is a `select` with one option and a blank,
  because the form does not pick one for a person.
- `const: true` is a checkbox that must be on, because a form does not say "yes" for a person. When
  the value is optional, a person can turn the checkbox on and off again. The form then leaves the
  value out, but only when the model had no value before that. The server can have `true`, and the
  contract has no way to say "no", so the form shows an error.

Codegen also gives a warning for each property that a form cannot show, and for a schema with logic
that does not accept the `null` of the contract. Examples are a list of text, an `enum` with an
object in it, and an optional object with the name `constructor`.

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
