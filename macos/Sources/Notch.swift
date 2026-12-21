import AppKit
import QuartzCore

// The notch, Notchy-style: an always-on panel over the MacBook's camera housing.
// One window, sized for the open office, never resizes (resizing a WKWebView every
// frame re-lays out the office). A CAShapeLayer mask grows from the hardware notch's
// own outline to the island and to the office with a spring, as the Windows notch
// animates its one Openness value. Everything outside the mask ignores the mouse, so
// the menu bar under the window keeps working.

extension NSScreen {
    var displayID: CGDirectDisplayID { deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID ?? 0 }
    /// The built-in display (the one with the notch), else the menu-bar screen. Notchy's choice.
    static var notchScreen: NSScreen? {
        screens.first { CGDisplayIsBuiltin($0.displayID) != 0 && $0.safeAreaInsets.top > 0 } ?? screens.first ?? main
    }
}

struct NotchGeometry: Equatable {
    var screen: CGRect
    var hasNotch: Bool
    var notchWidth: CGFloat, notchHeight: CGFloat
    var open: CGSize

    static func current(for screen: NSScreen?) -> NotchGeometry {
        guard let screen else { return NotchGeometry(screen: CGRect(x: 0, y: 0, width: 1440, height: 900), hasNotch: false, notchWidth: 180, notchHeight: 24, open: CGSize(width: 1120, height: 464)) }
        var width: CGFloat = 180, height = screen.frame.maxY - screen.visibleFrame.maxY
        var notch = false
        if let left = screen.auxiliaryTopLeftArea, let right = screen.auxiliaryTopRightArea, screen.safeAreaInsets.top > 0 {
            // The notch is the gap between the two strips of menu bar either side of it.
            width = right.minX - left.maxX
            height = screen.safeAreaInsets.top
            notch = width > 40
        }
        height = max(height, 24)
        let work = screen.visibleFrame
        // Windows' Default office size (1120 × 440) plus the strip beside the notch.
        let open = CGSize(width: min(1120, work.width - 24), height: min(440 + height, work.height - 24 + height))
        return NotchGeometry(screen: screen.frame, hasNotch: notch, notchWidth: width, notchHeight: height, open: open)
    }
}

/// What the closed notch shows, from the office's state.
struct Island: Equatable {
    enum Kind: Equatable { case idle, working, waiting, ended(ok: Bool) }
    var kind: Kind = .idle
    var tools: [String] = []
    var text = ""
    var line = ""
    var sessionId: Int?
    var askId: String?
    var canAllow = true
    var danger = false
}

/// The mask's outline: the body's width and height hanging from the top edge,
/// concave "ears" where it meets the bezel, and round bottom corners.
struct Outline: Equatable {
    var width: CGFloat, height: CGFloat, ear: CGFloat, radius: CGFloat
    var values: [CGFloat] { [width, height, ear, radius] }
    /// The widest the shape gets, ears included.
    var span: CGFloat { width + 2 * ear }
    init(width: CGFloat, height: CGFloat, ear: CGFloat, radius: CGFloat) { self.width = width; self.height = height; self.ear = ear; self.radius = radius }
    init(_ v: [CGFloat]) { self.init(width: v[0], height: v[1], ear: v[2], radius: v[3]) }

    func path(centerX: CGFloat, top: CGFloat) -> CGPath {
        let p = CGMutablePath()
        let w = max(width, 1), h = max(height, 1)
        let left = centerX - w / 2, right = centerX + w / 2, bottom = top - h
        let ear = max(0, min(self.ear, h / 2)), r = max(0, min(radius, (h - ear), w / 2))
        p.move(to: CGPoint(x: left - ear, y: top))
        p.addQuadCurve(to: CGPoint(x: left, y: top - ear), control: CGPoint(x: left, y: top))
        p.addLine(to: CGPoint(x: left, y: bottom + r))
        p.addQuadCurve(to: CGPoint(x: left + r, y: bottom), control: CGPoint(x: left, y: bottom))
        p.addLine(to: CGPoint(x: right - r, y: bottom))
        p.addQuadCurve(to: CGPoint(x: right, y: bottom + r), control: CGPoint(x: right, y: bottom))
        p.addLine(to: CGPoint(x: right, y: top - ear))
        p.addQuadCurve(to: CGPoint(x: right + ear, y: top), control: CGPoint(x: right, y: top))
        p.closeSubpath()
        return p
    }
}

