# @millwork-ts/contract

Run-time helpers for the code that [`@millwork-ts/codegen`](https://github.com/ember-workbench/millwork/tree/main/packages/codegen) writes. Most apps do
not import it directly: the generated files do.

## Install

```bash
pnpm add @millwork-ts/contract @millwork-ts/core
```

## Exports

| Export                 | Use                                                                                            |
| ---------------------- | ---------------------------------------------------------------------------------------------- |
| `enumCodec(Cls, name)` | A Millwork codec for a real-enums class. An unknown value hydrates to `undefined`.             |
| `modelSchema(Cls)`     | A Standard Schema for a Formwright form model: raw JSON, a shape or value, or a record.        |
| `toJsonApi(map, ...)`  | Turns a REST or GraphQL response body into a JSON:API document, with the entity map.           |
| `contractHandler(map)` | A WarpDrive RequestManager handler that calls `toJsonApi` for each `options.contract` request. |

The package imports nothing from WarpDrive or real-enums at run time.

## Example

```ts
import { toJsonApi } from '@millwork-ts/contract'

const entities = {
  Order: { type: 'order', relations: { customer: { target: 'Customer', many: false } } },
  Customer: { type: 'customer', relations: {} },
}

toJsonApi(entities, 'Order', { id: 1, number: 'A-1', customer: { id: 'c1', name: 'Ada' } })
// { data: { type: 'order', id: '1', attributes: { number: 'A-1' },
//           relationships: { customer: { data: { type: 'customer', id: 'c1' } } } },
//   included: [{ type: 'customer', id: 'c1', attributes: { name: 'Ada' }, relationships: {} }] }
```

See the [codegen guide](https://ember-workbench.dev/millwork/codegen/) and
[ADR 0017](https://ember-workbench.dev/millwork/docs/adr/0017-normalizers/index.html).
