#!/usr/bin/env bash
# Build the site and publish it (website only, no Python server) to the gh-pages branch, which GitHub Pages serves.
# That branch holds just the built files, replaced each time. Your working files and current branch are not touched.
set -euo pipefail
cd "$(dirname "$0")"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
(cd frontend && { [ -d node_modules ] || npm ci; } && npx vite build --outDir "$out/site" --emptyOutDir)
touch "$out/site/.nojekyll"
export GIT_INDEX_FILE="$out/index"
gitdir="$(git rev-parse --absolute-git-dir)"
git --git-dir="$gitdir" --work-tree="$out/site" add -A -f .
commit="$(git commit-tree "$(git write-tree)" -m "Publish site from $(git rev-parse --short HEAD)")"
git push --force origin "$commit:refs/heads/gh-pages"