/// How much of the menu bar is free either side of the notch: up to the nearest status
/// item on the right (their windows' bounds, which need no permission) and the frontmost
/// app's last menu on the left (through Accessibility, only when Hover already has it;
/// otherwise the right side's room stands for both, as the island is symmetric).
enum MenuBarRoom {
    static func measure(screen: NSScreen?, notchWidth: CGFloat, skip: CGWindowID) -> CGFloat {
        guard let screen else { return .greatestFiniteMagnitude }
        let mid = screen.frame.midX, left = mid - notchWidth / 2, right = mid + notchWidth / 2
        let primary = NSScreen.screens.first?.frame.maxY ?? screen.frame.maxY
        let top = primary - screen.frame.maxY, band = max(24, screen.frame.maxY - screen.visibleFrame.maxY)
        var room = screen.frame.maxX - right
        let level = Int(CGWindowLevelForKey(.statusWindow))
        if let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] {
            for w in list {
                guard (w[kCGWindowLayer as String] as? Int) == level, (w[kCGWindowNumber as String] as? CGWindowID) != skip,
                      let b = w[kCGWindowBounds as String] as? [String: Any], let f = CGRect(dictionaryRepresentation: b as CFDictionary),
                      f.minY >= top - 1, f.maxY <= top + band + 2, f.width < 400, f.minX >= right - 2, f.maxX <= screen.frame.maxX + 1 else { continue }
                room = min(room, f.minX - right)
            }
        }
        if AXIsProcessTrusted(), let app = NSWorkspace.shared.menuBarOwningApplication {
            var bar: CFTypeRef?
            let ax = AXUIElementCreateApplication(app.processIdentifier)
            if AXUIElementCopyAttributeValue(ax, kAXMenuBarAttribute as CFString, &bar) == .success, let bar {
                var items: CFTypeRef?
                if AXUIElementCopyAttributeValue(bar as! AXUIElement, kAXChildrenAttribute as CFString, &items) == .success, let items = items as? [AXUIElement] {
                    var reach = screen.frame.minX
                    for item in items {
                        var pos: CFTypeRef?, size: CFTypeRef?
                        var p = CGPoint.zero, z = CGSize.zero
                        guard AXUIElementCopyAttributeValue(item, kAXPositionAttribute as CFString, &pos) == .success, AXUIElementCopyAttributeValue(item, kAXSizeAttribute as CFString, &size) == .success,
                              AXValueGetValue(pos as! AXValue, .cgPoint, &p), AXValueGetValue(size as! AXValue, .cgSize, &z), z.width > 0, p.x + z.width <= left + 1 else { continue }
                        reach = max(reach, p.x + z.width)
                    }
                    room = min(room, left - reach)
                }
            }
        }
        return max(0, room)
    }
}

final class NotchPanel: NSPanel {
    var expanded = false
    override var canBecomeKey: Bool { expanded }
    override var canBecomeMain: Bool { false }
}

final class Notch: NSObject {
    let window: NotchPanel
    private let root = NSView(), body = NSView(), mask = CAShapeLayer()
    let island = IslandView()
    private(set) var geometry: NotchGeometry
    private weak var web: NSView?
    private var current: [CGFloat] = [180, 32, 0, 10], velocity: [CGFloat] = [0, 0, 0, 0], target: [CGFloat] = [180, 32, 0, 10]
    private var link: CADisplayLink?, lastTime: CFTimeInterval = 0, bouncy = false
    private static let margin: CGFloat = 40

