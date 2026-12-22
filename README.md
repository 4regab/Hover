<p align="center">
  <img src="assets/hover.png" width="96" height="96" alt="Hover">
</p>

<h1 align="center">Hover</h1>

<p align="center">
  AI coding agents at work in a notch at the top of your screen.<br>
  Hand a task to Kiro, Codex, Cursor, OpenCode or Claude Code by typing or speaking, and watch it get done.
</p>

<p align="center">
  <a href="https://github.com/4regab/Hover/actions/workflows/ci.yml"><img src="https://github.com/4regab/Hover/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="https://github.com/4regab/Hover/releases"><img src="https://img.shields.io/github/v/release/4regab/Hover?include_prereleases&label=release" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20Linux%20%7C%20macOS-informational" alt="Windows, Linux and macOS">
  <img src="https://img.shields.io/badge/built%20with-Go%20%2B%20Gio-00ADD8" alt="Go and Gio">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#hover-for-macos-5027">macOS 5.0.27</a> ·
  <a href="#getting-started">Getting started</a> ·
  <a href="#voice">Voice</a> ·
  <a href="#privacy-and-security">Privacy</a> ·
  <a href="#build-from-source">Build</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

https://github.com/user-attachments/assets/8c7b498f-4b31-4d88-8861-74a28c711347

## Overview

Hover is a desktop app for Windows, Linux and macOS. It lives in a slim black island at the top
centre of your main display (on a Mac, around the camera notch). At rest, the island shows the AI quotas you switched on, the
agents at work, or a question an agent is waiting on. Rest the pointer on it for a second, click it or press
`Alt+N` (Option-N on a Mac) to open the **Agent office**. There, each task is a bot at a desk in a small 3D
office. On a Mac the quotas sit in the menu bar instead, because the notch leaves no room.

The agents run in the background in the folder you choose, up to three at once. Hover
never opens a terminal for them. Every session is kept, encrypted, so you can pick any of
them up later.

## Hover for macOS 5.0.27

This release (branch `MacOS(Sci)`, tag `MacOSv5.0.27`) makes the Mac app a place to run several
agents on one project and follow their work to a green pull request:

- **Task board.** Click the cork board on the office wall, or press B. Every task is a card in
  Waking, Doing or Finished, with its branch, its pull request's checks and its helpers. Pick a
  card and its chat opens beside the board, and the desk's tabs open beside the chat.
- **Own branch.** A task can get its own Git branch in a folder of its own, so two agents in one
  project don't edit the same files. It turns on by itself when another agent is busy there. The
  Diff tab merges the branch back after asking.
- **Helpers.** Agents can ask other agents for help; a helper shows under its lead on the board.
- **CI checks.** **Fix** sends the agent the failing jobs and the end of their logs. **Watch
  checks** does it each time they fail, three rounds at most, and tells you when they pass.
- **Fixes.** The wall clock read 21:14 as "81 14"; it has seven-segment digits now. In Hover's
  window the close, minimise and zoom buttons no longer sit on the board's header. With the
  sandbox on, Hover's own agent tools start again.

See [CHANGELOG.md](CHANGELOG.md) for the details.

### 5.0.26

5.0.26 was about the Mac app's weight: it uses far less memory, opens faster, fits the menu bar,
and its agents know where they are. Measured on an Apple silicon MacBook Pro with Kiro and Codex
signed in:

| | Before (5.0.24) | Now |
|---|---:|---:|
| Memory with the notch at rest | about 810 MB | about 55 MB |
| Office open | about 1 GB | about 450 MB |
| Office closed again, after 45 s | held until quit | about 70 MB |
| Backend ready after launch | — | under 0.6 s |

**What changed**

- **Nothing heavy starts until you need it.** The office page (a 3D scene in a web view) loads
  when the pointer reaches the notch, not at launch, and is let go 45 s after it closes. Agents
  are no longer started at launch just to list their models: what they offered last time is kept.
- **Open by resting the pointer.** The notch swells under the pointer and a line fills along its
  bottom, in the colours of the agents at work. After a second the office opens, no click needed.
  Moving away cancels it. A click or Option-N still opens it at once.
