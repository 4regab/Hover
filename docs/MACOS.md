# Hover on macOS

Hover 3.4 runs on a Mac as a Swift app (`macos/Sources`: the notch, the menu bar, Settings,
voice, and the office in a WKWebView) on a Go backend (`cmd/hover-backend`, built from the same
packages as the Windows and Linux app: `internal/agents`, `internal/core`, `internal/quota`),
which the app starts over JSON lines on stdin and stdout. The office is the web page in `web/office`
(three.js). It is based on Arz's (@Entourage397) macOS v1.0, which had the
same Swift shell around a C# engine; the C# is gone, and the Go app (`cmd/hover`) is Windows
and Linux only.

**Status: the app builds and its packaged backend runs on a Mac runner. The native app UI has
not had a full hands-on validation pass on a Mac.**
CI builds the Go backend and signs (ad hoc) `Hover.app` from the Swift sources on Apple
Silicon and uploads the app as a workflow artifact; a release puts it on the release page as a
disk image for Apple silicon and one for Intel. Nothing runs the app in CI. The Go Keychain and data-folder code
was checked on a Mac runner, reading and writing the same items the Rust app did, before the
Rust app was removed; nothing runs it now.
Everything that needs AppKit, the window server, the Keychain or a
permission prompt has not been run by hand. The last section lists it.

## Build from source

You need macOS 14 or later, Xcode's command line tools (`xcode-select --install`; full Xcode
is not needed) and Go (the version `go.mod` names; an older Go fetches it). From the repo root:

```sh
scripts/build-macos.sh                 # dist/macos-osx-arm64/Hover.app (HOVER_ARCH=x64 for Intel)
open dist/macos-osx-arm64/Hover.app
```

The script also needs Node (it bundles the office page from `web/office` with esbuild), builds
`hover-backend` with `go build` (no C compiler), compiles the Swift in `macos/Sources` with `swiftc`, and signs the
bundle ad hoc (`HOVER_SIGN_IDENTITY` names a Developer ID instead). A local build is signed
with the bundle id as its requirement, so a rebuild keeps the permissions you granted.
The bundle has an `Info.plist` and an identifier (`dev.hover.desktop`) because macOS asks for
the Microphone, and lists Screen Recording and notifications, only for such an app. It sets
`LSUIElement`, so there is no Dock icon: it is the notch and its menu-bar item (the app does
have a small main menu with Settings, Quit and the Edit commands, which the office's text
boxes need). The bundle's `Info.plist` is written by the build script, with the version from
`VERSION`. Local builds are not notarized; `scripts/package-macos.sh` signs with a
Developer ID (`HOVER_SIGN_IDENTITY`) and notarizes. The release's disk images are signed ad
hoc, so macOS asks once: right-click → Open, or System Settings → Privacy & Security → Open
Anyway.

Checks: the app's own `--smoke-test` is the way to start the packaged backend in a disposable
folder by hand. `scripts/test-macos.sh` runs it on the built app (a temporary data folder and
a file key, no Keychain) and prints where the office snapshot went.