    var expanded: Bool { window.expanded }
    var hovered = false { didSet { if hovered != oldValue { if !hovered { charge(nil) } else { measureRoom() }; retarget() } } }
    /// The free menu bar either side of the notch (MenuBarRoom), less a little air.
    private(set) var room: CGFloat = .greatestFiniteMagnitude
    private var roomAt = Date.distantPast
    /// Measured again when the island needs it, at most once a second (or now, forced).
    func measureRoom(force: Bool = false) {
        guard force || Date().timeIntervalSince(roomAt) >= 1 else { return }
        roomAt = Date()
        let r = max(0, MenuBarRoom.measure(screen: window.screen ?? NSScreen.notchScreen, notchWidth: geometry.notchWidth, skip: CGWindowID(window.windowNumber)) - 8)
        if abs(r - room) > 0.5 { room = r; island.room = r; retarget() }
    }
    /// The line that fills along the bottom of the hovered notch until it opens by itself.
    private let charger = ChargeView()
    private var chargeStart: Date?
    var state = Island() {
        didSet {
            guard state != oldValue else { return }
            island.state = state
            if state.kind != .idle { measureRoom(force: oldValue.kind == .idle) }
            // A question that wasn't there: its card shows in full for cardFor, then shrinks.
            if state.kind == .waiting, state.askId != oldValue.askId || oldValue.kind != .waiting { showCard() }
            if state.kind != .waiting { cardTimer?.cancel(); cardTimer = nil; cardUntil = nil }
            retarget()
        }
    }
    /// How long a new question's card stays open over the menu bar before it shrinks.
    static let cardFor: TimeInterval = 6
    private var cardUntil: Date?, cardTimer: DispatchWorkItem?
    /// The question's card is open: new and in its first seconds, or the pointer on it.
    var cardShown: Bool { state.kind == .waiting && (hovered || (cardUntil.map { Date() < $0 } ?? false)) }
    private func showCard() {
        cardTimer?.cancel()
        cardUntil = Date().addingTimeInterval(Self.cardFor)
        let work = DispatchWorkItem { [weak self] in
            guard let self else { return }
            self.cardUntil = nil; self.cardTimer = nil
            self.retarget()
        }
        cardTimer = work
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.cardFor, execute: work)
    }

    init(screen: NSScreen?) {
        geometry = NotchGeometry.current(for: screen)
        window = NotchPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        super.init()
        window.isOpaque = false; window.backgroundColor = .clear; window.hasShadow = false
        // Above the menu bar (Notchy uses the same level), on every Space and over full-screen apps.
        window.level = .statusBar
        window.collectionBehavior = [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle]
        window.hidesOnDeactivate = false; window.isReleasedWhenClosed = false; window.animationBehavior = .none
        window.isMovable = false; window.ignoresMouseEvents = true; window.acceptsMouseMovedEvents = true
        root.wantsLayer = true
        body.wantsLayer = true; body.layer?.backgroundColor = NSColor.black.cgColor
        mask.fillColor = NSColor.black.cgColor
        body.layer?.mask = mask
        window.contentView = root
        root.addSubview(body)
        body.addSubview(island)
        body.addSubview(charger, positioned: .above, relativeTo: island)
        island.notch = self
        layout()
        target = rest().values; current = target
        apply()
        window.orderFrontRegardless()
    }

    /// The office's web view, shown under the strip beside the notch.
    func attach(_ view: NSView) {
        web = view
        view.isHidden = true
        body.addSubview(view, positioned: .below, relativeTo: island)
        layout()
    }

    func screenChanged(_ screen: NSScreen?) {
        let g = NotchGeometry.current(for: screen)
        guard g != geometry || window.frame.isEmpty else { return }
        geometry = g
        layout(); retarget(animated: false)
    }

    private func layout() {
        let g = geometry
        let size = CGSize(width: g.open.width + 2 * Self.margin, height: g.open.height + 24)
        window.setFrame(CGRect(x: g.screen.midX - size.width / 2, y: g.screen.maxY - size.height, width: size.width, height: size.height), display: false)
        root.frame = CGRect(origin: .zero, size: size)
        body.frame = root.bounds
        // The island draws only in the band the closed shapes can reach.
        let band = min(size.height, g.notchHeight + 64)
        island.frame = CGRect(x: 0, y: size.height - band, width: size.width, height: band)
        island.geometry = g
        web?.frame = CGRect(x: (size.width - g.open.width) / 2, y: size.height - g.open.height, width: g.open.width, height: g.open.height - g.notchHeight)
    }

    // MARK: Shapes

    private func rest() -> Outline {
        let g = geometry, w = g.notchWidth, h = g.notchHeight
        // Never wider than the free menu bar either side (ears included).
        let side = room.isFinite ? room : 10_000
        let fit = island.layout(room: side), wing = fit.wing
        island.fit = fit
        island.cardOpen = cardShown
        let grow = { (want: CGFloat, ear: CGFloat) in max(0, min(want, side - wing - ear)) }
        switch state.kind {
        case .waiting where cardShown:
            // A new question: the whole card, over the menu bar for a moment (as a Dynamic
            // Island alert), then it shrinks to fit the menu bar until the pointer rests on
            // the notch again.
            return Outline(width: max(w + 2 * min(wing, 170), min(island.cardWidth(), g.open.width)), height: h + 50, ear: 10, radius: 20)
        case .waiting:
            if fit.below { return Outline(width: w, height: h + 24, ear: min(6, side), radius: 13) }
            return Outline(width: w + 2 * wing, height: h, ear: min(6, max(0, side - wing)), radius: 10)
        case .working, .ended:
            if fit.below {
                // No room beside the notch: what the agents do hangs under the camera instead.
                let e = grow(hovered ? 10 : 0, 6)
                return Outline(width: w + 2 * e, height: h + (hovered ? 30 : 24), ear: min(hovered ? 10 : 6, side), radius: hovered ? 15 : 13)
            }
            let e = grow(hovered ? 10 : 0, hovered ? 10 : 6)
            return Outline(width: w + 2 * wing + 2 * e, height: h + (hovered ? 8 : 0), ear: min(hovered ? 10 : 6, max(0, side - wing - e)), radius: hovered ? 14 : 10)
        case .idle:
            // The hardware outline; hovered, it swells out of the camera housing (wider, a
            // little deeper, rounder), so the pointer is seen to have been noticed. It grows
            // sideways only as far as the menu bar is free, and down regardless.
            let e = grow(22, 10)
            return hovered ? Outline(width: w + 2 * e, height: h + 9 + (e < 12 ? 4 : 0), ear: min(10, side), radius: 15) : Outline(width: w, height: h, ear: g.hasNotch ? 4 : 0, radius: g.hasNotch ? 9 : h / 2)
        }
    }

    private func openOutline() -> Outline { Outline(width: geometry.open.width, height: geometry.open.height, ear: 14, radius: 26) }

    /// Fills the hovered notch's line from start over `duration`, the time until it opens by
    /// itself; nil empties it. One Core Animation animation, run by the window server: no
    /// timer and no redraw of the island while it fills.
    func charge(_ start: Date?, over duration: TimeInterval = 1) {
        guard start != chargeStart else { return }
        chargeStart = start
        let layer = charger.bar
        layer.removeAnimation(forKey: "fill")
        guard let start, !window.expanded else {
            let fade = CABasicAnimation(keyPath: "opacity"); fade.fromValue = layer.presentation()?.opacity ?? layer.opacity; fade.toValue = 0; fade.duration = 0.18
            layer.opacity = 0; layer.add(fade, forKey: "fade")
            return
        }
        // Where the hovered shape's bottom edge will be once its spring settles.
        let o = rest(), top = body.bounds.maxY, w = max(24, o.width - 2 * o.radius - 6)
        CATransaction.begin(); CATransaction.setDisableActions(true)
        charger.frame = CGRect(x: body.bounds.midX - w / 2, y: top - o.height + 3, width: w, height: 2.5)
        layer.frame = charger.bounds
        charger.tint(state.kind == .idle ? [] : state.tools)
        CATransaction.commit()
        let fill = CABasicAnimation(keyPath: "transform.scale.x")
        fill.fromValue = 0.02; fill.toValue = 1
        fill.duration = duration
        // Slow to start: a pointer only passing by sees almost nothing.
        fill.timingFunction = CAMediaTimingFunction(controlPoints: 0.55, 0, 0.35, 1)
        fill.beginTime = layer.convertTime(CACurrentMediaTime(), from: nil) - max(0, Date().timeIntervalSince(start))
        fill.fillMode = .both; fill.isRemovedOnCompletion = false
        layer.removeAnimation(forKey: "fade")
        layer.opacity = 1
        layer.add(fill, forKey: "fill")
    }

    func setOpen(_ on: Bool, animated: Bool = true) {
        if on { charge(nil) }
        window.expanded = on
        if on { web?.isHidden = false }
        island.open = on
        retarget(animated: animated)
    }

    private func retarget(animated: Bool = true) {
        target = (window.expanded ? openOutline() : rest()).values
        // Opening, swelling under the pointer and a question's card overshoot a little;
        // folding doesn't.
        bouncy = window.expanded || hovered || cardShown
        if !animated { current = target; velocity = Array(repeating: 0, count: target.count); apply(); settle(); return }
        if link == nil {
            let l = root.displayLink(target: self, selector: #selector(step(_:)))
            l.add(to: .main, forMode: .common)
            link = l; lastTime = 0
        }
    }

    @objc private func step(_ l: CADisplayLink) {
        let now = l.timestamp
        let dt = lastTime == 0 ? 1.0 / 60 : min(1.0 / 30, max(1.0 / 240, now - lastTime))
        lastTime = now
        // A spring per value: a little bounce opening, none folding (the Dynamic Island feel).
        let k: CGFloat = bouncy ? 260 : 340, c: CGFloat = 2 * sqrt(k) * (bouncy ? 0.72 : 1.0)
        var moving = false
        for i in 0..<target.count {
            let a = -k * (current[i] - target[i]) - c * velocity[i]
            velocity[i] += a * CGFloat(dt); current[i] += velocity[i] * CGFloat(dt)
            if abs(current[i] - target[i]) > 0.3 || abs(velocity[i]) > 2 { moving = true }
        }
        if !moving { current = target; velocity = Array(repeating: 0, count: target.count) }
        apply()
        if !moving { link?.invalidate(); link = nil; settle() }
    }

    private func settle() {
        // Folded: stop drawing the office (WebKit pauses a hidden view's compositing).
        if !window.expanded { web?.isHidden = true }
    }

    private func apply() {
        CATransaction.begin(); CATransaction.setDisableActions(true)
        mask.frame = body.bounds
        mask.path = Outline(current).path(centerX: body.bounds.midX, top: body.bounds.maxY)
        CATransaction.commit()
        island.outline = Outline(current)
    }

    /// The target shape in screen coordinates, ears included, for pointer tests.
    var shapeFrame: CGRect {
        let o = Outline(target), f = window.frame
        return CGRect(x: f.midX - o.span / 2, y: f.maxY - o.height, width: o.span, height: o.height)
    }

    /// True over the visible shape. The top screen row counts, as in Notchy, so a
    /// pointer pushed against the top edge still opens it.
    func contains(_ point: CGPoint, margin: CGFloat = 0) -> Bool {
        var r = shapeFrame.insetBy(dx: -margin, dy: -margin)
        r.size.height += 1
        return r.contains(point)
    }

    /// Clicks go to the shape only; everywhere else falls through to what is beneath.
    /// While files are dragged over it, the whole window takes the drop.
    var takesDrops = false { didSet { if takesDrops { window.ignoresMouseEvents = false } } }
    func track(_ point: CGPoint) {
        if takesDrops { return }
        let inside = contains(point)
        if window.ignoresMouseEvents == inside { window.ignoresMouseEvents = !inside }
    }

    func refresh() { if state.kind != .idle { measureRoom() }; island.needsDisplay = true; if !window.expanded { let t = rest().values; if t != target { retarget() } } }
}

