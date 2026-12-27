---
'@millwork-ts/codegen': patch
---

The forms of `formwright-forms` accept an empty optional group and each kind of allowed value.

- A person can leave out an optional object, money value or union. When one of its fields has a value, its required fields count.
- `@onSubmit` of such a form gets a copy of the model. What nobody changed goes back as it came. An empty value or group goes back empty, or as `null` when the contract refuses that, and it is left out only when the contract refuses both.
- An object, a list, a money value and a union can be `null`: by `type`, `nullable`, `oneOf` or `anyOf`, also behind a `$ref`. The form accepts `null` in its model, shows an empty group, and sends `null` or no value.
- An `enum` or a `const` of numbers, booleans or more than one type, with `null` or with no `type`, gives a choice with the right options, a checkbox or a constant. A constant or `null` is a choice with a blank. The JSON keeps the type of each value, and the form refuses a value that is not in the list.
- A list of values that a control cannot show, and a `null` branch of a schema with logic, now give a warning.
- A `oneOf` with a `null` option and a discriminator with no `mapping` does not stop the run.
- For each target: an `enum` with no text and no `type`, such as `{ enum: [0, 1] }`, is a number or a boolean, and the mocks use its first value. It stopped a run with `harnessed`, and it gave an enum class with no member.
