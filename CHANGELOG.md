# Changelog

What changed in each Hover release. Versions follow [Semantic Versioning](https://semver.org).
3.x up to 5.0.2 is the native (Rust) Hover; 5.0.3 on is the Go Hover; 2.x was the .NET app.

## [Unreleased]

### Changed

- The chat shows a turn the way Claude's desktop app does: what the agent said and the tools it
  ran, in the order it happened, then its answer. A run of tools between two things it said is
  one box that says what they did ("2 files read · 1 search"); a click opens it to the steps. A
  single tool is its own row. The boxes are open while the agent works and fold once it is done.
  Before, every step sat in one list above the answer, and what the agent said before its tools
  was lost.

### Fixed

- The 3D office kept drawing under the chat view, which covers it. Each of its pictures was
  copied and blurred on the interface thread, 7 to 28 ms by window size, 10 to 30 times a second.
  It now stops while the chat view is open, so clicks and typing in the chat don't wait on it.
- A chat moved between the notch's card and the app window kept the other window's width until
  it was resized.

- Menus and lists did not scroll with the mouse wheel over their rows: the model menu, the
  start screen's folder list, the chat list and the other scrolling lists, in the notch and the
  app window. A row took the wheel and passed it to nothing.
- The ⋯ menu's "Open in" and "Switch agent" lists were cut off at the chat card's left edge, and
  the part cut off could not be clicked. They now show whole, and open to the right when the
  left has no room.
- Resting the pointer on "Open in" or "Switch agent" kept the window redrawing nonstop.
- Clicks took effect a frame late on Windows, and could wait behind up to three queued frames
  while anything moved. A click's result is now drawn on the next frame, with one frame queued.

- The chat did not stream. The answer appeared whole when the turn ended; it now grows word by
  word as the tool writes it (checked with Kiro; Claude Code goes through the same code, not run).
- A long chat lagged on every update: each streamed chunk laid out the whole conversation twice
  (0.5 s a chunk at 120 turns, now 0.2 ms), and each update also turned the whole chat into text
  and back (58 ms at 120 turns). Scrolling and window resizing are painted at most once a frame,
  and a long block of code no longer paints every line it has to show a few of. Clicking Copy
  laid out the whole chat (0.25 s); it now lays out only the sections that have that button.
- A command's output in the chat showed its first 8 lines, so the error at the end was behind
  "Show more". It shows the last 8 now, with "Show N earlier lines". Long lines in an output or a
  change wrap and are no longer cut (an output line was cut at 200 characters). A progress bar
  (`\r`) shows its last frame instead of every frame run together.
- A search, a fetch or an MCP tool showed no result in the chat. The text it reported is its
  result now.
- The step a turn was on went from the chat the moment its result arrived, which for a tool that
  says nothing until it is done meant its output was never seen. It stays until the next step.
- Tabs were drawn as empty boxes in code blocks and command output; they are tab stops now (and
  Copy still copies a tab).
- The model menu cut its first and last rows through the middle against the heading and the
  compact row. Rows at an edge with more beyond it fade out, and the menu opens centred on the
  picked model also when a name wraps.
- A live thought showed a half-cut line at the top of its box; it starts at a whole line.

## [5.0.27] - 2026-12-22 (macOS, branch `MacOS(Sci)`)

On the Go backend and Swift app of 5.0.26.

### Added

- macOS: the task board. Click the cork board on the office wall, or press B, and the camera
  moves in on it: every task as a card, by Waking, Doing and Finished, those waiting on you first,
  with the bot, its agent, how long it has worked, its folder or branch, its pull request's checks
  and its helpers under it. Pick a card and its chat docks beside the board; the chat's header has
  the desk's tabs, which open beside the chat. Esc steps back one at a time (the tab, the chat, the
  office), and folding the notch leaves the board, so the notch always opens on the room. In
  Hover's window the board stays until you leave it. The room stops drawing while the board covers
  it. It replaces the Session board panel, whose cards broke their first line in three.
- macOS: own branch. A branch button in the new-task box gives a task its own Git branch in a
  folder of its own (a worktree under the data folder), cut from the branch your checkout is on.
  It turns on by itself when another agent is busy in the same project, and is hidden for
  read-only tasks and folders that aren't Git projects with a commit. The note under the box says
  what it does, and that uncommitted changes stay in your checkout. The Diff tab says how far the
  branch is ahead and merges it into your checkout after asking (a conflict changes nothing and
  lists the files). Deleting the task can remove its folder; the branch stays, and a folder with
  anything uncommitted is kept. This brings back 3.9's task worktrees, opt-in.
- macOS: agents asking other agents for help, as on Linux. A helpers button in the new-task box,
  and a switch in the Agents tab. A helper works at a desk of its own and shows under its lead on
  the board.
