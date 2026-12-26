---
'@millwork-ts/codegen': minor
---

Add the target `formwright-forms`. It writes `forms.gts`, with one Glimmer form component for each input type of the contract.

- The target is opt-in: add `'formwright-forms'` to `targets`. A config with no `targets` gives the same output as before.
- An input type is a request body in OpenAPI and JSON:API, an `input` in GraphQL, and the root type in JSON Schema.
- Each property gets a typed `<f.Field>`, a nested form or a list. A property with no control, such as a list of text, gives a warning.
- A union, and a part with `if`, `then` and `else` or with dependent properties, renders `<SchemaFields>` with the schema of that part.
- Each form has the type of its model, `OrderFormModel`, and a function that makes a new one, `orderFormModel()`. The model is the JSON of the request.
- The app needs `@ember-formwright/ember` and `@ember-formwright/json-schema`, 4.4 or later.
