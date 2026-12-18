#!/usr/bin/env bash
# Builds the Chrome Web Store zip: dist/reelrest-<version>.zip
#
# Only what the extension needs at runtime goes in (manifest.json + src/).
# The manifest's "key" is removed: it pins the extension ID for unpacked
# installs (see .claude/CLAUDE.md), but the Web Store rejects packages that
# contain one, and gives store installs its own ID anyway.
set -euo pipefail

cd "$(dirname "$0")/.."

version="$(jq -r '.version' manifest.json)"
out="dist/reelrest-${version}.zip"
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT

jq 'del(.key)' manifest.json > "$stage/manifest.json"
cp -R src "$stage/src"
rm -f "$stage/src/assets/logo.png" # README artwork, not used by the extension

mkdir -p dist
rm -f "$out"
(cd "$stage" && zip -qrX - manifest.json src) > "$out"

echo "$out"
