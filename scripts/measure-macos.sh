#!/bin/bash
# Measures the built Hover.app's memory on a throwaway profile: the app runs as it does
# normally (`--isolated`: a temporary data folder and a file key, never
# ~/Library/Application Support/Hover or the Keychain). Prints each process's footprint
# (phys_footprint, Activity Monitor's Memory column) and their sum, the median of the runs.
#
#   scripts/measure-macos.sh            the notch at rest
#   scripts/measure-macos.sh --open     the office open
#   scripts/measure-macos.sh --fold N   the office opened, then folded again N s later
#   options: --runs N (3), --wait SECONDS (12), --seed DIR (copied into each run's data
#   folder, say a settings.json from an earlier run), HOVER_APP_OUTPUT=/path/Hover.app
#
# WebKit's helpers are launchd's children, not Hover's: the ones that appear during a run
# are counted as Hover's, so keep other apps' web views idle while it runs. A second
# notch and menu bar item show while it runs; the user's own Hover keeps running.
set -euo pipefail
ROOT="$(git rev-parse --show-toplevel)"
case "${HOVER_ARCH:-arm64}" in arm64) RID=osx-arm64;; x64) RID=osx-x64;; *) echo 'HOVER_ARCH must be arm64 or x64' >&2; exit 64;; esac
APP="${HOVER_APP_OUTPUT:-$ROOT/dist/macos-$RID/Hover.app}"
[[ -x "$APP/Contents/MacOS/Hover" ]] || { echo "No app at $APP; run scripts/build-macos.sh" >&2; exit 66; }
OPEN=() RUNS=3 WAIT=12 SEED=
while (($#)); do
  case "$1" in
    --open) OPEN=(--open-office) ;;
    --fold) OPEN=(--open-office --fold-after "$2"); shift ;;
    --runs) RUNS="$2"; shift ;;
    --wait) WAIT="$2"; shift ;;
    --seed) SEED="$2"; shift ;;
    *) echo "Unknown option $1" >&2; exit 64 ;;
  esac
  shift
done
# A locked screen (or a display asleep) hides every window: the office draws nothing then.
if ((${#OPEN[@]})) && ioreg -n Root -d1 | grep -q '"CGSSessionScreenIsLocked"=Yes'; then
  echo 'The screen is locked, so the open office draws nothing: these numbers are not of an office in use.' >&2
fi
OUT="$(mktemp -d "${TMPDIR:-/tmp}/hover-measure.XXXXXX")"
webkit() { pgrep -f '/WebKit.framework/.*/com\.apple\.WebKit\.' | sort -n || true; }
tree() { local p; for p in $(pgrep -P "$1" || true); do echo "$p"; tree "$p"; done; }
bytes() { footprint -f bytes --noCategories "$1" 2>/dev/null | sed -n 's/.*Footprint: \([0-9]*\) B.*/\1/p' | head -1; }
for run in $(seq "$RUNS"); do
  SANDBOX="$OUT/run-$run"; mkdir -p "$SANDBOX/data"
  [[ -z "$SEED" ]] || cp -R "$SEED/." "$SANDBOX/data/"
  before="$(webkit)"
  HOVER_SANDBOX_ROOT="$SANDBOX" HOVER_DATA_DIR="$SANDBOX/data" \
    "$APP/Contents/MacOS/Hover" --isolated ${OPEN[@]+"${OPEN[@]}"} > "$SANDBOX/hover.log" 2>&1 &
  PID=$!
  sleep "$WAIT"
  kill -0 "$PID" 2>/dev/null || { echo "Hover exited early; see $SANDBOX/hover.log" >&2; exit 1; }
  {
    echo "$PID"; tree "$PID"
    comm -13 <(echo "$before") <(webkit)
  } | while read -r p; do
    [[ -n "$p" ]] || continue
    name="$(ps -o comm= -p "$p" 2>/dev/null | sed 's#.*/##')"
    b="$(bytes "$p")"
    [[ -n "$b" ]] && printf '%s\t%s\n' "$name" "$b"
  done | sort > "$SANDBOX/footprint.tsv"
  # The app quits on SIGTERM; the guardian then stops the backend and its children.
  kill "$PID" 2>/dev/null || true; wait "$PID" 2>/dev/null || true
  sleep 2
done
# Per process name (summed when there are several), then the total; medians of the runs.
for run in $(seq "$RUNS"); do
  awk -F'\t' -v r="$run" '{ s[$1] += $2; t += $2 } END { for (n in s) print r "\t" n "\t" s[n]; print r "\tTotal\t" t }' "$OUT/run-$run/footprint.tsv"
done | sort -t$'\t' -k2,2 -k3,3n | awk -F'\t' -v runs="$RUNS" '
  { v[$2] = v[$2] " " $3; c[$2]++ }
  END {
    printf "%-38s %12s  %s\n", "Process", "Median MiB", "Runs (MiB)"
    for (n in v) {
      k = split(substr(v[n], 2), a, " "); m = a[int((k + 1) / 2)]
      line = ""; for (i = 1; i <= k; i++) line = line sprintf(" %.1f", a[i] / 1048576)
      printf "%-38s %12.1f %s%s\n", n, m / 1048576, line, (c[n] < runs ? "  (not in every run)" : "")
    }
  }' | { read -r head; echo "$head"; sort; }
echo "Raw output: $OUT"
