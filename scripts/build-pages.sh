#!/usr/bin/env bash
set -eo pipefail

# The API reference uses release sources in a disposable checkout.
if [[ "${GITHUB_ACTIONS:-}" != true ]]; then
  echo "Run this build in GitHub Actions. It replaces tracked files with release sources." >&2
  exit 1
fi

if tag=$(git describe --tags --abbrev=0 --match 'v*' 2>/dev/null); then
  # A checkout of the tag does not remove a file that came after it, and that file can
  # import what the tag does not have. Remove those files first.
  git diff --name-only --diff-filter=A -z "$tag" HEAD -- ':(glob)packages/*/src/**' |
    xargs -0 rm -f
  git checkout "$tag" -- ':(glob)packages/*/src/**'
else
  echo "No v* tag yet: the API reference comes from the current commit."
  tag=$(git rev-parse HEAD)
fi
# The "Defined in" links point at the lines of that revision. In packages mode,
# TypeDoc reads gitRevision only from packageOptions. CI checks the docs on main; this
# job shows what shipped, so a warning does not stop a deploy.
node -e '
  const fs = require("node:fs"), c = JSON.parse(fs.readFileSync("typedoc.json"))
  c.packageOptions.gitRevision = process.argv[1]
  c.treatWarningsAsErrors = false
  fs.writeFileSync("typedoc.json", JSON.stringify(c))
' "$tag"
pnpm build
pnpm docs:api
node scripts/scribe-palette/index.mjs
cp -R docs/site _site
cp -R docs/api _site/api
# The skillsaw knowledge base as one bundle: the viewer, each page at its old address and
# the Markdown map for agents. An old page address opens the page in the viewer.
npx -y @skillsaw/cli@0.6 publish tree --assets files --out _site/docs
