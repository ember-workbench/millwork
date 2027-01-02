# Contributing

## Layout

| Path                  | Contents                                                                                             |
| --------------------- | ---------------------------------------------------------------------------------------------------- |
| `packages/core`       | `@millwork-ts/core`: the codec contract, shapes, values and the codecs that need no peer library     |
| `packages/warp-drive` | `@millwork-ts/warp-drive`: Transformations, `@attr` transforms and nested fields for WarpDrive       |
| `packages/<library>`  | `@millwork-ts/<library>`: the codecs for one peer library                                            |
| `docs/site/`          | The website (see "The website")                                                                      |
| `docs/prd/`           | The plan and the milestones, as a skillsaw PRD page                                                  |
| `docs/adr/`           | Architecture decision records, as skillsaw ADR pages                                                 |
| `docs/index.html`     | The knowledge base of the plan and the ADRs (`docs/tree.json`; see AGENTS.md, "Plans and decisions") |

## The gate

See [AGENTS.md](AGENTS.md), section "The gate". CI runs the same commands on Node 22 and 24, and
runs the unit tests again with the lowest supported WarpDrive (5.8.0).

## The website

[ember-workbench.dev/millwork](https://ember-workbench.dev/millwork/) comes from `docs/site/`. The pages are
hand-written HTML in the shared look of the Ember Workbench. The only build step is the search
index (see below).

- `index.html` is the landing page.
- `guide/index.html` is the guide, and `codegen/index.html` is the codegen guide.
- `workbench-landing.css` is the look of the landing page, and `workbench-guide.css` is the look of
  the guides. `site.css` and `guide.css` have only the rules that this site adds.
- `vendor/prism/` is a copy of Prism 1.29.0 (`components/*.min.js`). It colours the code samples, and
  `site.css` has its colours.
- `llms.txt` has the rules for AI coding agents.
- The header, the footer and each `workbench-*.css` file come from the Ember Workbench kit in
  `scripts/workbench-footer/`. Do not edit them by hand. Change `workbench-footer.json`, then run
  `node scripts/workbench-footer/footer.mjs`. After an update of the kit, also copy its `guide.css`
  to `docs/site/workbench-guide.css`. `pnpm test` fails when a file is not current.
- The search opens the palette of the Workbench on ember-workbench.dev. In other places `site.js`
  opens the Scribe command palette of this site. The bundle is a copy in `vendor/scribe-palette/`. `pages.yml` runs `node scripts/scribe-palette/index.mjs`, which
  writes `search-index.json`. `scripts/scribe-palette/README.md` tells how to update the bundle.

`.github/workflows/pages.yml` deploys the site on each push to `main` that changes `docs/site/`
or the skillsaw pages. It copies `docs/adr/`, `docs/prd/` and `docs/index.html` to `docs/` of
the site, so the knowledge base is at https://ember-workbench.dev/millwork/docs/index.html.

No tool makes the site from the code. So **a PR that changes something that the site shows
also changes the site**:

- **A package is added, removed or renamed:** change the package grid on the landing page, the
  tables in the guide, the package list in `llms.txt`, the package table in `README.md`, and
  the `packages` list in `scripts/api-docs.test.mjs`.
- **A codec name, a wire form or an option changes:** change its row in the guide tables.
- **A public API in a snippet changes** (`defineCodec`, `Shape`, `Value`, `field`,
  `valueField`, `shapeField`, `checkout`, `transformations`, `modelSchema` and others): change
  each snippet that uses it, on the landing page, in the guide, in `llms.txt` and in the
  READMEs. Search `docs/site/` for the name.
- **A public API is added:** add a guide section if it changes how people write code. Add a
  rule to `llms.txt` if agents must use it in a specific way.
- **An ADR changes a WarpDrive limit:** change the "Known limits" section of the guide.
- **The headline or the package list changes:** render the share image again:
  `node scripts/workbench-footer/card.mjs docs/site/index.html docs/site/social-card.png`. `scripts/api-docs.test.mjs` checks the meta tags and the image size
  (1200x630).

The site is dark. The colours of the tool are `--a` (`#76a518`) and `--at` (`#b4ce80`) on the landing
page, and `--wb-tool` (`#b4ce80`) in the guide. `logo.svg` and `favicon.svg` are the Workbench logo.

The **API reference** at `/millwork/api/` is the generated part. TypeDoc makes it from the
TSDoc of the packages (`pnpm docs:api`, after `pnpm build`) into `docs/api/`.
`docs/api.css` and `scripts/typedoc-site.mjs` give it the look of the site, and the shared header,
footer and search on each page.
`scripts/llms-full.mjs` writes `docs/api/llms-full.txt`. Pages deploys the reference from the
sources of the latest release tag. Before the first tag, it uses the current commit.

Each TypeDoc warning fails `pnpm test`. These are the usual causes:

- An exported declaration has no doc comment.
- A `{@link}` is broken.
- An exported signature names a type that the package does not export.

If that type must stay private, add it to `intentionallyNotExported` in the `typedoc.json` of
the package. A package with more than one entry point lists them in its own `typedoc.json`
(`warp-drive`, `date-fns`).

To see the site on your computer:

```bash
node scripts/scribe-palette/index.mjs  # the search index; else the search finds nothing
python3 -m http.server 8766 --directory docs/site
# With the API reference, the same as Pages deploys it:
pnpm build && pnpm docs:api && rm -rf _site && cp -R docs/site _site && cp -R docs/api _site/api
mkdir -p _site/docs && cp -R docs/adr docs/prd docs/index.html _site/docs/
python3 -m http.server 8766 --directory _site
```

## Releases

The [release kit](https://github.com/ember-workbench/release-kit) manages releases through `.github/workflows/release.yml`.
Each push to `main` starts Changesets and CI in parallel.
Changesets opens a draft version PR when changesets are pending. Updates preserve its draft or ready state.

1. Add a changeset with `pnpm changeset` for each change to a published package.
2. Review the proposed versions and changelogs in the version PR.
3. Select **Ready for review** to run product tests. All draft PRs skip these tests.
4. Merge the version PR after the checks pass.

After CI passes on the merge commit, the release App verifies the version changes and creates the tag.
The tag starts automatic publication. You can ignore the generic Changesets suggestion to publish manually.
The npm job uses trusted publishing with provenance and skips published versions.
The optional `NPM_TOKEN` supports packages without trusted publishing.

For the local tools, install dependencies in an adjacent `release-kit` checkout with `npm ci`.

**A new package** cannot publish through OIDC until its name is on npm: npm sets a trusted
publisher only for a name that exists. Before the version PR that adds the package merges, claim
the name from your laptop with `node ../release-kit/tools/claim.mjs <name> --yes`. It publishes a
deprecated 0.0.0 stub with 2FA, and sets `ember-workbench/millwork` / `release.yml` as the trusted
publisher. The tag release then publishes the first real version through OIDC.
