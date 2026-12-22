#!/bin/sh
# The office page's visual check (tests/visual): builds the page, loads each state in
# WebKit with the clock fixed, and fails on broken layout rules or on wall canvases (the
# clock, the TV, the board) that differ from tests/visual/golden. Screenshots go to
# out/office-check. --update writes the canvases' goldens from this run instead.
# macOS only (WebKit). Needs Node and Xcode's command line tools.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT="$ROOT/out/office-check"
[ -d "$ROOT/web/office/node_modules" ] || npm ci --prefix "$ROOT/web/office"
node "$ROOT/web/office/build.mjs"
mkdir -p "$OUT"
swiftc -O "$ROOT/tests/visual/check.swift" -o "$OUT/check"
"$OUT/check" "$ROOT/web/office/dist/kiro-office.html" "$OUT" "$@"
