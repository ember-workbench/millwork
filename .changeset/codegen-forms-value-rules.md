---
'@millwork-ts/codegen': patch
---

The forms of `formwright-forms` have the rules of a value that has more than one schema.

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
