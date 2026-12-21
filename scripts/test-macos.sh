#!/bin/bash
# Runs the built Hover.app's --smoke-test in a disposable folder: the backend starts with a
# file key instead of the Keychain, the office page loads, and a snapshot is written. Nothing
# touches ~/Library/Application Support/Hover. Build first with scripts/build-macos.sh.
set -euo pipefail
ROOT="$(git rev-parse --show-toplevel)"
case "${HOVER_ARCH:-arm64}" in arm64) RID=osx-arm64;; x64) RID=osx-x64;; *) echo 'HOVER_ARCH must be arm64 or x64' >&2; exit 64;; esac
APP="${HOVER_APP_OUTPUT:-$ROOT/dist/macos-$RID/Hover.app}"
[[ -x "$APP/Contents/MacOS/Hover" ]] || { echo "No app at $APP; run scripts/build-macos.sh" >&2; exit 66; }
SANDBOX="$(mktemp -d "${TMPDIR:-/tmp}/hover-smoke.XXXXXX")"
mkdir -p "$SANDBOX/data"
# Finder's PATH, as an app opened from Finder sees it.
HOVER_SANDBOX_ROOT="$SANDBOX" HOVER_DATA_DIR="$SANDBOX/data" PATH=/usr/bin:/bin:/usr/sbin:/sbin \
  "$APP/Contents/MacOS/Hover" --smoke-test > "$SANDBOX/smoke.log" 2>&1 &
PID=$!
# The app gives up by itself after 35 seconds; this only catches a hang before that.
for _ in $(seq 60); do kill -0 "$PID" 2>/dev/null || break; sleep 1; done
if kill -0 "$PID" 2>/dev/null; then kill "$PID"; echo "Smoke test hung; see $SANDBOX/smoke.log" >&2; exit 1; fi
wait "$PID" || true
grep '^Smoke ' "$SANDBOX/smoke.log" || tail -n 20 "$SANDBOX/smoke.log"
echo "Output: $SANDBOX (office-smoke.png, smoke-result.json)"
grep -q '"success":true' "$SANDBOX/smoke-result.json" 2>/dev/null