/// The hovered notch's line: a short glow in the office's colours that the window server
/// stretches from the middle out while the pointer rests. Never takes a click.
final class ChargeView: NSView {
    let bar = CAGradientLayer()
    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
        tint([])
        bar.startPoint = CGPoint(x: 0, y: 0.5); bar.endPoint = CGPoint(x: 1, y: 0.5)
        bar.cornerRadius = 1.25; bar.opacity = 0
        bar.shadowColor = NSColor(srgbRed: 0.77, green: 0.64, blue: 1, alpha: 1).cgColor; bar.shadowOpacity = 0.9; bar.shadowRadius = 4; bar.shadowOffset = .zero
        layer?.addSublayer(bar)
    }
    required init?(coder: NSCoder) { nil }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    /// The line's colours: the office's lilac to pink at rest; with agents at work, their
    /// own (Kiro's violet, Codex's blue, Claude's clay), one after another across the line,
    /// so the notch says whose office is about to open. Faded at both ends either way.
    func tint(_ tools: [String]) {
        var stops = tools.prefix(3).map { Marks.accent($0) }
        // A white or near-black accent (Cursor, OpenCode) reads as no colour on the black notch.
        stops = stops.filter { c in
            guard let r = c.usingColorSpace(.sRGB) else { return false }
            let hi = max(r.redComponent, r.greenComponent, r.blueComponent), lo = min(r.redComponent, r.greenComponent, r.blueComponent)
            return hi - lo > 0.15
        }
        if stops.isEmpty { stops = [NSColor(srgbRed: 0.77, green: 0.64, blue: 1, alpha: 1), NSColor(srgbRed: 1, green: 0.44, blue: 0.68, alpha: 1)] }
        if stops.count == 1 { stops = [stops[0].blended(withFraction: 0.35, of: .white) ?? stops[0], stops[0]] }
        let edge = stops[0].withAlphaComponent(0.15), end = stops[stops.count - 1].withAlphaComponent(0.15)
        let colors = [edge] + stops + [end]
        bar.colors = colors.map(\.cgColor)
        let inner = (0..<stops.count).map { 0.22 + 0.56 * Double($0) / Double(max(1, stops.count - 1)) }
        bar.locations = ([0] + inner + [1]).map { NSNumber(value: $0) }
        bar.shadowColor = stops[stops.count / 2].cgColor
    }
}

