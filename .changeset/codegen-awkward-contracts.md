---
'@millwork-ts/codegen': patch
---

Codegen now gives valid output for contracts that it did not handle.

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
