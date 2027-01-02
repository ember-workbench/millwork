# @millwork-ts/cli

## 1.4.0

### Minor Changes

- 4e06200: The new `@millwork-ts/cli` package copies the source of the Millwork codec packages into your app, as the `add` command of shadcn/ui does: `npx @millwork-ts/cli add luxon`. `list` shows the codecs. A copy uses `@millwork-ts/core` from npm. `add` again updates a copy that you did not change, and `--dry-run`, `--diff` and `--view` show the changes first. The README of each codec package shows its copy command.

### Patch Changes

- 56264ee: `add` finds the package manager of a monorepo: it looks for the lockfile, or for `packageManager`
  in `package.json`, from the folder of your app up to the root of your Git repo. Before, it ran
  `npm install` in an app of a pnpm, yarn or bun monorepo.

  It also stops when the folder of `--cwd` does not exist, and when `--path` is empty and the record
  has another path. It names the JSON file that is not valid, and it accepts a folder such as `..foo`.