/// Draws the island beside and under the notch: the agents at work, a question
/// waiting on the user, or what just finished. Draws in flipped coordinates.
final class IslandView: NSView {
    /// How the island fits the free menu bar: every logo and the whole line, a shorter
    /// line, one logo, one logo and the spinner, or (no room at all) under the camera.
    struct Fit: Equatable { var tiles = 3, text: CGFloat = 140, below = false, wing: CGFloat = 0 }
    weak var notch: Notch?
    var room: CGFloat = .greatestFiniteMagnitude
    var fit = Fit() { didSet { if fit != oldValue { needsDisplay = true } } }
    /// The question's card is open (Notch.cardShown): drawn whole.
    var cardOpen = false { didSet { if cardOpen != oldValue { needsDisplay = true } } }
    var geometry = NotchGeometry.current(for: nil)
    var state = Island() { didSet { needsDisplay = true } }
    var outline = Outline(width: 0, height: 0, ear: 0, radius: 0) { didSet { needsDisplay = true } }
    var open = false { didSet { needsDisplay = true } }
    var onClick: (() -> Void)?
    var onAnswer: ((String) -> Void)?
    private var pressed: String?
    private var buttons: [(String, CGRect)] = []
    private let amber = NSColor(srgbRed: 1, green: 0.70, blue: 0.25, alpha: 1)
    override var isFlipped: Bool { true }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    private var cx: CGFloat { bounds.midX }
    private var stripH: CGFloat { geometry.notchHeight }
    private func font(_ size: CGFloat, _ weight: NSFont.Weight = .medium) -> NSFont { .systemFont(ofSize: size, weight: weight) }
    private func attributed(_ text: String, _ size: CGFloat, _ color: NSColor, _ weight: NSFont.Weight = .medium) -> NSAttributedString {
        let style = NSMutableParagraphStyle(); style.lineBreakMode = .byTruncatingTail
        return NSAttributedString(string: text, attributes: [.font: font(size, weight), .foregroundColor: color, .paragraphStyle: style])
    }

