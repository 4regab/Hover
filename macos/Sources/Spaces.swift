import AppKit
import WebKit

/// The agents' own desktops (Cua Spaces) on a Mac: each session's live viewer laid over
/// its Screen panel, and an app or files dragged onto the notch sent to a desktop.

/// Cua's own HTML5 viewer for a Space (it refuses to be framed, so it can't live in the
/// office page): one web view per project's desktop (its agents share it), laid over the
/// Screen panel's box while it
/// shows, and given back to no window otherwise. It is interactive: a click or key in
/// it is the user stepping into the agent's desktop, never their own screen. Its own
/// non-persistent store; it may load only from the Space's viewer address.
final class SpaceViewers: NSObject, WKNavigationDelegate, WKUIDelegate, NSWindowDelegate {
    private var views: [String: (web: WKWebView, url: String)] = [:]
    /// Desktops open in a window of their own (Bigger), and the session each was opened from.
    private var windows: [String: (window: NSWindow, session: Int)] = [:]
    /// A desktop's own window closed: Hover opens in a window, back on that desk's Screen panel.
    var windowClosed: ((String, Int) -> Void)?
    /// The viewers whose page has loaded: until then the office shows its boot view under it.
    private var loadedIds: Set<String> = []
    /// A viewer's page has loaded (true), or the viewer was let go (false).
    var loaded: ((String, Bool) -> Void)?
    /// How long a viewer that isn't shown keeps streaming before it is let go. A live
    /// desktop's viewer is a web process of its own decoding video; opened again later it
    /// connects anew on the same link, in a second or two.
    static let linger: TimeInterval = 60
    private var releases: [String: DispatchWorkItem] = [:]

    private func detached(_ id: String) {
        releases[id]?.cancel()
        let work = DispatchWorkItem { [weak self] in
            MainActor.assumeIsolated {
                guard let self, let v = self.views[id], v.web.superview == nil else { return }
                self.release(id)
            }
        }
        releases[id] = work
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.linger, execute: work)
    }
    private func release(_ id: String) {
        releases[id]?.cancel(); releases[id] = nil
        if let w = windows.removeValue(forKey: id) { w.window.delegate = nil; w.window.close() }
        views[id]?.web.removeFromSuperview(); views[id] = nil
        if loadedIds.remove(id) != nil { loaded?(id, false) }
    }

    func show(_ id: String, url: String, rect: CGRect?, in office: WKWebView) {
        MainActor.assumeIsolated {
            for (k, v) in views where k != id && v.web.superview === office { v.web.removeFromSuperview(); detached(k) }
            // In its own window: the office never takes it back from there.
            if windows[id] != nil { return }
            guard let rect, rect.width > 40, rect.height > 40, let u = URL(string: url), ["http", "https"].contains(u.scheme ?? "") else {
                if views[id]?.web.superview != nil { views[id]?.web.removeFromSuperview(); detached(id) }
                return
            }
            releases[id]?.cancel(); releases[id] = nil
            let web = view(id, url: url)
            if web.superview !== office {
                web.removeFromSuperview(); office.addSubview(web)
                // Shown again, already loaded: the office can drop its boot view at once.
                if loadedIds.contains(id) { loaded?(id, true) }
            }
            let y = office.isFlipped ? rect.minY : office.bounds.height - rect.maxY
            web.frame = CGRect(x: rect.minX, y: y, width: rect.width, height: rect.height).integral
        }
    }

    /// The desktop's web view, made (and loaded) when there is none for this link.
    private func view(_ id: String, url: String) -> WKWebView {
        MainActor.assumeIsolated {
            var v = views[id]
            if v == nil || v!.url != url, let u = URL(string: url) {
                if v != nil { release(id) }
                let config = WKWebViewConfiguration()
                config.websiteDataStore = .nonPersistent()
                config.mediaTypesRequiringUserActionForPlayback = []
                // A live desktop: never throttled for Hover not being the active app.
                config.preferences.inactiveSchedulingPolicy = .none
                let web = WKWebView(frame: .zero, configuration: config)
                web.navigationDelegate = self; web.uiDelegate = self
                web.setValue(false, forKey: "drawsBackground")
                web.load(URLRequest(url: u))
                v = (web, url); views[id] = v
            }
            return v!.web
        }
    }

    /// Bigger: the desktop in a window of its own, grown out of the panel's box (`from`, in
    /// screen points) to most of the screen. The live view is moved there, not made again,
    /// so the stream goes on. Asked again while it is open, its window comes to the front.
    func popOut(_ id: String, url: String?, title: String, session: Int, from: CGRect?) {
        MainActor.assumeIsolated {
            if let w = windows[id] { NSApp.activate(ignoringOtherApps: true); w.window.makeKeyAndOrderFront(nil); return }
            guard let url = url ?? views[id]?.url, URL(string: url) != nil else { return }
            releases[id]?.cancel(); releases[id] = nil
            let web = view(id, url: url)
            web.removeFromSuperview()
            let screen = NSScreen.main ?? NSScreen.screens.first
            let area = screen?.visibleFrame ?? CGRect(x: 0, y: 0, width: 1440, height: 900)
            // The VM's screen is 16:10ish; the window keeps the box's shape, as large as fits.
            let aspect = from.map { $0.width / max(1, $0.height) } ?? 1.54
            var size = CGSize(width: min(area.width * 0.9, 1600), height: 0)
            size.height = size.width / aspect
            if size.height > area.height * 0.9 { size.height = area.height * 0.9; size.width = size.height * aspect }
            let target = CGRect(x: area.midX - size.width / 2, y: area.midY - size.height / 2, width: size.width, height: size.height)
            let w = NSWindow(contentRect: from ?? target, styleMask: [.titled, .closable, .resizable, .miniaturizable, .fullSizeContentView], backing: .buffered, defer: false)
            w.title = "\(title) — Cua Space"; w.titlebarAppearsTransparent = true; w.isReleasedWhenClosed = false
            w.backgroundColor = .black; w.collectionBehavior.insert(.fullScreenPrimary); w.contentMinSize = CGSize(width: 480, height: 320)
            w.contentAspectRatio = CGSize(width: aspect, height: 1)
            w.delegate = self
            web.frame = CGRect(origin: .zero, size: w.contentLayoutRect.size); web.autoresizingMask = [.width, .height]
            w.contentView = web
            windows[id] = (w, session)
            NSApp.activate(ignoringOtherApps: true)
            w.makeKeyAndOrderFront(nil)
            // Out of the panel and up to its size: the window server animates the frame.
            if from != nil { w.setFrame(w.frameRect(forContentRect: target), display: true, animate: true) }
            w.makeFirstResponder(web)
            if loadedIds.contains(id) { loaded?(id, true) }
        }
    }

    func isWindowed(_ id: String) -> Bool { windows[id] != nil }

    func windowWillClose(_ notification: Notification) {
        MainActor.assumeIsolated {
            guard let closing = notification.object as? NSWindow, let id = windows.first(where: { $0.value.window === closing })?.key, let w = windows.removeValue(forKey: id) else { return }
            if let web = views[id]?.web { web.removeFromSuperview(); web.autoresizingMask = []; detached(id) }
            windowClosed?(id, w.session)
        }
    }

    func detach(from office: WKWebView) { MainActor.assumeIsolated { for (k, v) in views where v.web.superview === office { v.web.removeFromSuperview(); detached(k) } } }
    func keep(_ ids: Set<String>) { MainActor.assumeIsolated { for k in views.keys where !ids.contains(k) { release(k) } } }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        MainActor.assumeIsolated {
            guard let id = views.first(where: { $0.value.web === webView })?.key else { return }
            loadedIds.insert(id); loaded?(id, true)
        }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        MainActor.assumeIsolated {
            guard let id = views.first(where: { $0.value.web === webView })?.key else { return }
            if loadedIds.remove(id) != nil { loaded?(id, false) }
            webView.reload()
        }
    }

    // The viewer stays on its own address; links out go to the user's browser.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let here = views.values.first { $0.web === webView }.flatMap { URL(string: $0.url) }
        let to = action.request.url
        if action.targetFrame?.isMainFrame != false, let to, let here, to.host != here.host || to.port != here.port {
            if ["http", "https"].contains(to.scheme ?? ""), action.navigationType == .linkActivated { NSWorkspace.shared.open(to) }
            decisionHandler(.cancel); return
        }
        decisionHandler(.allow)
    }
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        // The viewer's microphone uplink is never wanted here.
        decisionHandler(.deny)
    }
}

