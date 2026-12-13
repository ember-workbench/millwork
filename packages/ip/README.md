# @millwork-ts/ip

Millwork codecs for IP addresses and CIDR ranges with
[ipaddr.js](https://github.com/whitequark/ipaddr.js).

## Install

```bash
pnpm add @millwork-ts/ip @millwork-ts/core ipaddr.js
```

Or copy the source into your app, so that you can change it
([Copy the source](https://ember-workbench.dev/millwork/guide/#copy)):

```bash
npx @millwork-ts/cli add ip
```

## Codecs

| Codec  | Value                                    | Raw                      |
| ------ | ---------------------------------------- | ------------------------ |
| `ip`   | a frozen ipaddr.js `IPv4` or `IPv6`      | `"192.168.0.1"`, `"::1"` |
| `cidr` | a frozen `{ address, prefix, contains }` | `"10.0.0.0/8"`           |

- IPv4 must have the four-part decimal form. The codecs do not read `"127.1"`, octal or hex
  forms, because different tools read these forms differently.
- The `ip` codec writes IPv6 in the short form of RFC 5952, such as `"2001:db8::1"`.
- The `cidr` codec keeps host bits as the server sent them: `"10.1.2.3/8"` stays
  `"10.1.2.3/8"`.
- `range.contains(address)` takes an address value or a string. It gives `false` for a bad
  address or for an address of a different kind. It does not throw.
- The package exports `ipaddr`, the ipaddr.js module.

## Options

| Codec | Option      | Type      | Use                                                                                                                                 |
| ----- | ----------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `ip`  | `unmapIPv4` | `boolean` | Read an IPv4-mapped IPv6 address, such as `"::ffff:10.0.0.1"`, as IPv4, and write it as IPv4: `"10.0.0.1"`. The default is `false`. |

## Equality

- `ip`: `equals` compares the kind and the normalized form. `"2001:DB8::1"` equals
  `"2001:db8:0:0:0:0:0:1"`. An IPv4 address does not equal its IPv4-mapped IPv6 form.
- `cidr`: `equals` compares the address and the prefix.

## Example with WarpDrive

Register the codecs before the store calls `transformations()`, because `transformations()`
reads the registry when it runs. See the
[`@millwork-ts/warp-drive` README](https://github.com/ember-workbench/millwork/tree/main/packages/warp-drive#the-store).

```ts
import { codecs } from '@millwork-ts/ip'
import { registerCodecs, valueField } from '@millwork-ts/warp-drive'
import { withDefaults } from '@warp-drive/core/reactive'

registerCodecs(codecs)

export const FirewallRuleSchema = withDefaults({
  type: 'firewall-rule',
  fields: [valueField('source', 'cidr'), valueField('lastClient', 'ip', { unmapIPv4: true })],
})
```