With Homebrew, `brew install go node@22` is enough. `node@22` is keg-only, so put it on the
`PATH` for the build: `PATH="$(brew --prefix node@22)/bin:$PATH" scripts/build-macos.sh`.
A local build stamps the number in `VERSION`, which can be older than the newest release:
CI writes the release number into `VERSION` only on the runner.
A normal launch always uses `~/Library/Application Support/Hover` and the login Keychain.
The Swift app ignores `HOVER_DATA_DIR` except in a smoke test or with `--isolated`. That
flag gives a normal run on a throwaway profile: `HOVER_DATA_DIR` inside `HOVER_SANDBOX_ROOT`,
a key file there, no Keychain, no login item, and no first-run Settings window.
`scripts/measure-macos.sh` starts the built app that way and prints each process's memory,
with the notch at rest or, with `--open`, with the office open
([profiling](development/profiling.md#macos)).

Agents (Kiro, Codex, Cursor, OpenCode, Claude Code) are found through the login shell's
`PATH`, read once at start (`$SHELL -ilc`, `ShellEnvironment.swift`), because an app opened
from Finder has only `/usr/bin:/bin:/usr/sbin:/sbin`. `brew`, `~/.local/bin`, `~/.cargo/bin`
and npm's folders work. Settings → Get Started has a **Set Up** button for each agent that
installs what is missing and opens the tool's sign-in in a Terminal window.

## What it looks like

- **The notch.** At rest Hover is the camera housing. While agents work the island grows
  wings either side of it (logos, what the front one is doing, for how long); a question
  drops a card under it. Resting the pointer on it opens the office out of the notch after
  1 s, with no click: the notch swells at once and a line fills along its bottom until it
  opens, and moving away first cancels it. A click or Option-N opens it at once.
  The island never covers the menu bar's icons: it measures the free room beside the notch
  (status items by their windows' bounds; the frontmost app's menus only when Hover has
  Accessibility) and drops, in turn, the other logos, part of the line, the line, and at
  last moves under the camera. A new question shows its whole card for 6 s, then shrinks to
  the logo and "Needs you"; resting the pointer on the notch shows the card again.
  The notch's office page is let go 45 s after it folds (its web process and WebGL scene,
  about 220 MB); the pointer reaching the notch loads it again, in about 0.3 s, before the
  dwell ends. A Mac
  without a notch gets a notch-sized pill at the top centre.
  A click on the resting notch never activates Hover or takes focus from your app.
- **Usage is in the menu bar**, not the island: one status item shows, for each reader you
  switch on (Codex, Kiro, Cursor), the tool's logo in a ring of its used share, and the
  percentage (green, amber from 70 %, red from 90 %). It opens one menu: readings, "Show in
  menu bar" switches, agents at work, Open Office, Office in a Window, Start a Voice Task,
  Open on Hover, Launch at Login, Settings, Refresh, Quit.
- **The dashboard** ("Office in a Window", or the office's full-screen button) is an
  ordinary titled window with a transparent title bar, holding the same web office.
- **Settings** is a window with a sidebar: Get Started, General, Usage, Computer Use, Voice
  and a page per agent. Its pages can be opened from a shell:
  `open -a Hover --args --settings <page>` with `start`, `general`, `usage`, `computer-use`,
  `voice`, or an agent (`codex`, `kiro`, `cursor`, `opencode`, `claude`).

## Permissions

| Permission | Who asks | For | When |
|---|---|---|---|
| Microphone | Hover | voice dictation | the first time you hold the voice shortcut |
| Speech Recognition | Hover | voice dictation (Apple's recognizer) | the first time you hold the voice shortcut |
| Screen Recording | Hover | the desk card's Screen tab showing the agent's apps live | the tab's **Allow…**; macOS wants Hover restarted after the grant. Without it the tab shows the wallpaper. |
| Accessibility | CuaDriver | computer use: reading and operating other apps | Settings → Integrations → **Grant access…** |
| Screen Recording | CuaDriver | computer use: seeing other apps' windows | same |
| Keychain | Hover | its history key (service `dev.hover.history`), and reading Claude Code's own entry (`Claude Code-credentials`) for the quota if that reader is on | the first use; allow it |

Computer use's two grants go to **CuaDriver**, not Hover, because CuaDriver is the program
that acts. Hover's hot keys are Carbon hot keys and the pointer is read with
`NSEvent.mouseLocation`, so neither needs Accessibility or Input Monitoring. Notifications
(the end of a task) go through the system's notification centre
(`UNUserNotificationCenter`), when "Notify me when an agent finishes" is on in Settings.

## What is Mac-only

- The notch window and the menu bar items above, and Option-N / Control-Option-Space as
  global hot keys. They are fixed; Settings shows them as text.
- **The agent browser.** Every agent gets a browser tool (open, snapshot, click, type, press,
  scroll, screenshot, evaluate, wait, console, back, reload). It runs in a WKWebView per
  session, shown in the desk card's Browser tab, and talks to the agent over a Unix socket
  only you can use. Off elsewhere: "Agent browser needs macOS."
- **Hover's context and tools** (`internal/agents/harness.go`). Each conversation's first
  prompt, and the next one after anything in it changes, carries a `<hover_context>` block:
  the agent is Codex (or Kiro, Claude Code...) in Hover, the bot's name, the folder and
  access, the sandbox, what the chat and desk card show, the tools Hover gave it and the
  other agents in the folder. Replays and imported transcripts drop the block. Every
  session's agent except OpenCode's (one MCP set for all its sessions) also gets the `hover`
  MCP server: `hover_show` (a desk tab, for a file inside the folder, the diff, a web
  address in the Browser tab, the terminal, the pull request, the issues or the screen; it
  waits while the office is closed), `hover_ask` (a question with 2 to 6 options in the
  notch, answered there or in the chat; withdrawn after an hour or when the agent stops),
  `hover_office` (the agents at work) and `hover_checks` (the CI checks of the branch's pull
  request, with the end of the failing logs). A call from a session whose turn is over is refused.
- **One-click agent setup**, with the makers' own installers. Off elsewhere.
- **Computer use** is built for the Mac (Cua Driver's daemon and its permissions). Off
  elsewhere: "Computer use needs macOS."
- **Agent desktops (Cua Spaces).** Settings, Computer Use, "Give agents a desktop of their
  own". Each project folder gets one Space, a macOS VM made with Cua's `cua` CLI and Lume,
  which the agents working there share for computer use instead of your screen; the desk
  card's Screen panel shows it live, and a click in it is you stepping in. It is made when
  the project's first agent starts, turned off when none of its agents is in the office,
  after 15 idle minutes and when Hover quits, and deleted with the project's last session.
  Drag an app or files onto the notch and the office opens on the desktops to send them to.
  The full-screen button in the office opens Hover in a window. Needs macOS 26 or later on
  Apple silicon (two macOS desktops at a time, 8 GB of memory each); elsewhere the switch is
  off: "Agent desktops need macOS 26 or later on Apple silicon." The desktop may also be a
  Linux image, which needs Docker or Colima on the Mac.
  Turning a stopped macOS desktop on takes 15 to 25 s (Lume boots the VM; Cua can't keep
  a Lume VM's memory while it is off), and its viewer link another 3 to 6 s (`cua sb view`).
  Hover asks for the link as soon as the desktop is up, so the panel usually has it, and
  until the viewer has loaded the panel shows a small animated screen, the steps, and the
  time so far against the last starts on this Mac. A viewer that isn't shown for a minute
  is let go (it is a web process decoding the stream); opened again, it reconnects.
  Bigger (or F) on a live desktop opens it in a window of its own, grown out of the panel,
  with the same live view (it doesn't connect again); the notch folds, or Hover's own window
  closes. Closing the desktop's window opens Hover in a window, on that desk's Screen panel.
- **The sandbox** also works on Linux (with bubblewrap), and **the Screen panel** on Windows
  (not on Linux: Wayland shows no other program's windows). Windows has no sandbox.

## What is off on a Mac

- **Local speech (Phonon), Cloud (Groq) and the text cleanup** have no Mac counterpart.
  Voice uses Apple's recognizer on the Mac (`Voice.swift`): SpeechAnalyzer on macOS 26 and
  later, SFSpeechRecognizer before, on device where the language allows (Settings → Voice
  says which).
- **Usage in the island**: it is in the menu bar.
- Intel: only `aarch64` (Apple Silicon) is checked in CI.

## Where things are

- Data: `~/Library/Application Support/Hover`. History is encrypted with AES-GCM. Its key is
  a generic password in the login Keychain (service `dev.hover.history`, account `history-v1`,
  this device only, after first unlock), which the Swift app reads or makes and hands to the
  backend when it starts. A Keychain error stops Hover with a message, and a missing key next
  to an existing history (`agents/index.dat`) is never replaced by a new one.
- Launch at Login is `SMAppService.mainApp`, switched from the menu bar item or Settings.
- The Swift app has no single-instance check of its own.
- The sandbox needs `srt` and `rg`: `npm install -g @anthropic-ai/sandbox-runtime@0.0.78` and
  `brew install ripgrep`. Without them tools start unsandboxed, with a line in `hover.log`;
  Settings
→
General has the switch, but the Mac Settings does not list what is missing.

## Native behavior needing hands-on validation

The checks below are described from the Swift and Go code and Apple's documentation. The
packaged backend smoke test runs on a Mac CI runner, but these native interactive flows have
not had a full hands-on validation pass. Look at these first:

- The notch window (`Notch.swift`): the non-activating `NSPanel` whose `canBecomeKey` follows
  whether the office is open (if that fails, a click on the resting notch can take focus),
  `.statusBar` level (25) on all Spaces, mouse pass-through that follows the polled pointer,
  the wings beside the housing on a real notch, the first hover over a full-screen app.
- The menu bar item: redrawing when the bar's light or dark changes.
- Hot keys, and the local monitor that catches them while a Hover window has the keyboard;
  Cmd-C / V / X in text fields through the main menu's Edit items (the app has no Dock icon).
- WKWebView: placement over the panel, `callAsyncJavaScript`, `takeSnapshot` for a page with
  no window.
- Screen capture through ScreenCaptureKit (`Screen.swift`) with Hover's own Screen Recording
  grant, and the window list it reads with `CGWindowListCopyWindowInfo`.
- The Keychain paths (prompt, locked, denied), `SMAppService` accepting the login item, the
  socket under `$TMPDIR`, and Apple's speech recognizer (both engines) with the two
  permission prompts.
- The sandbox: `srt`'s settings as Hover writes them (copied from the C#, not checked against
  srt 0.0.78), Claude Code under `srt` (it writes `~/.claude.json` through a temp file), and
  whether every agent passes the browser token in its MCP server's environment.
- Computer use's guard, Cua's install, the daemon, and the permission check.
- Agent desktops: Cua's `cua` and Lume as Hover calls them. The arguments match the help of
  `cua` 0.27.0 and Lume 0.7.2, and `cua mcp --sandbox … --permissions …` accepts Hover's
  permission list. A Lume pull that fails (for example, the network drops) stays failed in
  the running `lume serve`, and every later create reports that same error until the daemon
  restarts: `launchctl kickstart -k gui/$(id -u)/com.trycua.lume_daemon`, then Prepare
  again. The `cua` 0.27.0 and 0.27.3 releases for macOS ship without `cua-netgw`, and a
  macOS Space won't start without it ("cua-netgw is not available"). Until a release
  includes it, build it from Cua's source at the tag of the installed `cua`
  (`libs/cua/netgw/build.sh ~/.cua/bin`, needs Go). Still to check: a macOS 26 VM's size
  and memory on a real Mac, the viewer's stream, and dragging a window or files to the notch.
- The GitHub CLI flows (Homebrew install, device-code sign-in, Create pull request) and
  agent setup against the real installers.
- Launching the signed bundle: CI builds it (so the Swift compiles and links, and the build
  script's `codesign --verify` passes), but nobody has seen the hardened runtime, the
  entitlements, or `hover-guardian` starting the backend, run.

A Hover killed in the few milliseconds between an agent's start and its watchdog's can leave
the agent running (Linux has `PDEATHSIG` for that; a Mac has nothing to match).

If you run it on a Mac, what worked and what didn't is the most useful report there is.