- macOS: CI checks. When a pull request's checks fail, Fix (on the board's card and in the Pull
  request tab) sends the agent the failing jobs and the end of their logs, as data. Watch checks
  does it each time they finish failing, three rounds at most, and says when they pass. Agents
  also get `hover_checks`. Hover never merges.
- CI checks the office page in WebKit (`scripts/check-office.sh`): layout rules in 15 states (the notch, a browser and Hover's window), and
  the wall clock, TV and board against pictures in `tests/visual/golden`. A Go test does the same
  for the Go office's clock.

### Fixed

- The office's wall clock showed 21:14 as "81 14": Pixelify Sans's bold 2 looks like an 8 at that
  size, and its digits differ in width, so the dim 88:88 behind them didn't line up and the time
  moved when the colon blinked. The clock has seven-segment digits now, in the web office, the Go
  office and the Windows office (that one not compiled here).
- macOS: an agent's question card over its bot showed through the open chat and the desk panel.
- macOS: in Hover's window, the window's close, minimise and zoom buttons sat on the task board's
  Office button. They now sit in the middle of the page's top row, and the board's header
  starts after them. The header's buttons are as tall as the menu buttons beside them and on
  the same line, and the board's edges and gaps are even. Over the board, the new-task box is
  solid (the columns showed through it), and the round new-task button is hidden while the
  header's New task is there.
- macOS: with the sandbox on, Hover's own MCP tools (`hover`, and `hover-helpers` for helpers)
  never started unless the browser or desktops were on, because the sandbox only let agents
  reach Hover's socket then. The socket is now always allowed.

## [5.0.26] - 2026-12-21 (macOS, branch `MacOS(Sci)`)

On the Go backend and Swift app of 5.0.25.

### Changed

- The notch's office page loads when the pointer reaches the notch, not at launch, and is let go
  45 s after the office closes. With Kiro and Codex signed in, memory at rest went from about
  810 MB to about 55 MB.
- Agents are not started at launch to list their models when their last list is kept; Refresh
  lists them all again. Sign-in checks and usage run once per launch, not on each page load.
- States go to the Mac host as changes (`initialize` `deltas: true`): the history only when it
  changed, and a session's turns from the first that changed. The history index is read once.
- Resting the pointer on the notch opens the office after 1 s, with no click. The notch swells
  at once and a line in the working agents' colours fills along its bottom.
- The island fits the free menu bar beside the notch: it drops logos, then text, then moves under
  the camera. A new question shows its card for 6 s, then shrinks until the pointer rests on it.
- Each agent gets a `<hover_context>` block on its prompt (it runs in Hover, its bot, folder,
  access, tools and the other agents in its folder) and the `hover` MCP server: `hover_show`,
  `hover_ask` and `hover_office`.
- Agent desktops: the check before a task skips `cua spaces ls` when Lume knows the VM (1 s to
  0.23 s), the viewer link is fetched as soon as the desktop is up, the Screen panel shows a boot
  animation, and Bigger opens the desktop in its own window. A viewer out of sight for a minute is
  let go.
- `--isolated` runs the Mac app normally on a throwaway profile; `scripts/measure-macos.sh` uses it.

### Fixed

- Kiro's usage: `kiro-cli chat --no-interactive /usage` sent "/usage" to the model as a prompt in
  kiro-cli 3, so no numbers came back and each reading cost credits. Hover now asks `kiro-cli acp`
  for the account's usage (`_kiro/account/getUsage`), with no prompt.
- The island covered menu bar icons beside the notch.

## [5.0.4] - 2026-10-10 (nightly)

A nightly build, published as a pre-release: it is not marked Latest, so the Latest release stays
where it was. Fixes for Kiro's model list, its auto compact and finding kiro-cli on Windows. Checked
on Linux against kiro-cli 2.29.0 with an API key (`KIRO_API_KEY`): replies on seven models under 1x,
tools, a reply after Kiro restarted, and a compaction at 49 % that kept the conversation. Not run by
hand on Windows or a Mac, nor against Codex or Cursor accounts.

### Fixed

- Kiro's model list was a built-in list of 14 until a task had run, so models such as Sonnet 5.5,
  Opus 4.7, Opus 4.6 and MiniMax M2.1 were missing, and a lost start-up race could keep it that way.
  Hover now reads the models from Kiro itself when it starts and on "Check again" (a throwaway
  session in an empty folder, deleted again), for Kiro, Codex and Cursor. The credit rate in the
  model menu comes from Kiro too: GPT-5.6 Luna was shown as 1.1x, it is 0.6x.
- A model picked for a Kiro task was silently ignored when Kiro answered `session/new` before it
  knew its models: the task ran on Auto. Hover now waits (up to 5 s) for the list. Such an
  answer also no longer wipes the models already saved.
- Kiro's Compact automatically and Compact at settings are read from the live setting at each
  reply (as the Mac app does), not from settings.json, which a reply sent just after a click could
  read before the click was written. They also stay editable while Kiro is not signed in.
- Windows: kiro-cli is found in `C:\Program Files\Kiro-Cli` and `%LOCALAPPDATA%\Kiro-Cli` when
  Hover's PATH does not have it. Kiro gets 3 minutes, not 1, to answer on its first start (it
  unpacks its engine then, which a virus scanner can slow), and a compaction that never answers
  ends after 10 minutes instead of holding the reply for good.

