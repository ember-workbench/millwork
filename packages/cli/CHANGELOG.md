# @millwork-ts/cli

## 1.4.0

### Minor Changes

- 4e06200: The new `@millwork-ts/cli` package copies the source of the Millwork codec packages into your app, as the `add` command of shadcn/ui does: `npx @millwork-ts/cli add luxon`. `list` shows the codecs. A copy uses `@millwork-ts/core` from npm. `add` again updates a copy that you did not change, and `--dry-run`, `--diff` and `--view` show the changes first. The README of each codec package shows its copy command.
