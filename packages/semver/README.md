# @millwork-ts/semver

A Millwork codec for semantic versions with [semver](https://github.com/npm/node-semver).

## Install

```bash
pnpm add @millwork-ts/semver @millwork-ts/core semver
```

Or copy the source into your app, so that you can change it
([Copy the source](https://ember-workbench.dev/millwork/guide/#copy)):

```bash
npx @millwork-ts/cli add semver
```

## Codecs

| Codec    | Value             | Raw              |
| -------- | ----------------- | ---------------- |
| `semver` | a frozen `SemVer` | `"1.2.3-beta.1"` |

- Each hydrate makes a new `SemVer` instance, and the codec freezes it.
- `value.inc()` and `value.format()` change the instance, so they throw a `TypeError` on the
  frozen value. To get the next version, use `semver.inc(value.version, 'patch')` from the
  `semver` package. It gives a string.
- The codec writes the version with its build metadata, such as `"1.2.3+sha.5114f85"`.
- A leading `v` is removed: `"v1.2.3"` is written as `"1.2.3"`.

## Options

| Option  | Type      | Use                                                                          |
| ------- | --------- | ---------------------------------------------------------------------------- |
| `loose` | `boolean` | Read loose forms, such as `"=1.2.3"` and `"01.2.3"`. The default is `false`. |

## Equality

`equals` uses `semver.eq`. It ignores build metadata, as SemVer 2.0.0 tells. `"1.2.3+a"`
equals `"1.2.3+b"`. To sort versions, use `semver.compare`.

## Example with WarpDrive

Register the codecs before the store calls `transformations()`, because `transformations()`
reads the registry when it runs. See the
[`@millwork-ts/warp-drive` README](https://github.com/ember-workbench/millwork/tree/main/packages/warp-drive#the-store).

```ts
import { codecs } from '@millwork-ts/semver'
import { registerCodecs, valueField } from '@millwork-ts/warp-drive'
import { withDefaults } from '@warp-drive/core/reactive'

registerCodecs(codecs)

export const ReleaseSchema = withDefaults({
  type: 'release',
  fields: [valueField('version', 'semver')],
})
```