## [5.0.3] - 2026-10-10 (nightly)

A nightly build, published as a pre-release: it is not marked Latest, so the Latest release stays
where it was. This is the first Go build of Hover. It replaces the Rust program with Go code built to
match it view for view, and installs over 5.0.2 with your settings, history and keys kept. Checked on
GitHub's Windows, Linux and Mac runners; not by hand on a real Windows PC, a real Linux desktop or a
Mac.

### Changed

- Hover is written in Go now, not Rust. The look and the data files are the same: the installer
  check installs this build over 5.0.2 and finds the data folder untouched.
- Linux: Hover runs on Wayland only, with no X11 and no XWayland. It needs a compositor with
  layer-shell (KDE Plasma, Sway, Hyprland). Stock GNOME has none, so Hover does not start there.
- Linux: the shortcuts come from the desktop's GlobalShortcuts portal (KDE, GNOME 48 and later,
  Hyprland). On Sway, bind a key to `hover --toggle`. The microphone and sound go through
  PipeWire, so the `.deb` needs `pipewire-bin` or `pipewire-utils`.
- Linux: the Screen panel is off. A Wayland desktop does not let one app see another's windows.
  Voice's "take a screenshot" still works.
- Mac: the backend behind the Swift app is Go. The Swift app itself is unchanged.

## [5.0.2] - 2026-10-08 (nightly)

A nightly build, published as a pre-release: it is not marked Latest, so the Latest release stays
5.0.0. Fixes to the start screen's menus, mostly for the notch, on Windows and Linux. Checked with
`hover --shots` at window and notch size, not on a real display or on Windows by hand.

### Fixed

- The start screen's menus (agent, where it runs, folder, access) ran off the bottom of the notch
  and could not be scrolled. Each one now stops at the bottom edge and scrolls.
- The folder menu: long folder paths took up to three lines. Each path is one line now and ends
  in "…" when it doesn't fit.
- Kiro cloud's note took two lines. It says "In an empty sandbox" now, on one line.
- The agent menu was wider than its short names need. It is narrower now.

## [5.0.1] - 2026-10-07 (nightly)

A nightly build, published as a pre-release: it is not marked Latest, so the Latest release stays
5.0.0. Fixes to the chat view's layout, for Windows and Linux. Checked with `hover --shots`, not on a
real display or on Windows by hand.

### Fixed

- The chat's header: the branch, context and cloud chips sat above the middle of the title. They
  are centred on it now, with a little more space between them.
- The sidebar's chats: the spinning ring round a working chat's logo is gone. The chat that is
  open, at work, waiting on you or under the pointer is drawn in full and the others are faded. The
  amber ring for a chat waiting on you stays.
- The start screen ("What should we work on?") with the sidebar closed had no way back to the
  office or the chats. The office/chat switch stays there now, with a button to show the sidebar.

## [5.0.0] - 2026-10-07

The chat and office redesign, and Antigravity as a sixth agent. The redesign is for Windows and
Linux. The Mac app and the web office only gain Antigravity's name and logo, and that part has not
been compiled on a Mac. Not run with a real Kiro account or on Windows by hand.

### Added

- Antigravity (Google's agent) joins Kiro, Codex, Cursor, OpenCode and Claude Code, with its own
  page in Settings. It needs Google's `agy_acp_server`, and signs in with a Gemini API key or
  Google's sign-in.
- OpenCode writes extra lines to `hover.log` (they start with `opencode: [diag]`) so the reason it
  fails to connect on Linux can be confirmed. This does not fix it. The likely cause is the
  sandbox, which hides the loopback address OpenCode listens on.
- Settings → Kiro lists Kiro's MCP servers, from `~/.kiro/settings/mcp.json`, the file the Kiro
  IDE uses too. Switch a server on or off, edit it, remove it (it asks first) or add one, with a
  check on each field. A server that failed to start in Kiro's last task says so. Hover changes
  only what you change and keeps the rest of the file as it was. Values such as keys stay as plain
  text in that file; Hover keeps no copy.
- Terminal has two tabs: My commands, which runs your own shell in the chat's folder (it keeps
  its folder from one command to the next, and Ctrl+C stops a command), and the agent's commands,
  read only.
- Files & changes: a Markdown file opens as a preview (switch to its source), any text file can be
  edited and saved in place, and Open in lists the editors found on this computer, the last used
  first, then the file manager. The Diff bar has Create PR.
- In the reply box, `@` adds a file of the folder (its path goes to the agent) and `/` lists the
  agent's own commands and Hover's own (model, terminal, files, fork).

### Changed

