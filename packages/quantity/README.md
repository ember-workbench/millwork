# @millwork-ts/quantity

A Millwork codec for units of measure with
[js-quantities](https://github.com/gentooboontoo/js-quantities).

## Install

```bash
pnpm add @millwork-ts/quantity @millwork-ts/core js-quantities
```

Or copy the source into your app, so that you can change it
([Copy the source](https://ember-workbench.dev/millwork/guide/#copy)):

```bash
npx @millwork-ts/cli add quantity
```

## Codecs

| Codec      | Value                        | Raw                                              |
| ---------- | ---------------------------- | ------------------------------------------------ |
| `quantity` | a frozen js-quantities `Qty` | `{ "value": 12.5, "unit": "kg" }` or `"12.5 kg"` |

- The codec reads both raw forms, whatever the `wire` option is.
- A string must start with a number. `"kg"` and `""` are bad input.
- A unit cannot have its own number. `{ "value": 2, "unit": "3 kg" }` is bad input.
- The codec writes the unit of the value. It does not convert the value to a different unit.
- js-quantities writes some units in its own case. For example, `mg/dL` is written as `mg/dl`.
  If your server uses case-sensitive UCUM codes, do a check of your units.
- The package exports `Qty`, the js-quantities function with types. js-quantities has no types
  of its own.

## Options

| Option | Type                     | Use                                                            |
| ------ | ------------------------ | -------------------------------------------------------------- |
| `wire` | `'object'` \| `'string'` | The raw form that the codec writes. The default is `'object'`. |

## Equality

`equals` converts the two values to one unit, then compares them. `"1 m"` equals `"100 cm"`.
Values with incompatible units, such as `kg` and `m`, are not equal.

## Example with WarpDrive

Register the codecs before the store calls `transformations()`, because `transformations()`
reads the registry when it runs. See the
[`@millwork-ts/warp-drive` README](https://github.com/ember-workbench/millwork/tree/main/packages/warp-drive#the-store).

```ts
import { codecs } from '@millwork-ts/quantity'
import { registerCodecs, valueField } from '@millwork-ts/warp-drive'
import { withDefaults } from '@warp-drive/core/reactive'

registerCodecs(codecs)

export const ParcelSchema = withDefaults({
  type: 'parcel',
  fields: [valueField('weight', 'quantity', { wire: 'string' })],
})
```