- **It never covers your menu bar.** The island measures the free room beside the notch and
  shrinks to fit: fewer logos, a shorter line, or moving under the camera. A new question shows
  its whole card for six seconds, then folds to "Needs you" until you rest the pointer on it.
- **Agents know they are in Hover.** Each agent is told its bot's name, its folder and access,
  what you see, its tools and the other agents in its folder. Ask Codex what it runs in and it
  says "Codex in Hover". Agents also get Hover's own tools: show you a file, the diff or their dev
  server (`hover_show`), ask you a multiple-choice question in the notch (`hover_ask`), and see
  who else is at work (`hover_office`).
- **Kiro usage works again.** Hover reads your Kiro credits straight from `kiro-cli` in about a
  second. It used to send `/usage` to the model as a prompt, which read no numbers and cost credits.
- **Agent desktops start sooner and look better.** The check before each task is four times
  faster, the viewer link is ready when the desktop is, and a small animated screen shows the
  steps and the time so far while the VM boots. **Bigger** opens the desktop in its own window;
  closing it brings Hover back as a window.
- **Smaller updates.** The backend sends the office only what changed, not the whole history and
  every turn, on each streamed word.

Install it from source (below): `scripts/build-macos.sh`, then move
`dist/macos-osx-arm64/Hover.app` to Applications. Your settings and history carry over.

## Features

| | |
|---|---|
| **Agent office** | Pick a folder, type a task, and the agent works there in the background. Each session gets a bot at a desk. |
| **Task board** | macOS. Click the cork board on the office wall, or press B: every task as a card, by Waking, Doing and Finished, with its branch, its pull request's checks and its helpers. Pick a card and its chat opens beside the board; the desk's tabs (Diff, Terminal, Pull request…) open beside the chat. Esc steps back to the office, and the notch always opens on the room. |
| **Own branch** | macOS. The branch button in the new-task box gives a task its own Git branch, in a folder of its own, so two agents in one project don't edit the same files. It turns on by itself when another agent is busy in the project. The Diff tab merges the branch back into your checkout, after asking; deleting the task can remove its folder and keeps the branch. |
| **CI checks** | macOS. When a pull request's checks fail, **Fix** (on the board's card and in the Pull request tab) sends the agent the failing jobs and the end of their logs. **Watch checks** does it by itself each time they finish failing, three rounds at most, and tells you when they pass. Hover never merges. |
| **Readable answers** | Headings, tables, checklists, images and flowcharts. Code is colour-coded, and diffs have line numbers. Command output shows the real exit code. |
| **Honest activity** | The chat shows only the thinking, subagents and changes the agent actually reports. Nothing is made up. |
| **Ask before acting** | Set a tool or a task to ask first. Approve, trust or deny each request in the notch, over the bot, or in the chat. |
| **Checkpoints** | Each turn keeps the project folder as it was. **Restore** puts the files and the chat back to an earlier answer; **Try again** goes back to before a message and sends it again. Needs Git installed. |
| **Desk card** | Click a desk to see what its agent is doing, reply to it, or open its terminal, files, diff, agents, linked pull requests and the branch's pull request. The pull request tab can set up the GitHub CLI and open a pull request for you. The Issues tab lists the repository's open issues and pull requests, and starts a new task from an issue in one click. |
| **Kiro Web** | Kiro only, on Windows and Linux. Switch on the cloud button in the new-task box or in voice's preview, and the task runs in Kiro's cloud on a GitHub repo you connected to Kiro, or in an empty workspace. Reply from Hover as usual; the chat's cloud chip opens the session in Kiro Web. Its Pull request and Diff tabs show the pull request it opened. |
| **Helpers** | A subagent at work shows as a small bot beside its parent's desk. |
| **Sandbox** | On a Mac or Linux, agents run inside Anthropic's sandbox-runtime: they write only to their folders, can't read your keys or other apps' data, and reach only the hosts they need. Needs `srt`; Settings → Integrations says what is missing. |
| **Computer use** | macOS only, and off until you switch it on. Agents drive other apps in the background through Cua Driver, without moving your pointer or taking focus. Settings installs it and asks for its permissions. |
| **Agent desktops** | macOS 26 or later on Apple silicon, off until you switch it on. Each project gets its own Cua Space, a macOS VM its agents work in instead of your screen. Drag an app or files onto the notch to send them there. |
| **Agent browser** | macOS. Agents get a browser they can open pages in, read, click and type in; you see it in the desk card's Browser tab. |
| **Hover context and tools** | Each agent is told it runs in Hover: its bot's name, its folder and access, what you see, the tools Hover gave it and the other agents in its folder. On macOS and Linux it also gets Hover's own tools: open a desk tab for you (a file, the diff, its dev server), ask you a multiple-choice question in the notch, and see who else is at work. |
| **Agent setup** | macOS. One click installs an agent with its maker's own installer and opens its sign-in. |
| **Discord status** | Off until you switch it on in Settings → Integrations. Your Discord status reads "Playing Hover", with how many agents are working and which ones. Task names are never shared. The Discord app has to be open on the same computer. |
| **Reply, queue, pause** | Replies sent during a run wait their turn. Pause stops the current answer, and the next queued reply starts once the agent confirms. |
| **Voice** | Hold `Ctrl+Alt+Space`, say a task, let go. Speech is turned into text on your computer (Phonon) or by Groq. |
| **Projects** | Register the folders voice may work in, the other names you call them by, and each folder's own tool access. |
| **AI quotas** | Claude Code, Kiro, Codex and Cursor usage on the notch (in the menu bar on a Mac), each as its own logo in a ring. |
| **Themes** | Hover's light or dark, the system's, or any VS Code theme installed on your PC. |

