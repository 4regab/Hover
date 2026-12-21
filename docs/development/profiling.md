# Profiling and memory

Measure the published build with its normal renderer and default settings.

## Counters

Report **private** memory (Windows: private commit, `PrivateMemorySize64`; Linux: USS or PSS) and
name the counter. A working set alone isn't the total, and counters that overlap shouldn't be
added (the working set already contains the private working set). Children such as the agent
tools, quota reads and Phonon's Python are separate processes: add them up on their own.

```powershell
Get-Process hoverai | Select-Object Name, PrivateMemorySize64, WorkingSet64
```

Read the same two numbers with the notch at rest, and again after the app window has been opened.

Compare builds on the same machine and settings, as the median of at least three runs.

## What is known

On CI's Windows runner, which has no GPU (the office is drawn by WARP, a software adapter):

- At rest: about 70 MB private, about 45 MB working set. The Rust app this one replaced held
  about 35 MB private on the same runner (69.8 against 34.7 MB, measured before it was removed).
  The extra is memory the Go runtime and Direct3D hold; the working sets were alike. Accepted.
- With the app window open: about 600 MB private, about 290 MB working set. Label numbers from a
  machine like this "WARP"; a real GPU differs.

## macOS

`scripts/measure-macos.sh` runs the built app on a throwaway profile (`--isolated`) and prints
each process's footprint (`phys_footprint`, Activity Monitor's Memory column), the median of
three runs. That includes the agents Hover started and WebKit's helpers. `--open` measures
with the office open. `--seed DIR` copies files into each run's data folder first; a
`settings.json` from an earlier run gives a returning user, whose tools' models are already
known. Keep the screen unlocked for `--open`: a locked screen hides the office, and it draws
nothing.

Measured on an M5 Pro with Kiro and Codex installed and signed in, 12 s after launch:

| Notch at rest | Total | What |
|---|---:|---|
| 5.0.24, returning user | 810 MB | Hover 47, the office's WebKit processes 158, Kiro and Codex started to list their models (and their sandbox) about 590 |
| Office loaded when first opened, returning user | 59 MB | Hover 43, backend 10, one WebKit GPU process 4 |
| Office loaded when first opened, first run | about 670 MB | The tools are still started once, to list their models |

With the office open (returning user), WebKit holds about 390 MB (WebContent about 240,
GPU about 150). Opened once and folded (`--fold 4`), the total is about 290 MB until the
page is let go 45 s after folding, then about 68 MB.

## Voice

Measure Cloud and Local separately. Local's helper (Phonon's Python) is a child of Hover, so
include it in the total. Its large plane cache is memory-mapped, so it shows in the working set
and not in private memory. Cloud runs can use a fake Groq on this computer through
`HOVER_GROQ_BASE` (only `http://127.0.0.1:PORT` is taken).

## Where memory goes

Nothing here is wired for Go yet. Use Go's own tools: build with a `net/http/pprof`-style
listener or `runtime/pprof` in a scratch change, and `GODEBUG=gctrace=1` for the collector.