    private var rightText: String {
        switch state.kind {
        case .working: return state.text
        case .waiting: return "Needs you"
        case .ended(let ok): return state.text.isEmpty ? (ok ? "Done" : "Stopped") : state.text
        case .idle: return ""
        }
    }

    /// The question card's width: the question whole when it fits, 460 to 640 points.
    func cardWidth() -> CGFloat {
        let titles = state.canAllow ? ["Review", "Allow", "Deny"] : ["Review"]
        let buttons = titles.reduce(CGFloat(0)) { $0 + ceil(attributed($1, 12, .white, .semibold).size().width) + 22 + 6 }
        let line = ceil(attributed(state.line, 12.5, .white).size().width)
        return min(640, max(460, 16 + 30 + line + 12 + buttons + 14))
    }

    /// The widest the island can be that fits `room` points either side of the notch (it is
    /// symmetric, so it stays centred): the first of the layouts above that fits.
    func layout(room: CGFloat) -> Fit {
        if state.kind == .idle { return Fit(tiles: 0, text: 0, below: false, wing: 0) }
        let count = min(3, max(1, state.tools.count))
        let spin: CGFloat = state.kind == .working ? 20 : 0
        let words = min(140, ceil(attributed(rightText, 12, .white).size().width))
        func wing(_ tiles: Int, _ text: CGFloat) -> CGFloat {
            let left = 12 + 18 + CGFloat(tiles - 1) * 12 + 10
            let right = text > 0 || spin > 0 ? 10 + spin + text + 12 : 0
            return min(170, max(left, right))
        }
        let shortest: CGFloat = 46
        let fixed = 10 + spin + 12
        for (tiles, text) in [(count, words), (count, min(words, room - fixed)), (1, min(words, room - fixed)), (1, 0)] where text == 0 || text >= min(words, shortest) {
            let w = wing(tiles, max(0, text))
            if w <= room { return Fit(tiles: tiles, text: max(0, text), below: false, wing: w) }
        }
        return Fit(tiles: 1, text: words, below: true, wing: 0)
    }