| | |
|:---:|:---:|
| <img src="assets/readme/new-task.jpg" alt="Starting a task: prompt, folder, access and model in one box"> | <img src="assets/readme/approval.jpg" alt="An agent asks to change a file, with Deny, Trust and Allow buttons"> |
| Start a task | Approve a change |
| <img src="assets/readme/answer.jpg" alt="A finished answer with a table, code and a flowchart"> | <img src="assets/readme/history.jpg" alt="Session history listing past tasks"> |
| Read the answer | Pick up a past session |

<sub>Screenshots use sample tasks and answers.</sub>

## Install

Download the latest build from [Releases](https://github.com/4regab/Hover/releases).

| Platform | Package |
|---|---|
| Windows 10/11 (x64) | `Hover-Setup-<version>.exe`. It installs over a 2.x or a 5.x install in place and keeps your data. Windows 10 version 2004 or newer. |
| Ubuntu 22.04+ and Debian-based (x64) | `hover_<version>_amd64.deb` |
| Other Linux (x64) | `hover-<version>-linux-x86_64.tar.gz`, or [build from source](#build-from-source) |
| macOS 14+ (Apple Silicon or Intel) | `Hover-<version>-macos-arm64.dmg` (Apple silicon) or `Hover-<version>-macos-x64.dmg` (Intel). Open it and drag Hover to Applications. It isn't notarized yet, so open it the first time with right-click → Open. See [docs/MACOS.md](docs/MACOS.md). For 5.0.27, [build it from source](#build-from-source). |

Hover then lives in the tray (the menu bar on a Mac). Only one copy runs at a time: starting it again opens the
dashboard of the copy that is already running.

### Agents

Hover drives the agents you already have. Install and sign in to at least one:

| Agent | Program Hover runs |
|---|---|
| Kiro | `kiro-cli` |
| Codex | `codex-acp` |
| Cursor | `cursor-agent` |
| OpenCode | `opencode` |
| Claude Code | `claude` (signed in, or an API key, Bedrock or Vertex) |

The office shows which agents it found, and how to install or sign in to the rest. On a
Mac, each agent's page in Settings has a **Set up** row that installs what is missing and
opens the tool's own sign-in; Hover never sees the credentials.

## Getting started

1. Open the office: rest the pointer on the notch, click it, or press `Alt+N` (Option-N on a Mac).
2. Press the circle at the bottom left, pick an agent, and choose a folder.
3. Choose its tool access: **Full**, **Ask first**, **Ask always** or **Read only**.
4. Type the task and press Enter.

Each agent has its own page in Settings (the office menu → Settings) for its model,
effort and tool access. The effort choice shows once the agent has reported its effort
levels, after its first run.

> [!WARNING]
> With **Full** access an agent can change files and run commands in its folder without
> asking. Use a folder under version control.

## Voice

Hold a shortcut, say a task, let go. Hover shows what it heard, the folder, the agent and
its access, then starts a **new chat** after a five-second countdown (Settings → Voice → Start on
its own: Off, 3, 5 or 10 s). With a chat open and its reply box open, hold the shortcut with
the pointer over the chat to dictate into the reply instead. Voice is off until
you switch it on in Settings → Voice.

1. **Add projects** (Settings → Projects). Pick a folder, and add the other names you might
   say for it. Each project has its own tool access; a new one starts at Ask first, never
   Full. When a task names no project, or the name isn't clear, it goes to the default
   workspace: `Hover` in your home folder, made the first time it is needed. You can change
   that folder and its access.
2. **The agent.** Voice uses the default agent (the one last picked in the new-task circle)
   with that agent's own model and settings.
3. **Choose speech recognition** (Settings → Voice):
   - **Local (Phonon)** runs on your computer and understands **English only**. Press
     Download on the Phonon card. Nothing is downloaded before you do.
   - **Cloud (Groq)** sends the recording to Groq with your own key from
     [console.groq.com](https://console.groq.com) and detects the language. Check key
     tests it.

   Hover never switches between the two on its own.
4. **Cleanup (optional).** Gemini, OpenAI or any OpenAI-compatible service, with your key
   and model, fixes punctuation and filler words. If it fails, the original text is used.
5. **Talk.** Hold `Ctrl+Alt+Space` (on a Mac, Control-Option-Space, which is fixed; elsewhere you can change it), speak, and let go. Edit the task to
   stop the countdown, then press Start. Esc cancels. Settings → Voice → Try it shows what
   would start, without starting anything.
6. **On the card.** The folder, the agent, its model and the Kiro Web button each open a menu
   or switch for this task only (the countdown stops, and Start is needed). The folder menu
   lists the default workspace and your voice projects. Say "use Kiro Web" or "use cloud
   agent" (English) and the task goes to Kiro in Kiro Web, with those words left out of the
   task. With Kiro Web on, a repository pick appears.

On a Mac, voice is Apple's speech recognizer on the Mac instead (no Phonon, Groq or cleanup).
macOS asks for the Microphone and Speech Recognition the first time Hover listens.

### Local speech requirements

| Platform | Download | On disk | Free space during setup |
|---|---|---|---|
| Windows x64 | 420 MB | 1.5 GB | 1.9 GB |
| Linux x64 | 523 MB | 1.8 GB | 2.3 GB |
| Linux arm64 | 410 MB | about 1.8 GB (not tested yet) | about 2.2 GB |

The model itself is 164 MB. The rest is the private Python and PyTorch runtime that
Phonon's engine needs; Hover keeps it in its own folder and never touches a system Python.
Windows also needs the Microsoft Visual C++ Redistributable (x64); the card says so before
anything is downloaded. Remove deletes the whole install.

## Computer use

Switch it on in Settings → Integrations. Hover then gives every agent
[Cua Driver](https://github.com/trycua/cua), which lets it see and operate other apps.
Settings installs it and asks for its two permissions (Accessibility and Screen Recording),
which go to CuaDriver, not to Hover.

- It works in the background: input goes to the app the agent names, without moving your
  pointer or taking focus. Hover's guard turns foreground input into background input and
  refuses what would get in your way: input to the whole desktop, raising a window, moving
  windows, the clipboard and quitting apps.
- Under **Ask first**, **Ask always** and **Read only**, its calls are treated like any other
  tool call: asked about, or refused.
- The desk card's **Screen** tab shows the agent's apps live (on a Mac this needs Hover's own
  Screen Recording permission; the tab has an **Allow…** button).
- It is for macOS only. On Windows and Linux the switch is off, and says "Computer use needs
  macOS."

## Privacy and security

Everything lives in `%APPDATA%\Hover` on Windows, `~/.local/share/Hover` on Linux and
`~/Library/Application Support/Hover` on a Mac.
There is no account, server or analytics.

- **Sessions** are encrypted with AES-GCM under a key protected by Windows DPAPI, on a Mac
  by the login Keychain, or on
  Linux by the Secret Service (else a file only you can read).
- **API keys** (Groq, cleanup) are sealed in `secrets.dat` with that same key, never in
  plain text. If the key isn't available, a key you enter is kept only until Hover quits.
- **Network.** Hover itself goes online only for what you switch on:
  - the Cursor and Claude Code quotas, once every five minutes each;
  - the Phonon download;
  - Groq, in Cloud mode;
  - the cleanup service.

  The Kiro quota asks `kiro-cli acp` for your account's usage on your PC (no prompt is
  sent), and the Codex quota reads Codex's own logs.
- **Discord status.** Only when you switch it on. Hover hands the Discord app on your computer
  a line like "2 agents working" and the agents' names, over the local connection Discord opens
  for this. Discord then shows it on your profile, as its Activity Privacy setting allows. Hover
  sends no task names, folders or answers, and makes no sign-in or web request for it.
- **Voice data.** Cloud sends the audio to Groq; Local keeps recognition on your computer.
  Cleanup gets the text, never the audio. The recording is deleted after it is turned into
  text.
- **Checkpoints** are copies of the files in your project folder (what its `.gitignore` leaves out is not copied), kept in a Git store in the data folder (`checkpoints`), unencrypted like the files themselves. Deleting a session deletes its copies.
- **Kiro Web.** A task you send there goes to Kiro's cloud: its prompt and replies. The cloud
  clones the repo from GitHub, never from your computer, and gets none of your local MCP
  servers. It keeps running after Hover quits, until you stop it or delete it in Kiro Web.
- **Agents** run as hidden child processes in the folder you choose, and stop with Hover.
  OpenCode's server listens on 127.0.0.1 only, with a password made for each start. Claude
  Code runs as one process per conversation, in its folder, with your own Claude Code settings. Each
  agent stops after 5 or 15 idle minutes (Settings) and starts again when you reply.
- **Sandbox.** On a Mac and on Linux the agents are started under `srt` (on by default; off
  with Settings → Integrations → Sandbox). They can write only to their folders, their own
  state and temp, can't read keychains, mail or other apps' data, and reach the network
  only through srt's proxy, to the hosts their tool needs. If `srt` isn't installed the
  agents start unsandboxed and Settings says so.
- **Agent browser.** Hover talks to each agent's browser tool over a Unix socket only you
  can use, with a token made for each start.
- **Other tools you switch on.** Computer use hands agents the right to see and operate
  your apps; GitHub CLI setup and Create pull request run `gh` and `git` on your PC and
  push to the remote you pick.

## Platform support

| | Windows 10/11 x64 | Linux x64 (Wayland) | macOS 14+ |
|---|---|---|---|
| Notch, office, Settings | ✓ | ✓ on a compositor with layer-shell (KDE Plasma, Sway, Hyprland); not on GNOME's own, which has none | ✓ around the camera notch |
| Quotas | on the notch | on the notch | in the menu bar |
| Global shortcuts (`Alt+N`, voice) | ✓ | through the desktop's GlobalShortcuts portal (KDE, GNOME 48+, Hyprland); on Sway, bind `hover --toggle` | ✓ (Option-N, Control-Option-Space) |
| Local speech (Phonon) | ✓ | ✓ (arm64 not tested yet) | off, Apple's on-device recognizer instead |
| Sandbox | off | ✓ | ✓ |
| Discord status | ✓ | ✓ | ✓ (not built on a Mac yet) |
| Agent browser and Browser tab | off | off | ✓ |
| One-click agent setup | off | off | ✓ |
| Computer use | off | off | ✓ |
| Agent desktops (Cua Spaces) | off | off | ✓ on macOS 26+, Apple silicon |
| Screen panel | ✓ | off (Wayland shows no other program's windows) | ✓ |
| Desk card, helpers, Pull request tab | ✓ | ✓ | ✓ |
| Task board, own branch, CI checks | off | off | ✓ |
| Release package | installer | .deb, tarball | disk image (signed ad hoc) |

On Windows Hover is a C# (WinUI 3) app that starts the Go backend, `hover-backend.exe`, the same
backend the Mac app uses; settings, history, keys and the agents work the same as before, and the
installer swaps the 5.x Go app for it without touching your data folder. Not on Windows, by design
(as in the Go app): the sandbox (Linux and macOS), and computer use, Cua agent desktops, the agent
browser with its Browser tab, and one-click agent setup (macOS). Their switches say so. Hover's own helpers (the
menu item that lets an agent ask other agents for help) are not offered on Windows either, as in the Go app; the small
bots for an agent's own subagents show on every system.

Where a feature is off, its switch says why. CI builds the Mac app. 5.0.26 was tested end to end
on one Apple silicon Mac (launch, the notch, the office, real Kiro and Codex tasks, usage, agent
desktops); an Intel Mac and the first-run permission prompts haven't been. 5.0.27's task board,
own branch, helpers and CI checks were tested on the same Mac with real Kiro tasks. See [docs/MACOS.md](docs/MACOS.md).

## Build from source

Requires Go: the version `go.mod` names (an older Go fetches it for you). Windows also needs the
.NET 10 SDK (`winget install Microsoft.DotNet.SDK.10`), because the Windows app is C#; it needs no C
compiler and no Visual Studio. Linux needs a C compiler and the EGL headers, because Gio draws through EGL. The optional
[mise](https://mise.jdx.dev/) setup in `mise.toml` selects Go and Node and provides task aliases;
it does not install platform build prerequisites.

On Ubuntu or Debian:

```sh
sudo apt install build-essential libegl1-mesa-dev libgles2-mesa-dev
```

On Linux the office is drawn with wgpu-native, which is a separate library beside the program:
`make wgpu` fetches `libwgpu_native.so`. The Windows app draws the office with Direct3D 11 and needs
no extra library.

```powershell
# Windows
$env:HOVER_DATA_DIR = "$env:TEMP\hover-dev"   # an empty data folder of your own, so a build never touches your settings
.\build.ps1 run              # build and run
.\build.ps1 publish          # hoverai.exe, hover-backend.exe and what they run on, in .\publish
.\build.ps1 installer        # Hover-Setup-<version>.exe in .\dist (needs Inno Setup 6 or 7)
.\build.ps1 legacy           # the Go Windows app that came before, in .\publish-legacy (needs only Go)
```

```sh
# Linux
make                         # ./hover-linux
make wgpu                    # lib/libwgpu_native.so; run with WGPU_NATIVE_PATH=lib/libwgpu_native.so
sudo make install            # /usr/local (PREFIX=, DESTDIR= as usual); make uninstall
make package                 # .deb and tarball in dist/
```

The version is the number in the `VERSION` file.

```sh
# macOS (needs Xcode's command line tools: xcode-select --install; Node for the office page)
scripts/build-macos.sh             # dist/macos-osx-arm64/Hover.app, signed ad hoc
scripts/test-macos.sh              # smoke test: the built app on a throwaway profile
scripts/measure-macos.sh           # memory of each process (--open: with the office open)
```

To install your build, quit Hover and replace `/Applications/Hover.app` with
`dist/macos-osx-arm64/Hover.app`. The test and measure scripts never touch your own settings,
history or Keychain.

The Mac app is Swift (`macos/`) around the web office (`web/office/`), on the Go backend
`cmd/hover-backend`; `scripts/build-macos.sh` builds all three into `Hover.app` (`HOVER_ARCH=x64`
for Intel). CI builds and signs it ad hoc and puts it on each release as a disk image for
Apple silicon and one for Intel; it does not run the app, and the app isn't notarized yet.
[docs/MACOS.md](docs/MACOS.md) has the permissions it asks for.

Developer documentation is in [`docs/development`](docs/development): architecture,
testing, profiling and Windows notes. [`AGENTS.md`](AGENTS.md) summarises how the app
works for people and AI agents changing it.

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first. Every
pull request builds the app on Windows, Linux and macOS, runs the Go tests on those systems and
the C# tests on Windows, and drives the Windows app and its installer.

The macOS support builds on Arz's ([@Entourage397](https://github.com/Entourage397)) macOS
v1.0 for Hover 2.x, which was Swift and C#.

## License

[MIT](LICENSE)
