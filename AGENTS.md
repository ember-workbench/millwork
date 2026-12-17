# Millwork

Millwork turns wire data into real objects for WarpDrive and ember-data. The plan is the PRD
page `docs/prd/2026-12-01-millwork-plan/index.html`. The research is in
[docs/research.md](docs/research.md). Design decisions are ADR pages in `docs/adr/`.
`docs/index.html` is the knowledge base of these pages (see "Plans and decisions").

## Skillsaw

When working in this repository, use the Skillsaw skills that apply to your task.

## The gate

Run all of these before you say that a change is done:

```bash
pnpm install
pnpm format:check
pnpm build
pnpm lint
pnpm typecheck
pnpm test
```

Adapter packages import the **built** output of `@millwork-ts/core` for `tsc` and for the
example app. Run `pnpm build` after a change to core, before you type-check them.

In vitest, each package except core aliases `@millwork-ts/core` to core's source with the
shared `coreSourceAlias` (`packages/core/tests/vitest-alias.ts`). The conformance helper imports
core's source, and one module copy keeps `onInvalid` the same for the helper and the codecs.

## Rules

- Write the test first. Run it and see it fail. Then write the code.
- Make every codec with `defineCodec` from `@millwork-ts/core`. Do not write the `Codec`
  object by hand, because `defineCodec` gives the null, error and freeze rules.
- `hydrate` never throws. `serialize` throws a `TypeError` on a value of the wrong type.
- A codec value is immutable. Use an immutable library type, or a frozen plain object.
- Core and every codec package import nothing from Ember or WarpDrive.
- The `@millwork-ts/warp-drive/legacy` entry imports nothing from WarpDrive at runtime.
- In `src/`, check types with `@sindresorhus/is`, not `typeof`. The lint rule enforces this.
- Use the terms `shape` (mutable, tracked) and `value` (immutable). Do not use "fragment".
- Write all prose in ASD-STE100 Simplified Technical English.

## Plans and decisions

The plan and the ADRs are skillsaw pages: one HTML file for each, and the HTML is the source.
They are on the site at https://ember-workbench.dev/millwork/docs/index.html. Do not write a new
plan or ADR in Markdown.

- A new decision: `npx @skillsaw/cli adr new <slug> --title "<Decision>" --owner "<Deciders>" --prd docs/prd/2026-12-01-millwork-plan`.
- After you edit a page: `npx @skillsaw/cli adr build <file>` (or `prd build`), then
  `npx @skillsaw/cli tree build`. Do not edit `docs/adr/index.html`, `docs/prd/index.html`,
  `docs/index.html` or `docs/*/_assets/`: the CLI writes them.
- `docs/tree.json` places the pages in the knowledge base. Its `up` link goes to the Ember
  Workbench knowledge base.
- The pages that came from Markdown keep the text of the Markdown file. A section that the
  Markdown file did not have says "Not recorded in the original ADR" (or plan), so
  `adr check` and `prd check` report those sections.