/// An app's window dragged onto the notch, or files and apps dragged from Finder or the
/// Dock: the notch opens on the projects' desktops and a drop sends it to one, as Cua's
/// own notch does. It is polled, not hooked: a window dragged by its title bar is moved
/// by the window server itself, and no app (nor an event monitor) sees those drags. So
/// while the left button is held (pressedMouseButtons, no permission needed) it watches
/// the window that was under the pointer move (CGWindowList, its bounds only), and the
/// drag pasteboard for files; the drop is the button coming up over the notch.
final class TeleportDrag {
    struct Drag { var app: String; var bundle: String?; var path: String?; var files: [URL]; var pid: pid_t? }
    /// "start", "over", "drop" or "cancel", where the pointer is (screen points), and what.
    var phase: ((String, CGPoint, Drag) -> Void)?
    /// Whether a point is close enough to the notch to start.
    var near: ((CGPoint) -> Bool)?
    private var held = false, active = false, pasteboard = 0
    private var candidate: (id: CGWindowID, pid: pid_t, frame: CGRect)?
    private var drag: Drag?, lastSent = CGPoint(x: -1, y: -1), lastAt = Date.distantPast, lastPoint = CGPoint.zero
    /// The window under a point and a window's bounds now (CGWindowList; swapped in tests).
    var windowAt: (CGPoint) -> (id: CGWindowID, pid: pid_t, frame: CGRect)? = TeleportDrag.window(at:)
    var frameOf: (CGWindowID) -> CGRect? = TeleportDrag.frame(of:)
    var appOf: (pid_t) -> (name: String?, bundle: String?, path: String?) = { let a = NSRunningApplication(processIdentifier: $0); return (a?.localizedName, a?.bundleIdentifier, a?.bundleURL?.path) }