- The chat view's reply box rests as a round button at the chat's corner, like the office card's,
  and opens on a click or a typed key. Its folder is beside +, and the send button turns into
  Stop while the agent works. Esc or sending closes it again.
- The office card has the chat view's header (title, context, ⋯ and ✕), and its ⋯ menu adds
  Open in chat view. The folder moved into its reply box.
- The chat's header is one line: the title (click it to rename), the branch, the context, and ⋯.
  The sidebar groups chats by project folder, and the switch between the office and the chat view
  is two round icons that stay in the same place.
- Commands in a chat are one line, "Ran `cmd`", with the exit code and time at the right. A
  running one has one band of light across the whole line. Your sent prompts have Copy and Edit, a
  queued reply has Edit and Send now, and links and code blocks can be clicked.
- The new chat screen is one box for the agent, where it runs, access and model.
- The model picker shows what each Kiro model costs against Auto (from Kiro's models page), gives
  Auto no effort, falls back to High when a model lacks the one picked, keeps the effort buttons
  on one line, and ends with Kiro's auto compact setting.
- The notch: more room around the logos in the resting island, no "All" button on a question, and
  the chat view's sidebar folds while a panel is open unless the notch is 1240 wide or more. The
  Files & changes tabs that this computer can't use (Browser and Screen on Windows and Linux) are
  hidden, not greyed.
- The window's title bar has File, Settings and Help menus in place of the logo and name.
- Voice's aura is now an orb, like Siri's: a dark glass ball with ribbons of light swirling
  inside. While Hover listens, your voice makes it swell and swirl faster. While Hover works on
  what you said, it swirls slowly and breathes. Its colours are the Aura colour from Settings →
  Voice and the hues next to it. The dots and ripples around the old ring are gone.

### Removed

Features the redesign drops. Old files still open: the settings and data they left behind are ignored.

- Agents of your own, and the ACP Registry that found them. A chat you had with one is kept; a
  reply to it says the agent is gone.
- Task worktrees. A task works in the folder you give it, as a chat started in a folder does. A
  writing helper works in its lead's folder. Chats started in a worktree before keep theirs.
- The default-editor setting and its custom program. Open in editor uses the first editor found
  (VS Code, Zed, Cursor, Kiro IDE).
- Helper limits in Settings. Helpers keep the old defaults: 6 in all, 2 at once, no helpers of helpers.
- Pull request watches.
- Continue when a limit lifts, and the Retry, Snooze and Cancel notes for a usage limit.
- Saved tasks (once, on a repeat, or by webhook) and webhooks.
- The background service (`hoverai --service`). The first start after updating removes the
  scheduled task (Windows) or systemd user unit (Linux) it left, with one line in `hover.log`.
- Settings → Automation, which held all of the above.

## [4.0.0] - 2026-10-06

The chat view, Kiro's daily credits, and text boxes that scroll. Windows and Linux only: the Mac
app and the web office are not changed. Checked on Linux with stand-in agents and the rendered
screenshots; not run with a real Kiro account, on Windows by hand, or on a Mac.

### Added

- The chat view. A switch at the office's top left (an office icon and a chat icon) puts a chat
  app in place of the office, in the notch and the app window: your chats down the left with
  New chat and Settings, the open chat, and a slim message bar that is one line when empty and
  grows to six. With no chat open it shows a start screen: the agents, and one box for the task
  with its folder, access and model. It stays on through the notch closing, Esc and restarts
  until the switch is clicked again (`ChatView` in settings.json, written only while it is on).
  The office stops drawing under it.
- Kiro's credits by day, at the top of Settings → Kiro: today, the last 7 days and the month so
  far (with when it resets, and when the credits run out at the month's pace), a 14 or 30 day
  chart of the credits Hover's tasks used and those used elsewhere (the Kiro IDE, kiro-cli on its
  own, Kiro Web), and today's dearest chats. The account's total comes from the existing
  five-minute `kiro-cli /usage` read, one reading kept per day in `kiro-usage.json`; nothing new
  is sent anywhere.

### Changed

- A chat's Expand button opens it in the chat view where it is, instead of in the app window.

### Fixed

- Text boxes in Settings scroll to keep the cursor in view: a long value (Automation's Custom
  program and arguments) ran past the box's edge and couldn't be edited.
- A Settings section opens at its top, not at the last section's scroll.

## [3.9.0] - 2026-10-06

Roadmap #30 (issues #31 to #41), the Compact at slider, and two fixes from PR #44. Windows and
Linux only: the Mac app and the web office are not changed. Checked on Linux with stand-in agents
and a real Git repository; not run on Windows or a Mac.

### Added

- A new task that edits files gets its own Git worktree and branch (#31). The new-task box says so
  before you start. Read-only tasks, Kiro Web, folders that are not Git projects and repositories
  with no commit yet work in the folder itself; Hover never runs `git init`. Settings → Automation →
  "Work in the project folder itself" switches it off.
- Expand chat (#41). The desk card and the chat header have an Expand button that opens the same chat
  large in the app window: a session list (open and saved chats, hideable and resizable), Files &
  changes beside it, the status, branch, model, Stop and Open in editor in the header, and a wide reply
  box. It is the same session, draft, queue and place in the thread; nothing restarts, and approvals
  and questions stay answerable. Esc or the shrink button goes back to the office.
- Open in editor (#40): the desk card and the expanded chat open the task's own folder in the editor
  chosen in Settings → Automation. Hover a line in Files or Diff and press "Open ↗" to open the file at that line.
- Queued replies can be edited, sent now, or cancelled in the chat (#36). Stop now keeps the replies
  waiting behind the run, held, instead of dropping them, and a note over the reply box offers "Send them now".
- A usage-limit note over the reply box (#39): what the agent said, when it lifts, and Continue at the reset,
  Retry now, Snooze, Cancel. Settings → Automation → "Continue when a usage limit lifts" arms it for you.
- A More menu in the chat header (#35): continue with another agent, fork the chat, and bring a fork's
  findings back to the original. A fork gets a worktree of its own, as a new task does.
- Context chips (#33): Attach on a file (a copy, or "As reference"), on each changed file in Diff, and on
  each command in Terminal. The chips show above the reply box with an ×, and go with the message.
- Watch this pull request (#38): a button in the PR panel. The task is told of new reviews, failed checks, a
  conflict, and when the pull request is done or closed. "Stop watching" ends it.
- Let a task ask other agents for help (#32, Linux and Mac): a switch in the new-task box, a chat menu item,
  and the helpers listed in the Agents tab. Limits are in Settings → Automation.
- Settings → Automation (#34, #37): custom ACP agents and the ACP Registry, saved tasks that run on a
  schedule or a webhook, a webhook address, and the background service (`hoverai --service`), which runs
  saved tasks when the app is closed. The service is written for systemd, launchd and Task Scheduler; only
  the systemd unit text was checked, none of the three was run.
- Kiro → Compact at is a slider from 20 % to 100 %. It replaces the five buttons (50 to 90 %). A saved
  number under 20 is read as 20 and the file is left as it was.

### Not in this release

- The Mac Swift app and the web office are not changed.
- Worktree choices beyond the default (start from another branch, use an existing worktree, remove, make
  again, bring the branch back) are in the code and tested, but the app has no screen for them.
- Agents helping agents has no socket on Windows.
- Send-a-selection: context chips take a whole file, a whole file's change, or a command's whole output,
  not a selected part.

### Changed

- The office draws on one flat 60 fps schedule, and no longer slows down when idle (PR #44, half of
  the stutter in #27). Linux still reads each frame back and composes it on the CPU, which is the
  rest of #27. Two office tests that expected the old 10 fps idle pace now expect the flat one.
- Rewind starts a replacement conversation from an account of the kept turns, instead of telling the
  agent it still remembers.
- `hover-agents` depends on `sha2`, which is already in the build. `AgentTool` has a sixth value,
  `Custom`: going back to 3.8 with a custom-agent chat leaves that chat unreadable.

### Fixed

- The office thread no longer spins when its channel closes without a quit message (#43, PR #44).

## [3.8.0] - 2026-10-06

### Added

- Settings → Integrations → "Show on Discord" (off by default): Hover shows on your Discord
  status as "Playing Hover", with how many agents are working and which ones ("2 agents working",
  "Kiro, Codex"), or "Idle", and how long Hover has been open. Task names are never shared. It
  talks to the Discord app open on this computer, so nothing goes online from Hover, and it
  clears when you switch it off or quit Hover. Windows, Linux (including the Flatpak and Snap
  Discord) and the Mac app. Checked against a stand-in Discord that answers as Discord does;
  not yet with the real Discord app. The Mac switch has not been built on a Mac.

### Changed

- Kiro Web in voice's preview: the repository button sits on the same row as the agent, model
  and Kiro Web buttons, and a long name is cut short with "…". It had a row of its own.
- The list of repositories you connected to Kiro is saved on your computer (`repos.json` in the
  data folder, for the Kiro account you are signed in to). The menu shows it at once, and asks
  Kiro again each time it opens, so a repository you just made appears a few seconds later. A
  search that finds nothing asks Kiro again, at most every 15 seconds. If Kiro can't be reached,
  the saved list stays.

## [3.7.0] - 2026-10-05

### Added

- Voice: say "take a screenshot" (or "take a screenshot of this") while you speak, and Hover
  takes a picture of your screen and sends it with the task. Say it as often as you like. Each
  one chimes, flashes the notch and says "Screenshot attached". The preview shows the pictures,
  each with an × to drop it. The words themselves never reach the task. With Cloud speech the
  picture is taken while you speak; with Local speech, when you finish.
- Voice: press the shortcut once to start listening and again to finish. This is the new
  default. Settings → Voice → Voice Recording Mode switches back to "Hold to speak".
- Session history shows what each Kiro session cost in credits, in place of its turn count.

### Changed

- Session history says in words why no Kiro Web sessions are listed (Kiro refused the request,
  or answered the same for the cloud and for this computer), in a row at the top of the list.
  Kiro Web sessions are told apart from the ones on this computer by asking Kiro twice.
- The release page on GitHub now shows this file's section for the version, in place of
  GitHub's automatic list of pull requests. A version with no section here stops the release.

### Fixed

- Kiro Web sessions made outside Hover now show in Session history. Kiro lists them only when
  asked for the "user" scope, and Hover asked for the default one, which is this computer's
  folders. Checked against the real Kiro: 0 found before, 36 after.
- A Kiro Web task now carries on after Hover is closed or the internet drops. Hover no longer
  tells Kiro to stop the task when it quits. It saves the task's id the moment Kiro gives it,
  not when the turn ends. And it now also recognises Kiro's "Could not reach the cloud session
  service" and "The connection dropped before the turn finished" as a lost connection.
  Checked with Hover's session tests; not yet with a live Kiro Web task.
- In the Session board and the Office overview, a card with a two-line title was drawn taller
  than its row, so the next card was drawn over it.
- `hover.log` now lists the models Kiro offered each time a chat starts, and whether the
  sandbox was on, to find out why Kiro's model list looks short on Linux.
- Linux: the resting notch no longer covers the top bar on desktops that go by a window's
  outline (GNOME on Wayland, through XWayland). Its outline is now the notch itself, not the
  whole office-sized window (part of #26).

## [3.6.1] - 2026-10-05

### Added

- Session history lists your Kiro Web sessions started outside Hover (the browser, your phone,
  the terminal), by date with a "Kiro Web" mark. Click one to read the whole chat and reply.
  The list is fetched each time history opens, so it follows the account you're signed in to.
- Settings → Kiro → "Continue when high usage encountered": when Kiro stops because too many
  people are using the model, Hover sends "continue" until it works or you press Stop. Off
  by default.
- The repository menus for Kiro Web (the new-task box and the voice preview) have a search box.

### Changed

- With Kiro Web on, the voice preview hides the folder pick and its default-workspace note.
- The voice ring reacts more to your voice, with small dots and ripples.

### Fixed

- The office in the notch froze when the app window was open behind other windows or
  minimised.
- Kiro Web chats showed dozens of empty "Working" rows.
- The notch said "Working on Cloning repository"; it now says "Cloning repository".
- The "Compact automatically" switch and its percent in Settings → Kiro did nothing.
- Pictures pasted into a Kiro Web task never reached it; they are now sent with the prompt.
- A Kiro Web task cut off by a dropped connection, or by closing Hover, now picks up again.

## [3.6.0] - 2026-10-05

### Added

- Voice's preview card can change the folder: the folder pick opens a list of your voice
  projects and the default workspace. The countdown stops, and Start is needed.
- Say "use Kiro Web" or "use cloud agent" (also "run in the cloud", "in Kiro Web") and the
  task goes to Kiro in Kiro Web. Those words are taken out of the task. The card shows Kiro
  with the cloud button on, so you can switch it off before Start. English only.
- With Kiro Web on, the preview card has a repository pick: the folder's own repo, none, or a
  connected one.

### Changed

- With Kiro Web on, the "Trust all" chip in the new-task box (and the Full pill on voice's
  card) is gone: every Kiro Web task has full access, so there is nothing to pick. The room
  goes to the model name.
- Claude models show as "Opus 5.5" and "Sonnet 5" in the model pill and its menu, without
  "Claude", so the name fits.

### Fixed

- Session history said "Done" for a chat that was working on a reply. The history keeps the
  state of the last finished turn, so a new reply still read as done. A chat that is running
  now shows what it is doing.
- The desk's Pull request tab showed the PR of whatever branch was checked out in the folder,
  not the chat's. It now shows the PR the chat opened (from its `gh pr create` output), then the
  branch's, then the newest one the chat mentions.
- Kiro Web chats: the Pull request tab works without a local repository, using the PR the chat
  opened or mentions in its own repos. The Diff tab is on and shows that PR's changes (or the
  edits the chat reported, before it has one). Terminal and Files stay off.

## [3.5.0] - 2026-10-05

### Added

- Kiro tasks can run in Kiro Web, in Kiro's cloud, instead of on this computer: the cloud
  button in the new-task box and in voice's preview (Kiro only). The task clones the folder's
  GitHub repo, another connected one, or none. Replies reach the same session, also after a
  restart, and the chat's cloud chip opens it in Kiro Web. Windows and Linux.
- Voice's listening and working cards show only an aura now (a glowing ring of light, after
  LiveKit's Aura visualizer), with no words and no Esc chip. The Esc key still cancels. It swirls and swells with your voice
  while listening, and swirls faster with a pulse while Hover works on what you said. Pick its colour
  in Settings → Voice → Aura colour, or type any hex colour.


### Fixed

- Voice's preview card was cut off below the task box when the agent menu was open
  over a long task (Start and Cancel out of view), most on the Small office size. The card
  now stays inside the notch: the menu and the task box give up height first, and scroll.

## [3.4.2] - 2026-10-03

### Fixed

- The chat offered both Retry and Try again under the newest answer. Try again (the folder
  goes back too) now takes Retry's place where a checkpoint was kept; Retry shows only
  where there is none.
- The desk card was cut off on a small notch. It now stays inside the office at every
  size, and is smaller (a compact header, one-line tiles, less padding), so it covers
  less of the office.
- The Pull request tab shows the description as Markdown (headings, lists, bold, code
  and links), as the chat does, instead of raw text.
- Claude Code's mark: Settings showed a generic sparkle for it (and for Cursor). Each
  agent's section and page now show the tool's own mark, as the office does.

## [3.4.1] - 2026-10-03

### Added

- A Mac download on the release page: `Hover-<version>-macos-arm64.dmg` (Apple silicon) and
  `-macos-x64.dmg` (Intel). Open it and drag Hover to Applications. It is signed ad hoc, not
  notarized yet, so open it the first time with right-click → Open.

## [3.4.0] - 2026-10-02

### Added

- Checkpoints in the chat. Hover keeps the project folder before and after every turn (in a
  Git store of its own in the data folder; your project's own Git is never touched, and
  what its .gitignore leaves out is left out). Under an answer, **Restore** puts the files
  and the chat back to just after that answer, and **Try again** puts them back to before
  that message and sends it again. Both ask first and only work while nothing runs, and the
  agent is told once that its folder and chat went back. Needs Git installed; deleting a
  session deletes its checkpoints.
- macOS support, from Arz's (@Entourage397) macOS v1.0. The Mac app is a Swift UI (`macos/`):
  the notch around the camera housing, usage in the menu bar, Settings and Apple's speech
  recognizer for voice, around the web office (`web/office/`), on the Rust backend
  (`crates/hover-backend`, which replaces the C# one). CI builds and signs it ad hoc; there is
  no package yet, and nothing of it has been run on a Mac.
- Agent desktops (macOS 26 or later on Apple silicon, off until switched on): each project
  gets a Cua Space, a macOS VM its agents work in instead of your screen. Drag an app or
  files onto the notch to send them there. Windows and Linux show the switch off with its
  note.
- The desk card. Click a desk to open a card at the click: what the agent is doing, the
  question it waits on or its answer, a reply box, and eight tiles that open a panel:
  Terminal, Files (search, tree, file view), Diff, Agents, Linked pull requests, the
  branch's Pull request (with its checks), Browser and Screen. Hovering a bot or desk says
  which it is.
- Pull requests from the desk card. Hover sets up the GitHub CLI in one click (winget on
  Windows, Homebrew on a Mac, else the command to run; the sign-in shows its device code
  with Copy and Open), and Create pull request can commit the changes, make a branch,
  push and open the pull request.
- Helpers: a subagent at work shows as a small bot beside its parent's desk, which
  files sheets at the tray.
- A sandbox for agents (Settings → Integrations, on by default on a Mac and Linux). Each
  tool runs under Anthropic's sandbox-runtime: it writes only to its folders, can't read
  keys, mail or other apps' data, opens no windows, and reaches only the hosts it needs. If
  `srt` isn't installed the tools start as before, and Settings says what is missing.
- Computer use (macOS, off until switched on). Agents get Cua Driver, which operates other apps in
  the background behind a guard that keeps it off your pointer and focus. Settings installs
  it and asks for its permissions.
- The agent browser (macOS). Agents get a browser they can open, read, click and type in,
  shown in the desk card's Browser tab, which takes an address and has back, forward and
  reload.
- The Screen tab shows the desktop, and live the apps the agent is using while computer use
  runs (on a Mac it asks for Screen Recording).
- One-click agent setup (macOS): a Set up row on each agent's page installs what is
  missing with the maker's own installer and opens the sign-in.
- Features an OS can't run are off with the reason beside them (the sandbox on Windows, the
  agent browser, setup, computer use and agent desktops off a Mac, local speech on a Mac).
- CI builds the Mac app on macOS (the backend crates, then Hover.app), on pull requests too.

### Changed

- A new logo, the blue ninja, in the app icon, the tray, the title bar, the Linux icon and the
  README.

### Fixed

- The model menu in the office showed only the first models of a long list (Codex's can
  have a dozen or more), with no sign of the rest: the last ones, and the effort choices
  under them, were cut off. The models now scroll inside a box of their own with a bar, the
  menu opens on the picked model, and the effort choices and the note stay in view.

## [3.3.1] - 2026-10-02

### Fixed

- A long prompt is all reachable in the new-task box and the chat's reply box: the box grows
  to its height, then scrolls inside (the wheel, or the caret kept in view), with a thin bar
  showing there is more. Dictated words land at the end, in view.

## [3.3.0] - 2026-10-02

### Added

- Voice dictation into a chat: with the chat's reply box open and the pointer over the chat,
  the voice shortcut writes what you say into the reply instead of starting a task.
- Settings → Voice → Start on its own: how long the voice card counts down before it starts
  the task (Off, 3, 5 or 10 s). It is 5 s now, up from a fixed 3 s.

### Fixed

- The chat shows a tool's whole command, a size smaller, wrapped when it is long, instead of
  its program and first word.
- The notch's office has smooth corners: on a light desktop its edge showed white steps.
- Settings' section list scrolls when the office is too short for it (a Small office hid
  Claude Code).
- A long folder name in the chat's header no longer pushes Delete and Close out of it.
- CI's tests build about a third faster (a ci profile without LTO), and pull requests reuse
  main's build cache.

## [3.2.0] - 2026-10-02

### Added

- Claude Code as a fifth agent in the office, run as T3 Code runs it: the `claude` CLI in its
  Agent SDK mode, one hidden process per conversation in its folder. Full, Ask first, Ask
  always and Read only all hold; its questions (AskUserQuestion) show over the bot, in the chat
  and in the notch; Stop interrupts it; a reply after it went idle picks the conversation back
  up. Settings has a Claude Code page with its own models and each model's efforts.

### Changed

- The open office is lighter on Windows: its frames stay on the GPU instead of being
  copied through the CPU each frame.
- Voice's one-line notch cards are only as wide as their text.
- Releases are now the Latest release on GitHub, and the Rust app is the repo's `main`
  branch (2.x is on `dotnet`).

### Fixed

- HTTPS on Windows uses the system's certificates, so Groq, chat images, the Phonon
  download and the quota reads no longer fail with "unable to find any user-specified
  roots".
- The office overview's note no longer pushes the Close button off the panel.
- The notch says "Thinking" for a thinking agent, not "Working on Thinking".

## [3.1.1] - 2026-10-02

### Fixed

- Regular text in the chat no longer shows some letters in bold.
- Thoughts and tool runs stay open while the agent works and fold when it is done; your
  own fold or unfold is kept. The Copy button is gone from your own messages.
- A Kiro MCP server that doesn't start no longer ends the task; the chat says which one.
  The "Require MCP servers" switch is gone.
- The office is much lighter on a computer with no GPU (a VM or a remote desktop): it
  draws at half size there, and never asks for frames faster than the computer makes them.
- Hover's own icon on the exe, its shortcuts and the taskbar, instead of Windows' blank one.
- A session deleted just as its task ended could come back in the history.

## [3.1.0] - 2026-10-01

### Added

- Voice: hold `Ctrl+Alt+Space`, say a task, let go. Speech is turned into text by Groq
  (Cloud) or by Phonon on your computer (Local, English only, downloaded from Settings).
  The task is matched to a registered project or the default workspace, shown for three
  seconds, then started as a new chat.
- Settings → Projects: the folders voice may work in, their other names, and each one's
  tool access. A new project asks first; it never gets Full on its own.
- Settings → Voice: speech mode, microphone, shortcut, Groq key, the Phonon download,
  optional cleanup (Gemini, OpenAI or a custom service), and Try it.
- API keys are sealed in `secrets.dat`, never kept in plain text.
- Chat: the thinking and subagents the agent reports, diffs with line numbers, command
  output with exit codes, colour-coded code, changed files under the answer, Copy and
  Retry.
- Chat: replies sent during a run are queued, each with Cancel. Pause stops the current
  answer, and the next queued reply starts once the agent confirms.

### Changed

- Typing a reply no longer denies a pending request.
- The office's Menu button has a tooltip.
- Releases are built and published on GitHub Actions.

### Fixed

- A long model name no longer pushes Start out of the new-task box.

## [3.0.0] - 2026-09-30

### Changed

- Hover is now a native app in Rust and Slint, for Windows and Linux. It reads
  everything 2.x left: the data folder, the key, `settings.json` and the sessions.
- The Windows executable is `hoverai.exe`.

[Unreleased]: https://github.com/4regab/Hover/compare/v3.4.0...HEAD
[3.4.0]: https://github.com/4regab/Hover/compare/v3.3.1...v3.4.0
[3.3.1]: https://github.com/4regab/Hover/compare/v3.3.0...v3.3.1
[3.3.0]: https://github.com/4regab/Hover/compare/v3.2.0...v3.3.0
[3.2.0]: https://github.com/4regab/Hover/compare/v3.1.1...v3.2.0
[3.1.1]: https://github.com/4regab/Hover/compare/v3.1.0...v3.1.1
[3.1.0]: https://github.com/4regab/Hover/compare/v3.0.0...v3.1.0
[3.0.0]: https://github.com/4regab/Hover/releases/tag/v3.0.0
