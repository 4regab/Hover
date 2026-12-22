import AppKit
import WebKit
import Security
import ServiceManagement
import UserNotifications
import Carbon
import Darwin

let smoke = CommandLine.arguments.contains("--smoke-test")
/// A normal run on a throwaway profile (`--isolated`, as scripts/measure-macos.sh starts it):
/// HOVER_DATA_DIR inside HOVER_SANDBOX_ROOT and a key file there, never the user's
/// ~/Library/Application Support/Hover or Keychain item. The smoke test is one too.
let isolated = smoke || CommandLine.arguments.contains("--isolated")
let environment = ProcessInfo.processInfo.environment
let sandboxRoot = environment["HOVER_SANDBOX_ROOT"]

final class App: NSObject, NSApplicationDelegate, NSWindowDelegate {
    let backend = BackendPipe()
    let screen = ScreenFeed()
    let browsers = AgentBrowsers()
    let spaceViewers = SpaceViewers(), teleport = TeleportDrag()
    var dropView: NotchDropView?, dragging: TeleportDrag.Drag?
    var resources: URL!, dataFolder: URL!, notch: Notch!, office: Office!, dashboardOffice: Office?, dashboard: NSWindow?, settings: SettingsWindow!
    var menuBar: MenuBar?, poll: Timer?, clock: Timer?, hotKey: EventHotKeyRef?, hotHandler: EventHandlerRef?
    var voice: VoiceController?, voiceKey: EventHotKeyRef?, escapeKey: EventHotKeyRef?, voiceHeld = false
    var settingsSnapshot: [String: Any]?, firstPreferencesHandled = false, hoverNeedsExit = false
    var hoverOpens = true, previous: NSRunningApplication?, lastInside = Date(), latest: [String: Any]?, smokeFinished = false
    var openedByHover = false, askedFull = false, hoverSince: Date?, ended: (tool: String, task: String, ok: Bool, until: Date)?
    func applicationDidFinishLaunching(_ note: Notification) {
        if let i = CommandLine.arguments.firstIndex(of: "--voice-probe"), CommandLine.arguments.count > i + 1 {
            let rest = CommandLine.arguments.dropFirst(i + 1)
            Task { @MainActor in await VoiceProbe.run(report: rest.first!, audio: rest.dropFirst().first); NSApp.terminate(nil) }
            return
        }
        do {
            resources = Bundle.main.resourceURL!
            if isolated {
                guard let root = sandboxRoot, let folder = environment["HOVER_DATA_DIR"], folder.hasPrefix(root + "/") else { throw HostError(message: "Run test builds only through scripts/test-macos.sh or scripts/measure-macos.sh.") }
                dataFolder = URL(fileURLWithPath: folder, isDirectory: true)
            } else { dataFolder = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/Hover", isDirectory: true) }
            try FileManager.default.createDirectory(at: dataFolder, withIntermediateDirectories: true)
            backend.receive = { [weak self] m in self?.receive(m) }
            screen.deliver = { [weak self] m in self?.office.deliver(m); self?.dashboardOffice?.deliver(m) }
            browsers.reply = { [weak self] m in self?.backend.send(m) }
            browsers.deliver = { [weak self] m in self?.office.deliver(m); self?.dashboardOffice?.deliver(m) }
            spaceViewers.loaded = { [weak self] id, on in
                let m: [String: Any] = ["type": "spaceLoaded", "space": id, "on": on]
                self?.office.deliver(m); self?.dashboardOffice?.deliver(m)
            }
            // The agent's desktop in its own window was closed: Hover is a window then, on
            // that desk's Screen panel, where the desktop shows live again.
            spaceViewers.windowClosed = { [weak self] id, session in
                guard let self else { return }
                let m: [String: Any] = ["type": "spaceWindowed", "space": id, "on": false]
                self.office.deliver(m); self.dashboardOffice?.deliver(m)
                self.openDashboard(then: ["type": "restore", "desk": session, "tab": "screen"])
            }
            settings = SettingsWindow()
            settings.model.send = { [weak self] m in self?.backend.send(m) }
            settings.model.openOffice = { [weak self] in self?.settings.window.orderOut(nil); self?.expand(true, keyboard: true) }
            settings.model.refreshUsage = { [weak self] in self?.refresh() }
            let key = try historyKey(dataFolder: dataFolder)
            makeNotch()
            // The backend's start-up work (the tools' checks, the usage, the first state) is
            // asked for here, once, as the Windows host does: the office page loads only when
            // it is first opened, and gets the latest state then.
            backend.send(["type": "ready"])
            if smoke {
                // The sandbox's restricted PATH is the point of the test; no shell probe.
                try backend.start(resources: resources, dataFolder: dataFolder, key: key, env: environment)
                try validateLocalFiles()
                DispatchQueue.main.asyncAfter(deadline: .now() + 35) { [weak self] in self?.finishSmoke(false, "Timed out waiting for the office") }
            } else {
                makeVoice(); makeMenu(); registerHotKey(); startPolling()
                // `open -a Hover --args --settings [start|general|usage|computer-use|<tool>]` opens Settings.
                if let i = CommandLine.arguments.firstIndex(of: "--settings") {
                    let name = CommandLine.arguments.dropFirst(i + 1).first ?? "start"
                    let page: SettingsModel.Page = name == "general" ? .general : name == "usage" ? .usage : name == "computer-use" ? .computerUse : name == "voice" ? .voice
                        : SettingsModel.order.contains(name) ? .tool(name) : .start
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in self?.presentSettings(page) }
                }
                // For measuring the office open (scripts/measure-macos.sh --open).
                if isolated && CommandLine.arguments.contains("--open-office") {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in self?.expand(true) }
                    // --fold-after N: folded again N s later, to measure the office at rest once used.
                    if let i = CommandLine.arguments.firstIndex(of: "--fold-after"), let n = Double(CommandLine.arguments.dropFirst(i + 1).first ?? "") {
                        DispatchQueue.main.asyncAfter(deadline: .now() + 1 + n) { [weak self] in self?.expand(false) }
                    }
                }
                // The notch and menu bar show at once; the backend waits for the
                // login shell's PATH (at most a few seconds) and the office's
                // messages queue meanwhile.
                DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                    let started = Date()
                    let env = ShellEnvironment.resolve(base: environment)
                    writeBestEffort(FileHandle.standardError, Data("Shell environment read in \(Int(Date().timeIntervalSince(started) * 1000)) ms\n".utf8))
                    DispatchQueue.main.async {
                        guard let self else { return }
                        do { try self.backend.start(resources: self.resources, dataFolder: self.dataFolder, key: key, env: env) }
                        catch { self.fatal(error.localizedDescription) }
                    }
                }
            }
        } catch { fatal(error.localizedDescription) }
    }
    func makeNotch() {
        notch = Notch(screen: NSScreen.notchScreen)
        office = Office(resources: resources, dataFolder: dataFolder, dashboard: false)
        office.message = { [weak self] m in self?.handle(m) }
        notch.attach(office.web)
        office.replaced = { [weak self] web in self?.notch.attach(web) }
        // Over the open office while Finder or Dock drags pass: it takes their drop.
        if let content = notch.window.contentView {
            let drop = NotchDropView(frame: content.bounds); drop.autoresizingMask = [.width, .height]
            content.addSubview(drop); dropView = drop
            drop.hovering = { [weak self] p in self?.dragPhase("over", p) }
            drop.dropped = { [weak self] p, urls in self?.dropped(at: p, urls: urls) }
        }
        notch.island.onClick = { [weak self] in self?.expand(true, keyboard: true) }
        notch.island.onAnswer = { [weak self] answer in self?.answerFromNotch(answer) }
        if smoke { notch.setOpen(true, animated: false); office.load(); office.setVisible(true) }
    }
    func makeVoice() {
        let v = VoiceController()
        v.send = { [weak self] m in self?.backend.send(m) }
        v.noticeSeen = { [weak self] in self?.settings.model.noticeSeen ?? false }
        v.openSettings = { [weak self] page in self?.presentSettings(page) }
        v.openOffice = { [weak self] in self?.expand(true, keyboard: true) }
        v.holdEscape = { [weak self] on in self?.holdEscape(on) }
        settings.model.tryVoice = { [weak self] in self?.settings.window.orderOut(nil); self?.voice?.keyDown(trial: true) }
        voice = v
    }
    func startPolling() {
        // Notchy tracks the pointer with event monitors; the 50 ms timer (Windows'
        // poll) also catches the pointer arriving without a move event (Spaces, wake).
        poll = Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { [weak self] _ in
            guard let self else { return }
            self.pollPointer(at: NSEvent.mouseLocation, buttons: NSEvent.pressedMouseButtons)
        }
        RunLoop.main.add(poll!, forMode: .common)
        clock = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.tick() }
        NSEvent.addGlobalMonitorForEvents(matching: [.mouseMoved, .leftMouseDragged]) { [weak self] _ in
            self?.pollPointer(at: NSEvent.mouseLocation, buttons: NSEvent.pressedMouseButtons)
        }
        NSEvent.addLocalMonitorForEvents(matching: [.mouseMoved, .leftMouseDragged]) { [weak self] event in
            self?.pollPointer(at: NSEvent.mouseLocation, buttons: NSEvent.pressedMouseButtons); return event
        }
        NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in
            self?.notch.screenChanged(NSScreen.notchScreen)
        }
        NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in
            self?.notch.screenChanged(NSScreen.notchScreen); self?.notch.window.orderFrontRegardless()
        }
        NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown]) { [weak self] event in
            // A click in the office takes the keyboard; from then on only a click
            // outside, Esc or Option-N folds it (Notchy's hover vs click modes).
            if let self, event.window === self.notch.window, self.notch.expanded {
                self.notch.window.makeKey(); self.notch.window.makeFirstResponder(self.office.web)
            }
            return event
        }
        // An app or files dragged to the notch: the agents' desktops open as drop targets.
        teleport.near = { [weak self] p in
            guard let self else { return false }
            let s = self.notch.window.screen?.frame ?? NSScreen.main?.frame ?? .zero
            return self.notch.contains(p, margin: 24) || (p.y >= s.maxY - 8 && abs(p.x - s.midX) < 320)
        }
        teleport.phase = { [weak self] phase, p, drag in self?.dragging = drag; self?.dragPhase(phase, p) }
        NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] _ in
            guard let self, self.notch.expanded, !self.notch.contains(NSEvent.mouseLocation) else { return }
            self.expand(false)
        }
    }
    /// How long the pointer rests on the notch before the office opens by itself.
    static let hoverDelay: TimeInterval = 1
    func pollPointer(at point: NSPoint, buttons: Int) {
        teleport.poll(point, buttons: buttons)
        notch.track(point)
        voice?.panel.track(point)
        // Settings in front keeps the notch shut, so the office never covers it.
        guard settings?.window.isKeyWindow != true else { notch.hovered = false; hoverSince = nil; return }
        let inside = notch.contains(point, margin: notch.expanded ? 14 : 0)
        if hoverNeedsExit { if !inside { hoverNeedsExit = false }; notch.hovered = false; hoverSince = nil; return }
        if !notch.expanded {
            notch.hovered = inside
            guard inside else { hoverSince = nil; return }
            // The pointer at the notch: the page starts loading during the dwell.
            office.load()
            // Ctrl held restarts the dwell, so a browser tab under the notch can be reached; the office comes after Ctrl is let go and the pointer rests (as on Windows).
            if NSEvent.modifierFlags.contains(.control) { notch.hovered = false; hoverSince = nil; return }
            // Resting on the notch opens it, no click needed: it swells at once and a line
            // fills along its bottom for hoverDelay, so a pointer only crossing the menu bar
            // (or one that changes its mind) leaves before anything opens. A click opens it
            // at once. A question waiting keeps the island (as on Windows): Review opens it.
            // A held button (a drag) waits: the dwell starts once it is let go.
            guard hoverOpens && buttons == 0 && notch.state.kind != .waiting else { hoverSince = nil; notch.charge(nil); return }
            let since = hoverSince ?? Date(); hoverSince = since
            notch.charge(since, over: Self.hoverDelay)
            if Date().timeIntervalSince(since) >= Self.hoverDelay {
                expand(true); openedByHover = true
            }
        } else if inside { lastInside = Date() }
        else if openedByHover && !notch.window.isKeyWindow && !teleport.dragging && dragging == nil && Date().timeIntervalSince(lastInside) > 0.35 { expand(false) }
    }
    /// Where a screen point is in the notch's office, in its view's points (the page
    /// scales them to CSS pixels with vw).
    func pagePoint(_ p: CGPoint) -> [String: Any] {
        let web = office.web, local = web.convert(notch.window.convertPoint(fromScreen: p), from: nil)
        return ["x": local.x, "y": web.isFlipped ? local.y : web.bounds.height - local.y, "vw": web.bounds.width]
    }
    /// A drag over the notch: open it on the agents' desktops, follow the pointer, and
    /// send what was dropped to the desktop under it.
    func dragPhase(_ phase: String, _ p: CGPoint) {
        guard let d = dragging else { return }
        var m: [String: Any] = ["type": "teleportDrag", "phase": phase, "app": d.app, "files": d.files.map(\.path)]
        if let b = d.bundle { m["bundle"] = b }
        if let p = d.path { m["path"] = p }
        m.merge(pagePoint(p)) { $1 }
        switch phase {
        case "start":
            if !notch.expanded { expand(true) }
            // A Finder or Dock drag drops on the drop view, not the page's own web view.
            dropView?.isHidden = d.pid != nil
            notch.takesDrops = d.pid == nil
            office.deliver(m)
        case "over": office.deliver(m)
        case "drop":
            // Finder drags are dropped by the drop view; a window drag ends here. A Finder
            // drag let go anywhere else is called off.
            if d.pid != nil { office.deliver(m) }
            else {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
                    guard let self, self.dragging != nil else { return }
                    self.office.deliver(["type": "teleportDrag", "phase": "cancel"]); self.endDrag()
                }
                return
            }
            endDrag()
        default: office.deliver(m); endDrag()
        }
    }
    func dropped(at p: CGPoint, urls: [URL]) {
        if var d = dragging, d.pid == nil {
            if d.files.isEmpty && d.bundle == nil { d.files = urls }
            dragging = d; dragPhase("over", p)
            var m: [String: Any] = ["type": "teleportDrag", "phase": "drop", "app": d.app, "files": d.files.map(\.path)]
            if let b = d.bundle { m["bundle"] = b }
            if let p = d.path { m["path"] = p }
            m.merge(pagePoint(p)) { $1 }; office.deliver(m)
        }
        teleport.finishedByDropView(); endDrag()
    }
    func endDrag() {
        dropView?.isHidden = true; dragging = nil; notch.takesDrops = false
        // The result shows a moment in the office, then it folds unless the user stays.
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.2) { [weak self] in
            guard let self, self.notch.expanded, !self.notch.window.isKeyWindow, !self.notch.contains(NSEvent.mouseLocation, margin: 14) else { return }
            self.expand(false)
        }
    }

    func expand(_ on: Bool, keyboard: Bool = false, restoreFocus: Bool = true) {
        guard !on || settings?.window.isKeyWindow != true else { return }
        guard notch.expanded != on else { if on && keyboard { openedByHover = false; focusOffice() }; return }
        if on { previous = NSWorkspace.shared.frontmostApplication; openedByHover = false }
        notch.hovered = false
        if on { office.load() }
        notch.setOpen(on, animated: !smoke)
        office.setVisible(on); lastInside = Date()
        if on && keyboard { focusOffice() }
        if !on {
            browsers.detach(from: office.web); spaceViewers.detach(from: office.web)
            // Folded under the pointer (Esc, Option-N): don't reopen until it leaves.
            if notch.contains(NSEvent.mouseLocation, margin: 4) { hoverNeedsExit = true }
            notch.window.resignKey(); notch.track(NSEvent.mouseLocation)
            if restoreFocus && NSWorkspace.shared.frontmostApplication?.processIdentifier == ProcessInfo.processInfo.processIdentifier { previous?.activate(options: []) }
        }
    }
    func focusOffice() {
        NSApp.activate(ignoringOtherApps: true)
        notch.window.makeKey(); notch.window.makeFirstResponder(office.web)
    }
    func answerFromNotch(_ answer: String) {
        let s = notch.state
        if answer == "review" { expand(true, keyboard: true); return }
        guard let id = s.sessionId, let ask = s.askId else { return }
        backend.send(["type": "answer", "id": id, "ask": ask, "answer": answer])
    }
    func tick() {
        if let e = ended, Date() >= e.until { ended = nil; updateIsland() }
        else if notch.state.kind == .working { updateIsland() }
    }
    /// The closed notch from the office's state: a question first, then the agents at
    /// work, then what just finished (for six seconds), else the bare notch.
    func updateIsland() {
        let sessions = latest?["sessions"] as? [[String: Any]] ?? []
        let active = sessions.filter { ["working", "waking", "waiting"].contains($0["stage"] as? String ?? "") }
        var island = Island()
        if let w = sessions.first(where: { $0["stage"] as? String == "waiting" }), let ask = w["ask"] as? [String: Any] {
            island.kind = .waiting
            island.tools = [w["tool"] as? String ?? "kiro"]
            let line = (ask["line"] as? String ?? "").trimmingCharacters(in: .whitespaces)
            island.line = line.isEmpty ? (ask["title"] as? String ?? "The agent asks a question") : line
            island.sessionId = w["id"] as? Int; island.askId = ask["id"] as? String
            island.canAllow = (ask["questions"] as? [Any]) == nil
            island.danger = ask["danger"] as? Bool ?? false
        } else if let front = active.first {
            island.kind = .working
            island.tools = active.map { $0["tool"] as? String ?? "kiro" }
            var text = front["stage"] as? String == "waking" ? "Starting" : (front["act"] as? String ?? "Working")
            if let t0 = ((front["turns"] as? [[String: Any]])?.last?["t0"] as? NSNumber)?.doubleValue, t0 > 0 {
                text += " " + Self.duration(Date().timeIntervalSince1970 - t0 / 1000)
            }
            island.text = text
        } else if let e = ended {
            island.kind = .ended(ok: e.ok); island.tools = [e.tool]; island.text = e.task
        }
        notch.state = island
        notch.refresh()
        menuBar?.sessions = sessions
    }
    static func duration(_ seconds: Double) -> String {
        let s = max(0, Int(seconds))
        return s < 60 ? "\(s)s" : s < 3600 ? "\(s / 60)m" : "\(s / 3600)h \(s % 3600 / 60)m"
    }
    func makeMenu() {
        menuBar = MenuBar(); menuBar?.app = self; menuBar?.reading = true
        let appMenu = NSMenu(title: "Hover"); let main = NSMenu(); let root = NSMenuItem(title: "Hover", action: nil, keyEquivalent: ""); root.submenu = appMenu; main.addItem(root)
        let settingsItem = NSMenuItem(title: "Settings…", action: #selector(showSettings), keyEquivalent: ","); settingsItem.target = self; appMenu.addItem(settingsItem)
        appMenu.addItem(.separator())
        let quitItem = NSMenuItem(title: "Quit Hover", action: #selector(quit), keyEquivalent: "q"); quitItem.target = self; appMenu.addItem(quitItem)
        // Edit commands so Cmd-C/V/X/A/Z work in the office's text boxes.
        let editRoot = NSMenuItem(title: "Edit", action: nil, keyEquivalent: ""); let edit = NSMenu(title: "Edit"); editRoot.submenu = edit; main.addItem(editRoot)
        for (title, selector, key) in [("Undo", "undo:", "z"), ("Redo", "redo:", "Z"), ("Cut", "cut:", "x"), ("Copy", "copy:", "c"), ("Paste", "paste:", "v"), ("Select All", "selectAll:", "a")] {
            edit.addItem(NSMenuItem(title: title, action: Selector(selector), keyEquivalent: key))
        }
        NSApp.mainMenu = main
    }
    /// Option-N toggles the office; Control-Option-Space is voice (held: talk until let
    /// go; tapped: hands-free until pressed again); Esc is taken only while listening.
    func registerHotKey() {
        let pointer = Unmanaged.passUnretained(self).toOpaque()
        var specs = [EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed)),
                     EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyReleased))]
        InstallEventHandler(GetApplicationEventTarget(), { _, event, data in
            guard let data, let event else { return OSStatus(eventNotHandledErr) }
            var key = EventHotKeyID()
            guard GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil, MemoryLayout<EventHotKeyID>.size, nil, &key) == noErr else { return OSStatus(eventNotHandledErr) }
            let app = Unmanaged<App>.fromOpaque(data).takeUnretainedValue()
            let pressed = GetEventKind(event) == UInt32(kEventHotKeyPressed)
            switch key.id {
            case 1: if pressed { app.toggleOffice() }
            case 2: app.voicePress(pressed)
            case 3: if pressed { app.voice?.escape() }
            default: return OSStatus(eventNotHandledErr)
            }
            return noErr
        }, 2, &specs, pointer, &hotHandler)
        let id = EventHotKeyID(signature: OSType(0x48565231), id: 1)
        let result = RegisterEventHotKey(UInt32(kVK_ANSI_N), UInt32(optionKey), id, GetApplicationEventTarget(), 0, &hotKey)
        if result != noErr { writeBestEffort(FileHandle.standardError, Data("Option-N could not be registered: \(result)\n".utf8)) }
        let voiceId = EventHotKeyID(signature: OSType(0x48565231), id: 2)
        let voiceResult = RegisterEventHotKey(UInt32(kVK_Space), UInt32(controlKey | optionKey), voiceId, GetApplicationEventTarget(), 0, &voiceKey)
        if voiceResult != noErr { writeBestEffort(FileHandle.standardError, Data("Control-Option-Space could not be registered: \(voiceResult)\n".utf8)) }
        // While one of Hover's own panels has the keyboard (the office in the notch, the
        // dashboard, Settings), the window server hands it the keys themselves and the
        // hot key never fires: Control-Option-Space reached the office as a key press and
        // only beeped. The same shortcut is caught here then; voicePress tells a press
        // seen both ways from two presses.
        NSEvent.addLocalMonitorForEvents(matching: [.keyDown, .keyUp]) { [weak self] e in
            guard let self else { return e }
            let mods = e.modifierFlags.intersection([.command, .control, .option, .shift])
            if e.keyCode == UInt16(kVK_Space) {
                if e.type == .keyDown, mods == [.control, .option] { if !e.isARepeat { self.voicePress(true) }; return nil }
                if e.type == .keyUp, self.voiceHeld { self.voicePress(false); return nil }
            }
            // Esc while listening, when it reached a panel of Hover's instead of the hot key.
            if e.type == .keyDown, e.keyCode == UInt16(kVK_Escape), self.escapeKey != nil { self.voice?.escape(); return nil }
            return e
        }
    }
    /// The voice shortcut went down or up, from the hot key or from Hover's own windows.
    func voicePress(_ down: Bool) {
        guard down != voiceHeld else { return }
        voiceHeld = down
        if down { voice?.keyDown() } else { voice?.keyUp() }
    }
    func holdEscape(_ on: Bool) {
        if on, escapeKey == nil {
            RegisterEventHotKey(UInt32(kVK_Escape), 0, EventHotKeyID(signature: OSType(0x48565231), id: 3), GetApplicationEventTarget(), 0, &escapeKey)
        } else if !on, let k = escapeKey { UnregisterEventHotKey(k); escapeKey = nil }
    }
    @objc func startVoice() { voice?.keyDown(); voice?.keyUp() }
    @objc func toggleOffice() { expand(!notch.expanded, keyboard: true) }
    @objc func showDashboard() { openDashboard(then: nil) }
    /// The office in a window of its own, bigger than the notch: what was open there
    /// (a chat, a desk's panel) opens again in it.
    func openDashboard(then restore: [String: Any]?) {
        if dashboard == nil {
            let area = NSScreen.main?.visibleFrame ?? CGRect(x: 0, y: 0, width: 1440, height: 900)
            let size = CGSize(width: min(1480, area.width * 0.86), height: min(940, area.height * 0.88))
            let w = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.titled, .closable, .resizable, .miniaturizable, .fullSizeContentView], backing: .buffered, defer: false)
            w.titlebarAppearsTransparent = true; w.titleVisibility = .hidden; w.collectionBehavior.insert(.fullScreenPrimary)
            w.minSize = CGSize(width: 900, height: 600)
            w.title = "Hover — Agent Office"; w.isReleasedWhenClosed = false; w.delegate = self; w.center()
            dashboard = w
        }
        // The window stays (its place and size); its page is let go when it closes (windowWillClose) and made again here,
        // from the latest state.
        if dashboardOffice == nil, let w = dashboard {
            let view = Office(resources: resources, dataFolder: dataFolder, dashboard: true); view.message = { [weak self] m in self?.handle(m) }
            w.contentView = view.web; dashboardOffice = view
            view.load()
            if let latest { view.deliver(latest) }
        }
        if let restore { dashboardOffice?.later(restore) }
        dashboardOffice?.setVisible(true); NSApp.activate(ignoringOtherApps: true); dashboard?.makeKeyAndOrderFront(nil)
        placeWindowButtons()
    }
    /// The page's top row (the task board's header, the HUD at the right) is 40 pt tall and
    /// 16 pt from the top, under a 32 pt title bar: the window's close, minimise and zoom
    /// buttons are moved down to its middle and the page told where they end, so the board's
    /// header starts after them. AppKit puts them back when it lays out the title bar again
    /// (a resize, full screen), so this runs after each of those. In full screen they are in
    /// the menu bar, and the page's header starts at its usual inset.
    func placeWindowButtons() {
        guard let w = dashboard, let close = w.standardWindowButton(.closeButton), let mini = w.standardWindowButton(.miniaturizeButton),
              let zoom = w.standardWindowButton(.zoomButton), let bar = close.superview?.superview else { return }
        if w.styleMask.contains(.fullScreen) { dashboardOffice?.lights = 0; return }
        let middle: CGFloat = 36, left: CGFloat = 20, step = mini.frame.minX - close.frame.minX
        var f = bar.frame; f.size.height = middle * 2; f.origin.y = w.frame.height - f.height; bar.frame = f
        for (i, b) in [close, mini, zoom].enumerated() { b.setFrameOrigin(NSPoint(x: left + CGFloat(i) * step, y: middle - b.frame.height / 2)) }
        dashboardOffice?.lights = zoom.frame.maxX
    }
    func windowDidResize(_ notification: Notification) { if notification.object as? NSWindow === dashboard { placeWindowButtons() } }
    func windowDidExitFullScreen(_ notification: Notification) { if notification.object as? NSWindow === dashboard { placeWindowButtons() } }
    func windowDidEnterFullScreen(_ notification: Notification) { if notification.object as? NSWindow === dashboard { placeWindowButtons() } }
    func windowWillClose(_ notification: Notification) {
        if let web = dashboardOffice?.web { browsers.detach(from: web); spaceViewers.detach(from: web) }
        dashboardOffice?.setVisible(false)
        // A closed window kept its WebGL scene and web process. The page's script handler holds the page, so it is removed
        // for the page to be freed.
        dashboardOffice?.web.configuration.userContentController.removeScriptMessageHandler(forName: "hover")
        dashboard?.contentView = nil
        dashboardOffice = nil
    }
    @objc func showSettings() { presentSettings(nil) }
    func presentSettings(_ page: SettingsModel.Page?) {
        hoverNeedsExit = true
        expand(false, restoreFocus: false)
        // A window shown again reads the backend's latest; one already open keeps going.
        if !settings.window.isVisible { settings.model.request(["type": "getSettings"]) }
        settings.show(page)
    }
    func receivePreferences(_ m: [String: Any], allowPrompt: Bool = !isolated) {
        guard settings.model.receive(m) else { return }
        hoverOpens = settings.model.hover
        menuBar?.enabled = settings.model.quotaItems
        guard !firstPreferencesHandled else { return }
        firstPreferencesHandled = true
        // First run: Settings opens once, on Get Started, until access is acknowledged.
        if allowPrompt && !settings.model.noticeSeen { presentSettings(.start) }
    }
    @objc func refresh() { menuBar?.reading = true; backend.send(["type": "refresh"]) }
    @objc func toggleQuota(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? String, let menuBar else { return }
        let on = !menuBar.enabled.contains(id)
        settings.model.setQuota(id, on)
        menuBar.enabled = settings.model.quotaItems; menuBar.reading = on
    }
    @objc func toggleHover() {
        hoverOpens.toggle(); settings.model.setHover(hoverOpens)
    }
    @objc func toggleLogin() {
        do { if SMAppService.mainApp.status == .enabled { try SMAppService.mainApp.unregister() } else { try SMAppService.mainApp.register() } }
        catch { let alert = NSAlert(); alert.messageText = "Login item could not be updated"; alert.informativeText = error.localizedDescription; alert.runModal() }
    }
    @objc func openSession(_ sender: NSMenuItem) {
        if let id = sender.representedObject as? Int { backend.send(["type": "open", "id": id]) }
        expand(true, keyboard: true)
    }
    @objc func quit() { NSApp.terminate(nil) }
    func handle(_ m: [String: Any]) {
        switch m["type"] as? String {
        case "ready":
            // Not the backend's: it was asked once at launch, and the page got the latest
            // state from its Office.
            // A page made again finds the browsers where they are.
            for b in browsers.states() { office.deliver(b); dashboardOffice?.deliver(b) }
            if smoke { DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in self?.checkSmoke() } }
        case "settings": if !smoke { showSettings() }
        case "setup":
            // A tool the office greyed out: its page, with the one-click button.
            if let id = m["tool"] as? String { if !smoke { presentSettings(.tool(id)) } }
        case "fold": expand(false)
        // The full-screen button: from the notch, the office in a big window, with what
        // was open; in the window, full screen and back.
        case "window":
            guard !smoke else { return }
            if m["dashboard"] as? Bool == true { dashboard?.toggleFullScreen(nil); return }
            expand(false, restoreFocus: false)
            var restore: [String: Any] = ["type": "restore"]
            if let open = m["open"] as? [String: Any] { restore.merge(open) { $1 } }
            openDashboard(then: restore)
        // Bigger on the agent's desktop: in a window of its own, and Hover out of the way
        // (the notch folds, Hover's window closes, freeing its page) until that window closes.
        case "spaceWindow":
            guard !smoke, let id = m["space"] as? String, let session = (m["id"] as? NSNumber)?.intValue else { return }
            let fromDashboard = m["dashboard"] as? Bool == true
            guard let web = fromDashboard ? dashboardOffice?.web : office.web else { return }
            if m["focus"] as? Bool == true { spaceViewers.popOut(id, url: nil, title: "", session: session, from: nil); return }
            var from: CGRect?
            if let r = m["rect"] as? [String: Any], let x = (r["x"] as? NSNumber)?.doubleValue, let y = (r["y"] as? NSNumber)?.doubleValue,
               let w = (r["w"] as? NSNumber)?.doubleValue, let h = (r["h"] as? NSNumber)?.doubleValue, let win = web.window {
                let k = (r["vw"] as? NSNumber).map { web.bounds.width / CGFloat(max(1, $0.doubleValue)) } ?? 1
                let local = CGRect(x: x * k, y: y * k, width: w * k, height: h * k)
                let flipped = web.isFlipped ? local : CGRect(x: local.minX, y: web.bounds.height - local.maxY, width: local.width, height: local.height)
                from = win.convertToScreen(web.convert(flipped, to: nil))
            }
            spaceViewers.popOut(id, url: m["url"] as? String, title: m["title"] as? String ?? "Agent", session: session, from: from)
            let note: [String: Any] = ["type": "spaceWindowed", "space": id, "on": true]
            office.deliver(note); dashboardOffice?.deliver(note)
            if fromDashboard { dashboard?.close() } else { expand(false, restoreFocus: false) }
        // The agent's own desktop (a Cua Space): its viewer over the Screen panel.
        case "spaceOverlay":
            guard let id = m["space"] as? String else { return }
            let web = m["dashboard"] as? Bool == true ? dashboardOffice?.web : office.web
            guard let web else { return }
            var rect: CGRect?
            if let r = m["rect"] as? [String: Any], let x = (r["x"] as? NSNumber)?.doubleValue, let y = (r["y"] as? NSNumber)?.doubleValue,
               let w = (r["w"] as? NSNumber)?.doubleValue, let h = (r["h"] as? NSNumber)?.doubleValue {
                let k = (r["vw"] as? NSNumber).map { web.bounds.width / CGFloat(max(1, $0.doubleValue)) } ?? 1
                rect = CGRect(x: x * k, y: y * k, width: w * k, height: h * k)
            }
            spaceViewers.show(id, url: m["url"] as? String ?? "", rect: smoke ? nil : rect, in: web)
        case "pickFolder":
            guard !smoke else { return }
            let picker = NSOpenPanel(); picker.canChooseDirectories = true; picker.canChooseFiles = false; picker.allowsMultipleSelection = false; picker.title = "Choose the folder the agent works in"
            if let folder = m["folder"] as? String { picker.directoryURL = URL(fileURLWithPath: folder) }
            if picker.runModal() == .OK, let url = picker.url { office.deliver(["type": "folder", "text": url.path]); dashboardOffice?.deliver(["type": "folder", "text": url.path]) }
        case "link":
            if !smoke, let value = m["url"] as? String, let url = URL(string: value), ["http", "https"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) }
        // The desk's screen panel: the desktop, or the screen live while an agent tests.
        case "screen":
            if smoke { office.deliver(["type": "screen", "live": false, "access": false]); return }
            screen.ask(on: m["on"] as? Bool ?? false, live: m["live"] as? Bool ?? false, apps: m["apps"] as? [String: Any])
        case "screenAccess": if !smoke { screen.requestAccess() }
        // Control on the agent's desktop: the user's click or key, to the agent's own app,
        // in the background through Cua Driver. Never anywhere else.
        case "screenInput":
            guard !smoke else { return }
            let apps = ScreenFeed.Apps(m["apps"] as? [String: Any])
            let reply: (String?) -> Void = { error in self.office.deliver(["type": "screenInput", "error": error ?? NSNull()]); self.dashboardOffice?.deliver(["type": "screenInput", "error": error ?? NSNull()]) }
            guard let exe = ScreenControl.exe() else { reply("Install Cua Driver (Settings → Computer Use) to control the agent’s desktop."); return }
            let display = CGDisplayBounds(CGMainDisplayID()), scale = NSScreen.screens.first?.backingScaleFactor ?? 2
            guard let call = ScreenControl.call(m, apps: apps, display: display, scale: scale, targets: ScreenControl.targets(apps)) else {
                if m["kind"] as? String == "click" { reply("That isn’t one of the agent’s apps.") }
                return
            }
            ScreenControl.send(call.tool, call.args, exe: exe) { error in if let error { reply(error) } }
        // The desk's Browser panel: where the session's browser shows, and the user's
        // address, back and reload.
        case "browserView":
            guard let id = (m["id"] as? NSNumber)?.intValue else { return }
            let web = m["dashboard"] as? Bool == true ? dashboardOffice?.web : office.web
            guard let web else { return }
            var rect: CGRect?
            if let r = m["rect"] as? [String: Any], let x = (r["x"] as? NSNumber)?.doubleValue, let y = (r["y"] as? NSNumber)?.doubleValue,
               let w = (r["w"] as? NSNumber)?.doubleValue, let h = (r["h"] as? NSNumber)?.doubleValue {
                // CSS pixels to the web view's points, whatever the page's zoom.
                let k = (r["vw"] as? NSNumber).map { web.bounds.width / CGFloat(max(1, $0.doubleValue)) } ?? 1
                rect = CGRect(x: x * k, y: y * k, width: w * k, height: h * k)
            }
            browsers.view(id, rect: smoke ? nil : rect, in: web)
        case "browserGo":
            if let id = (m["id"] as? NSNumber)?.intValue, let url = m["url"] as? String, !smoke { browsers.go(id, url) }
        case "browserNav":
            if let id = (m["id"] as? NSNumber)?.intValue { browsers.nav(id, m["what"] as? String ?? "reload") }
        case "webError":
            writeBestEffort(FileHandle.standardError, Data("Office JavaScript error: \(m["text"] ?? "unknown")\n".utf8))
            if smoke { finishSmoke(false, "Office JavaScript error") }
        default: backend.send(m)
        }
    }
    func receive(_ m: [String: Any]) {
        switch m["type"] as? String {
        case "initialized": settings.model.request(["type": "getSettings"])
        case "state":
            guard let full = whole(m) else { return }
            let delta = m["delta"] as? Bool == true ? m : nil
            latest = full
            let m = full
            let ids = Set((m["sessions"] as? [[String: Any]] ?? []).compactMap { ($0["id"] as? NSNumber)?.intValue })
            browsers.keep(ids)
            spaceViewers.keep(Set((m["sessions"] as? [[String: Any]] ?? []).compactMap { ($0["space"] as? [String: Any])?["name"] as? String }))
            office.deliver(m, delta: delta); dashboardOffice?.deliver(m, delta: delta)
            settings.model.receiveState(m)
            voice?.state = m
            updateIsland()
        case "preferences":
            receivePreferences(m)
        case "computerUse":
            settings.model.receiveComputerUse(m)
        case "spaces":
            settings.model.receiveSpaces(m)
        // An agent's call to Hover's browser (BrowserTool in the backend).
        case "browser": browsers.handle(m)
        case "quotas":
            var values: [String: QuotaValue] = [:]
            for (id, q) in m["values"] as? [String: [String: Any]] ?? [:] {
                values[id] = QuotaValue(ok: q["ok"] as? Bool ?? false, used: (q["used"] as? NSNumber)?.doubleValue, detail: q["detail"] as? String ?? "")
            }
            menuBar?.quotas = values; menuBar?.reading = false
            settings.model.quotas = values
        case "ended":
            ended = (m["tool"] as? String ?? "kiro", m["task"] as? String ?? "", m["ok"] as? Bool ?? false, Date().addingTimeInterval(6))
            updateIsland()
            if !smoke && UserDefaults.standard.bool(forKey: "notifications") {
                let content = UNMutableNotificationContent(); content.title = m["title"] as? String ?? "Agent finished"; content.body = m["text"] as? String ?? ""; content.sound = .default
                UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil), withCompletionHandler: nil)
            }
        case "readClaudeCredentials":
            // Only requested after the user opts into the Claude usage reader.
            // Test runs never access any real Keychain entry.
            if isolated { backend.send(["type": "claudeCredentials"]); break }
            DispatchQueue.global(qos: .utility).async { [weak self] in
                let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "Claude Code-credentials", kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
                var item: CFTypeRef?
                let status = SecItemCopyMatching(query as CFDictionary, &item)
                let json = status == errSecSuccess ? (item as? Data).flatMap { String(data: $0, encoding: .utf8) } : nil
                DispatchQueue.main.async {
                    var reply: [String: Any] = ["type": "claudeCredentials"]
                    if let json { reply["json"] = json }
                    self?.backend.send(reply)
                }
            }
        case "toast":
            // A voice task the backend turned down says so on the voice card.
            if voice?.backendToast(m["text"] as? String ?? "") != true { office.deliver(m); dashboardOffice?.deliver(m) }
        // The checks Hover watched for a task finished (internal/backend/checks.go): a system
        // notification when they are switched on, and the office's toast.
        case "notify":
            if !smoke && UserDefaults.standard.bool(forKey: "notifications") {
                let content = UNMutableNotificationContent(); content.title = m["title"] as? String ?? "Hover"; content.body = m["text"] as? String ?? ""; content.sound = .default
                UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil), withCompletionHandler: nil)
            }
            office.deliver(m); dashboardOffice?.deliver(m)
        // An agent's hover_show: the desk's tab, kept until the page is there to open it.
        case "show": office.later(m); dashboardOffice?.later(m)
        case "backendFailure": fatal(m["text"] as? String ?? "Backend stopped")
        default: office.deliver(m); dashboardOffice?.deliver(m)
        }
    }
    /// The state whole, from one the backend sent with what didn't change left out
    /// (sentState in internal/backend/delta.go) and the state before. nil when it doesn't
    /// build on the state Hover has: a whole one is asked for, and comes next.
    func whole(_ m: [String: Any]) -> [String: Any]? {
        guard m["delta"] as? Bool == true else { askedFull = false; return m }
        guard !askedFull else { return nil }
        let ask: () -> [String: Any]? = { [weak self] in self?.askedFull = true; self?.backend.send(["type": "fullState"]); return nil }
        guard let base = latest, let seq = (base["seq"] as? NSNumber)?.intValue, (m["base"] as? NSNumber)?.intValue == seq else { return ask() }
        var full = m; full["delta"] = nil; full["base"] = nil
        if full["history"] == nil { full["history"] = base["history"] }
        var before: [Int: [Any]] = [:]
        for s in base["sessions"] as? [[String: Any]] ?? [] { if let id = (s["id"] as? NSNumber)?.intValue { before[id] = s["turns"] as? [Any] ?? [] } }
        var sessions: [[String: Any]] = []
        for var s in m["sessions"] as? [[String: Any]] ?? [] {
            if let from = (s["turnsFrom"] as? NSNumber)?.intValue {
                guard let id = (s["id"] as? NSNumber)?.intValue, let old = before[id], from >= 0, old.count >= from else { return ask() }
                s["turns"] = Array(old.prefix(from)) + (s["turns"] as? [Any] ?? [])
                s["turnsFrom"] = nil
            }
            sessions.append(s)
        }
        full["sessions"] = sessions
        return full
    }
    func validateLocalFiles() throws {
        guard let root = sandboxRoot else { throw HostError(message: "Missing sandbox") }
        let base = URL(fileURLWithPath: root).appendingPathComponent("local-files")
        try FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        let outside = URL(fileURLWithPath: root).appendingPathComponent("outside.png")
        try Data([1, 2, 3]).write(to: outside)
        try Data([4, 5, 6]).write(to: base.appendingPathComponent("inside.png"))
        let link = base.appendingPathComponent("escape.png")
        if !FileManager.default.fileExists(atPath: link.path) { try FileManager.default.createSymbolicLink(at: link, withDestinationURL: outside) }
        office.files.folders["fixture"] = base
        _ = try office.files.resolve(URL(string: "hover://files/fixture/inside.png")!)
        for path in ["escape.png", "%2e%2e/outside.png", "secret.txt"] {
            do { _ = try office.files.resolve(URL(string: "hover://files/fixture/" + path)!); throw HostError(message: "Local image boundary failed: " + path) }
            catch let error as HostError { if error.message.hasPrefix("Local image boundary failed") { throw error } }
        }
    }
    func checkSmoke() {
#if HOVER_SETTINGS_TESTS
        do { try checkSettingsInteractions() }
        catch { finishSmoke(false, error.localizedDescription); return }
#endif
        office.web.evaluateJavaScript("JSON.stringify({host:!!window.hoverHost,canvas:!!document.querySelector('canvas'),tools:document.querySelectorAll('#fab [data-tool]').length,body:document.body.className})") { [weak self] value, error in
            guard let self else { return }
            guard error == nil, let result = value as? String, result.contains("\"canvas\":true"), self.latest != nil else { self.finishSmoke(false, "Office bridge or canvas did not load: \(String(describing: error))"); return }
            let config = WKSnapshotConfiguration()
            self.office.web.takeSnapshot(with: config) { image, error in
                guard let image, let tiff = image.tiffRepresentation, let bitmap = NSBitmapImageRep(data: tiff), let png = bitmap.representation(using: .png, properties: [:]), let root = sandboxRoot else { self.finishSmoke(false, "Office snapshot failed: \(String(describing: error))"); return }
                do { try png.write(to: URL(fileURLWithPath: root).appendingPathComponent("office-smoke.png")); self.finishSmoke(true, result) }
                catch { self.finishSmoke(false, error.localizedDescription) }
            }
        }
    }
    func finishSmoke(_ success: Bool, _ text: String) {
        guard !smokeFinished else { return }; smokeFinished = true
        if let root = sandboxRoot { try? JSONSerialization.data(withJSONObject: ["success": success, "detail": text]).write(to: URL(fileURLWithPath: root).appendingPathComponent("smoke-result.json")) }
        writeBestEffort(FileHandle.standardError, Data("Smoke \(success ? "passed" : "failed"): \(text)\n".utf8)); NSApp.terminate(nil)
    }
    func fatal(_ text: String) {
        if smoke { finishSmoke(false, text); return }
        let alert = NSAlert(); alert.messageText = "Hover could not start"; alert.informativeText = text; alert.runModal(); NSApp.terminate(nil)
    }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool { if !smoke { showDashboard() }; return false }
    /// The projects' desktops are turned off as Hover quits, by a cua of their own that
    /// outlives Hover (a VM takes a while to stop), so none is left holding memory.
    func stopSpaces() {
        guard !smoke, let cua = ["\(NSHomeDirectory())/.local/bin/cua", "/usr/local/bin/cua", "/opt/homebrew/bin/cua"].first(where: { FileManager.default.isExecutableFile(atPath: $0) }) else { return }
        let names = Set((latest?["sessions"] as? [[String: Any]] ?? []).compactMap { ($0["space"] as? [String: Any]).flatMap { $0["phase"] as? String == "ready" ? $0["name"] as? String : nil } })
        for n in names {
            let p = Process(); p.executableURL = URL(fileURLWithPath: cua); p.arguments = ["spaces", "stop", "local:" + n]
            var env = ProcessInfo.processInfo.environment; env["CUA_TELEMETRY"] = "0"; p.environment = env
            p.standardInput = FileHandle.nullDevice; p.standardOutput = FileHandle.nullDevice; p.standardError = FileHandle.nullDevice
            try? p.run()
        }
    }
    func applicationWillTerminate(_ note: Notification) { stopSpaces(); poll?.invalidate(); clock?.invalidate(); if let hotKey { UnregisterEventHotKey(hotKey) }; if let voiceKey { UnregisterEventHotKey(voiceKey) }; holdEscape(false); voice?.cancel(); backend.stop() }
}

// A write to a closed pipe (the backend's stdin, or this process's stderr while a
// task is logging) delivers SIGPIPE. The default action kills the app before any
// catch can run. The guardian already ignores it.
_ = Darwin.signal(SIGPIPE, SIG_IGN)

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let delegate = App(); app.delegate = delegate
app.run()
