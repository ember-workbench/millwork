# @millwork-ts/decimal

A Millwork codec factory for exact decimals with
[decimal.js](https://mikemcl.github.io/decimal.js/), [big.js](https://mikemcl.github.io/big.js/)
or [bignumber.js](https://mikemcl.github.io/bignumber.js/).

## Install

Install one of the three libraries.

```bash
pnpm add @millwork-ts/decimal @millwork-ts/core decimal.js
```

Or copy the source into your app, so that you can change it
([Copy the source](https://ember-workbench.dev/millwork/guide/#copy)):

```bash
npx @millwork-ts/cli add decimal
```

## Codecs

This package has one factory, `decimalCodec(lib)`. Give it the `Decimal`, `Big` or `BigNumber`
constructor. It gives a codec with the name `big-decimal`. Give a second argument to use another name. The default name does not clash with the `decimal` codec of `@millwork-ts/core`.

```ts
import Decimal from 'decimal.js'
import { decimalCodec } from '@millwork-ts/decimal'

export const decimal = decimalCodec(Decimal)
```

| Codec     | Value                                       | Raw                               |
| --------- | ------------------------------------------- | --------------------------------- |
| `decimal` | an instance of the library that you give it | `"123.45"`; a number on read only |

- The codec reads a decimal string. Exponent notation, such as `"1e21"`, is accepted.
- The codec reads a finite number, such as `19.99`. It never writes a number.
- The codec writes plain notation, such as `"1000000000000000000000"`.
- `NaN` and `Infinity` are bad input.
- The three libraries remove trailing zeros. `"123.4500"` writes back as `"123.45"`. Use the
  `scale` option to keep a fixed number of digits.
- The value is frozen.

The package has no ready codec, because the three libraries are optional peers. A ready codec
would import a library that you possibly do not have.

## Options

| Option  | Type     | Use                                                                                                              |
| ------- | -------- | ---------------------------------------------------------------------------------------------------------------- |
| `scale` | `number` | The number of digits after the point on serialize. It never rounds: it throws a `RangeError` if digits are lost. |

## Equality

`equals` uses the `eq` method of the library. `1.50` equals `1.5`.

## Example with WarpDrive

Register the codecs before the store calls `transformations()`, because `transformations()`
reads the registry when it runs. See the
[`@millwork-ts/warp-drive` README](https://github.com/ember-workbench/millwork/tree/main/packages/warp-drive#the-store).

```ts
import Decimal from 'decimal.js'
import { decimalCodec } from '@millwork-ts/decimal'
import { registerCodecs, valueField } from '@millwork-ts/warp-drive'
import { withDefaults } from '@warp-drive/core/reactive'

registerCodecs({ 'big-decimal': decimalCodec(Decimal) })

export const InvoiceSchema = withDefaults({
  type: 'invoice',
  fields: [valueField('taxRate', 'big-decimal', { scale: 4 })],
})
```