    /// Called with the pointer every poll (and on pointer events), cheap when idle.
    func poll(_ p: CGPoint, buttons: Int) {
        let down = buttons & 1 != 0
        if down && !held { pressed(p) }
        held = down
        if down { moved(p) } else if active || drag != nil { released() }
    }

    /// The drop view took a Finder drop: the drag is over.
    func finishedByDropView() { active = false; drag = nil; candidate = nil }
    var dragging: Bool { active }

    private func pressed(_ p: CGPoint) {
        pasteboard = NSPasteboard(name: .drag).changeCount
        drag = nil; active = false
        candidate = windowAt(p)
    }

    private func moved(_ p: CGPoint) {
        lastPoint = p
        if drag == nil {
            if let c = candidate, let now = frameOf(c.id), now.size == c.frame.size, abs(now.minX - c.frame.minX) + abs(now.minY - c.frame.minY) > 6 {
                // The window itself moves with the pointer: a window drag.
                let app = appOf(c.pid)
                drag = Drag(app: app.name ?? "the app", bundle: app.bundle, path: app.path, files: [], pid: c.pid)
            } else if NSPasteboard(name: .drag).changeCount != pasteboard {
                pasteboard = NSPasteboard(name: .drag).changeCount
                if let urls = NSPasteboard(name: .drag).readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL], !urls.isEmpty {
                    // Files, or an app from Finder or the Dock.
                    let apps = urls.filter { $0.pathExtension == "app" }
                    let bundle = apps.count == 1 && urls.count == 1 ? Bundle(url: apps[0])?.bundleIdentifier : nil
                    drag = Drag(app: bundle != nil ? apps[0].deletingPathExtension().lastPathComponent : urls.count == 1 ? urls[0].lastPathComponent : "\(urls.count) items", bundle: bundle, path: bundle != nil ? apps[0].path : nil, files: bundle == nil ? urls : [], pid: nil)
                }
            }
        }
        guard let d = drag else { return }
        if !active { if near?(p) == true { active = true; send("start", p, d) }; return }
        // Followed at up to 30 a second, and only when it moved.
        if Date().timeIntervalSince(lastAt) >= 0.033 && hypot(p.x - lastSent.x, p.y - lastSent.y) >= 2 { send("over", p, d) }
    }

    private func released() {
        defer { drag = nil; active = false; candidate = nil }
        guard active, let d = drag else { return }
        send("drop", lastPoint, d)
    }

    private func send(_ name: String, _ p: CGPoint, _ d: Drag) { lastSent = p; lastAt = Date(); phase?(name, p, d) }

    /// The top ordinary window of another app under a point (screen points, bottom left).
    static func window(at p: CGPoint) -> (id: CGWindowID, pid: pid_t, frame: CGRect)? {
        let top = (NSScreen.screens.first?.frame.maxY ?? 0) - p.y
        let me = ProcessInfo.processInfo.processIdentifier
        guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return nil }
        for w in list {
            guard (w[kCGWindowLayer as String] as? Int) == 0, let pid = w[kCGWindowOwnerPID as String] as? pid_t, pid != me,
                  let b = w[kCGWindowBounds as String] as? [String: Any], let f = CGRect(dictionaryRepresentation: b as CFDictionary),
                  let id = w[kCGWindowNumber as String] as? CGWindowID, f.contains(CGPoint(x: p.x, y: top)) else { continue }
            // Only an ordinary app's window: background helpers keep invisible overlays
            // over the whole screen (Cua Driver's agent cursor is one), which never move.
            guard isApp(pid), (w[kCGWindowAlpha as String] as? Double ?? 1) > 0.05 else { continue }
            return (id, pid, f)
        }
        return nil
    }
    static func isApp(_ pid: pid_t) -> Bool { NSRunningApplication(processIdentifier: pid)?.activationPolicy == .regular }
    static func frame(of id: CGWindowID) -> CGRect? {
        guard let w = (CGWindowListCopyWindowInfo([.optionIncludingWindow], id) as? [[String: Any]])?.first, let b = w[kCGWindowBounds as String] as? [String: Any] else { return nil }
        return CGRect(dictionaryRepresentation: b as CFDictionary)
    }
}

/// Over the open notch while files or an app are dragged from Finder or the Dock: it
/// takes the drop (the office's web view would take the files itself otherwise). Shown
/// only during such a drag, so it never takes a click.
final class NotchDropView: NSView {
    var dropped: ((CGPoint, [URL]) -> Void)?
    var hovering: ((CGPoint) -> Void)?
    override init(frame: NSRect) { super.init(frame: frame); registerForDraggedTypes([.fileURL]); isHidden = true }
    required init?(coder: NSCoder) { nil }
    override func draggingExited(_ sender: NSDraggingInfo?) { exited?() }
    var exited: (() -> Void)?
    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation { hovering?(NSEvent.mouseLocation); return .copy }
    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation { hovering?(NSEvent.mouseLocation); return .copy }
    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        let urls = sender.draggingPasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
        dropped?(NSEvent.mouseLocation, urls); return !urls.isEmpty
    }
}