    /// The question card's buttons, right to left, as last drawn.
    var buttonTitles: [String] { buttons.map(\.0) }
    /// Answers as a click on that button would (tests and accessibility).
    func press(_ id: String) { if buttons.contains(where: { $0.0 == id }) { onAnswer?(id) } }

    override func hitTest(_ point: NSPoint) -> NSView? {
        // Open, the office takes every click; folded, only the drawn shape does.
        guard !open, state.kind != .idle || notch?.hovered == true else { return nil }
        let local = convert(point, from: superview)
        let w = outline.span
        return CGRect(x: cx - w / 2, y: 0, width: w, height: outline.height).contains(local) ? self : nil
    }

    override func mouseDown(with event: NSEvent) {
        let p = convert(event.locationInWindow, from: nil)
        pressed = buttons.first { $0.1.contains(p) }?.0 ?? "body"
        needsDisplay = true
    }

    override func mouseUp(with event: NSEvent) {
        let p = convert(event.locationInWindow, from: nil)
        defer { pressed = nil; needsDisplay = true }
        guard let pressed else { return }
        if pressed == "body" { onClick?(); return }
        if buttons.first(where: { $0.0 == pressed })?.1.contains(p) == true { onAnswer?(pressed) }
    }

    override func draw(_ dirty: NSRect) {
        guard let cg = NSGraphicsContext.current?.cgContext else { return }
        buttons = []
        guard state.kind != .idle else { return }
        let half = geometry.notchWidth / 2, mid = stripH / 2
        let tile: CGFloat = 18
        let card = state.kind == .waiting && cardOpen
        if card {
            // An open question's card: its own row below (the logo leads it), nothing beside the camera.
        } else if fit.below {
            // Under the camera: the front agent's logo, the spinner and the line, centred.
            do {
                let y = stripH + (outline.height - stripH) / 2 - 1, small: CGFloat = 16
                let spin: CGFloat = state.kind == .working ? 11 + 6 : 0
                let room = max(0, outline.width - 2 * max(12, outline.radius) - small - 7 - spin)
                let text = attributed(rightText, 11.5, state.kind == .waiting ? amber : NSColor(white: 1, alpha: 0.88))
                let tw = min(room, ceil(text.size().width))
                var x = cx - (small + 7 + spin + tw) / 2
                drawLogos(cg, tiles: 1, x: x, y: y, size: small)
                x += small + 7
                if spin > 0 { drawSpinner(cg, at: CGPoint(x: x + 5.5, y: y)); x += spin }
                text.draw(with: CGRect(x: x, y: y - 8, width: tw, height: 16), options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine])
            }
        } else {
            let wing = fit.wing
            // Left wing: the agents' logos, the front one on top.
            drawLogos(cg, tiles: fit.tiles, x: cx - half - wing + 12, y: mid, size: tile)
            // Right wing: a spinner while working, then what the front agent is doing (as
            // much of it as fits; none when only the spinner does).
            let right = cx + half + wing - 12
            let text = attributed(rightText, 12, state.kind == .waiting ? amber : NSColor(white: 1, alpha: 0.88))
            let tw = min(fit.text, ceil(text.size().width))
            if tw > 0 { text.draw(with: CGRect(x: right - tw, y: mid - 8, width: tw, height: 16), options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine]) }
            if state.kind == .working { drawSpinner(cg, at: CGPoint(x: right - tw - (tw > 0 ? 6 : 0) - 6, y: mid)) }
        }
        // The question card under the notch: what the agent asks, and the answers.
        guard state.kind == .waiting, cardOpen, !open, outline.height > stripH + 20 else { return }
        var left = cx - outline.width / 2 + 16
        let end = cx + outline.width / 2 - 14
        let rowY = stripH + 10, rowH: CGFloat = 26
        var bx = end
        let names: [(String, String)] = state.canAllow ? [("review", "Review"), ("allow", "Allow"), ("deny", "Deny")] : [("review", "Review")]
        for (id, title) in names {
            let label = attributed(title, 12, id == "allow" ? .black : .white, .semibold)
            let w = ceil(label.size().width) + 22
            bx -= w
            let r = CGRect(x: bx, y: rowY, width: w, height: rowH)
            let fill: NSColor = id == "allow" ? (state.danger ? Marks.quotaColor(100) : .white) : NSColor(white: 1, alpha: pressed == id ? 0.28 : 0.14)
            cg.setFillColor((pressed == id && id == "allow" ? fill.withAlphaComponent(0.8) : fill).cgColor)
            cg.addPath(CGPath(roundedRect: r, cornerWidth: rowH / 2, cornerHeight: rowH / 2, transform: nil)); cg.fillPath()
            label.draw(at: CGPoint(x: r.minX + 11, y: r.midY - label.size().height / 2))
            buttons.append((id, r))
            bx -= 6
        }
        // The asking agent's logo leads the card's line.
        drawLogos(cg, tiles: 1, x: left, y: rowY + rowH / 2, size: 20); left += 30
        let line = attributed(state.line, 12.5, NSColor(white: 1, alpha: 0.92))
        line.draw(with: CGRect(x: left, y: rowY + 4, width: max(0, bx - left - 6), height: 18), options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine])
    }

    /// The agents' logos, the front one on top and later ones peeking out behind, with the
    /// outcome or question badge on the front one; centred on y.
    private func drawLogos(_ cg: CGContext, tiles: Int, x: CGFloat, y: CGFloat, size tile: CGFloat) {
        for (i, tool) in state.tools.prefix(max(1, tiles)).enumerated().reversed() {
            let r = CGRect(x: x + CGFloat(i) * 12, y: y - tile / 2, width: tile, height: tile)
            if i > 0 { cg.setFillColor(NSColor.black.cgColor); cg.fillEllipse(in: r.insetBy(dx: -1.5, dy: -1.5)) }
            Marks.drawTile(tool, in: r, context: cg, flipped: true)
        }
        if case .ended(let ok) = state.kind {
            let b = CGRect(x: x + tile - 7, y: y + tile / 2 - 8, width: 10, height: 10)
            cg.setFillColor(NSColor.black.cgColor); cg.fillEllipse(in: b.insetBy(dx: -1.5, dy: -1.5))
            cg.setFillColor((ok ? Marks.quotaColor(0) : Marks.quotaColor(100)).cgColor); cg.fillEllipse(in: b)
        }
        if state.kind == .waiting {
            let b = CGRect(x: x + tile - 7, y: y - tile / 2 - 2, width: 9, height: 9)
            cg.setFillColor(NSColor.black.cgColor); cg.fillEllipse(in: b.insetBy(dx: -1.5, dy: -1.5))
            cg.setFillColor(amber.cgColor); cg.fillEllipse(in: b)
        }
    }

    private func drawSpinner(_ cg: CGContext, at c: CGPoint) {
        let t = CACurrentMediaTime()
        cg.saveGState(); cg.setLineWidth(1.8); cg.setLineCap(.round)
        cg.setStrokeColor(NSColor(white: 1, alpha: 0.2).cgColor); cg.addEllipse(in: CGRect(x: c.x - 5.5, y: c.y - 5.5, width: 11, height: 11)); cg.strokePath()
        let a = CGFloat(t.truncatingRemainder(dividingBy: 1.1) / 1.1) * 2 * .pi
        cg.setStrokeColor(Marks.accent(state.tools.first ?? "kiro").cgColor)
        cg.addArc(center: c, radius: 5.5, startAngle: a, endAngle: a + 1.9, clockwise: false); cg.strokePath()
        cg.restoreGState()
        // Keep spinning while visible; the backend only reports changes.
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.0 / 30) { [weak self] in
            guard let self, self.state.kind == .working, !self.isHiddenOrHasHiddenAncestor, self.window?.isVisible == true else { return }
            self.setNeedsDisplay(CGRect(x: c.x - 8, y: c.y - 8, width: 16, height: 16))
        }
    }
}
