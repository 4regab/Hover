// The office page's visual check (scripts/check-office.sh): each state in states.json is
// loaded in WebKit, as the Mac app shows it, with the clock fixed and motion off. For each
// it writes a screenshot to the output folder, and fails on what a compile doesn't catch:
//   - layout rules (layout.js): a card's first line wrapping, docked panes overlapping,
//     something outside the office, a button's label cut off;
//   - the wall canvases (the clock, the TV, the board) against the pictures in golden/.
// Screenshots are for looking at, not compared: text renders differently on each macOS
// version, the canvases' pixels and the layout rules don't.
//
// swiftc -O check.swift -o check && ./check <page.html> <out folder> [--update]
import AppKit
import WebKit

struct State: Decodable {
    let name: String
    let query: String
    var width: Double? = nil
    var height: Double? = nil
    /// Run once the page has settled, then the state is checked after `wait` more ms.
    var js: String? = nil
    var wait: Double? = nil
    /// Also compare the wall canvases in this state.
    var canvases: Bool? = nil
    /// As in Hover's window: the page as the Mac host shows it, with the window's close,
    /// minimise and zoom buttons where Hover.swift's placeWindowButtons puts them.
    var window: Bool? = nil
}

let args = CommandLine.arguments
guard args.count >= 3 else { print("usage: check <page.html> <out> [--update]"); exit(2) }
let here = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
let page = URL(fileURLWithPath: args[1]), out = URL(fileURLWithPath: args[2], isDirectory: true)
let update = args.contains("--update")
let golden = here.appendingPathComponent("golden", isDirectory: true)
let states = try! JSONDecoder().decode([State].self, from: Data(contentsOf: here.appendingPathComponent("states.json")))
let layout = try! String(contentsOf: here.appendingPathComponent("layout.js"), encoding: .utf8)
try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
if update { try? FileManager.default.createDirectory(at: golden, withIntermediateDirectories: true) }

// Fixed time (21:14:15 local, a two in the hours: the digit the old clock drew as an 8),
// no motion, and every page error kept.
let prelude = """
(() => {
  window.__errs = [];
  addEventListener('error', e => __errs.push(e.message + ' at line ' + e.lineno));
  addEventListener('unhandledrejection', e => __errs.push(String(e.reason)));
  const F = new Date(2026, 11, 21, 21, 14, 15).getTime(), R = Date;
  class D extends R { constructor(...a) { a.length ? super(...a) : super(F); } static now() { return F; } }
  window.Date = D;
  addEventListener('DOMContentLoaded', () => {
    const s = document.createElement('style');
    s.textContent = '*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important}';
    document.head.appendChild(s);
  });
})();
"""

// Hover's window (a state's "window"): the host's class on the page, and the window's
// buttons, measured on macOS 27 after placeWindowButtons (14 pt each, 23 pt apart, from
// x 20, centred 36 pt down), drawn for the screenshot and kept for the layout rules.
let windowMode = """
addEventListener('DOMContentLoaded', () => {
  document.body.classList.add('host');
  document.documentElement.style.setProperty('--lights', '80px');
  window.__lights = { left: 20, top: 29, right: 80, bottom: 43 };
  const l = document.createElement('div');
  l.style.cssText = 'position:fixed;left:20px;top:29px;z-index:99;display:flex;gap:9px;pointer-events:none';
  for (const c of ['#ff5f57', '#febc2e', '#28c840']) { const d = document.createElement('i'); d.style.cssText = `width:14px;height:14px;border-radius:50%;background:${c}`; l.appendChild(d); }
  document.body.appendChild(l);
});
"""

var failures: [String] = []
func fail(_ s: String) { failures.append(s); print("FAIL " + s) }

/// RGBA bytes of a PNG, or nil.
func pixels(_ data: Data) -> (w: Int, h: Int, px: [UInt8])? {
    guard let rep = NSBitmapImageRep(data: data), let cg = rep.cgImage else { return nil }
    let w = cg.width, h = cg.height
    var px = [UInt8](repeating: 0, count: w * h * 4)
    guard let ctx = CGContext(data: &px, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                              space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
    ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
    return (w, h, px)
}

/// Compares a canvas with its golden picture: the share of pixels off by more than a
/// little may be at most `allow` (0 for the clock, drawn from rectangles only).
func compare(_ name: String, _ png: Data, allow: Double) {
    let file = golden.appendingPathComponent(name + ".png")
    try? png.write(to: out.appendingPathComponent("canvas-" + name + ".png"))
    if update { try! png.write(to: file); print("updated golden/\(name).png"); return }
    guard let want = try? Data(contentsOf: file) else { fail("\(name): no golden/\(name).png; run scripts/check-office.sh --update"); return }
    guard let a = pixels(png), let b = pixels(want) else { fail("\(name): can't read the pictures"); return }
    guard a.w == b.w, a.h == b.h else { fail("\(name): \(a.w)×\(a.h), the golden is \(b.w)×\(b.h)"); return }
    var off = 0
    var diff = [UInt8](repeating: 0, count: a.px.count)
    for i in stride(from: 0, to: a.px.count, by: 4) {
        let d = (0..<4).map { abs(Int(a.px[i + $0]) - Int(b.px[i + $0])) }.max()!
        if d > 24 { off += 1; diff[i] = 255; diff[i + 3] = 255 } else { diff[i + 3] = 40; diff[i] = a.px[i]; diff[i + 1] = a.px[i + 1]; diff[i + 2] = a.px[i + 2] }
    }
    let share = Double(off) / Double(a.w * a.h)
    if share > allow {
        fail(String(format: "%@: %.2f%% of its pixels differ from golden/%@.png (allowed %.2f%%); see diff-%@.png", name, share * 100, name, allow * 100, name))
        let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: a.w, pixelsHigh: a.h, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: a.w * 4, bitsPerPixel: 32)!
        memcpy(rep.bitmapData!, diff, diff.count)
        try? rep.representation(using: .png, properties: [:])?.write(to: out.appendingPathComponent("diff-" + name + ".png"))
    } else { print(String(format: "ok   %@ (%.2f%% differ)", name, share * 100)) }
}

final class Runner: NSObject, WKNavigationDelegate {
    var i = -1
    var web: WKWebView!
    var window: NSWindow!
    func next() {
        i += 1
        guard i < states.count else { finish(); return }
        let s = states[i], w = s.width ?? 1240, h = s.height ?? 760
        let cfg = WKWebViewConfiguration()
        cfg.userContentController.addUserScript(WKUserScript(source: prelude, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        if s.window == true { cfg.userContentController.addUserScript(WKUserScript(source: windowMode, injectionTime: .atDocumentStart, forMainFrameOnly: true)) }
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: w, height: h), styleMask: [.borderless], backing: .buffered, defer: false)
        web = WKWebView(frame: NSRect(x: 0, y: 0, width: w, height: h), configuration: cfg)
        window.contentView = web; window.orderBack(nil)
        web.navigationDelegate = self
        var u = URLComponents(url: page, resolvingAgainstBaseURL: false)!
        u.query = s.query
        web.loadFileURL(u.url!, allowingReadAccessTo: page.deletingLastPathComponent())
    }
    func webView(_ v: WKWebView, didFinish n: WKNavigation!) {
        let s = states[i]
        // The page's own timers (fonts, the demo's ?desk) settle first.
        after(2.0) {
            self.run(s.js ?? "0") { _ in
                self.after((s.wait ?? 400) / 1000) { self.check(s) }
            }
        }
    }
    func after(_ t: Double, _ f: @escaping () -> Void) { DispatchQueue.main.asyncAfter(deadline: .now() + t, execute: f) }
    func run(_ js: String, _ done: @escaping (Any?) -> Void) {
        web.evaluateJavaScript(js) { r, e in
            if let e { fail("\(states[self.i].name): its script failed: \(e.localizedDescription)") }
            done(r)
        }
    }
    func check(_ s: State) {
        run("(\(layout))()") { r in
            for p in (r as? [String]) ?? [] { fail("\(s.name): \(p)") }
            let snap = WKSnapshotConfiguration(); snap.snapshotWidth = NSNumber(value: s.width ?? 1240)
            self.web.takeSnapshot(with: snap) { img, _ in
                if let img, let t = img.tiffRepresentation, let rep = NSBitmapImageRep(data: t) {
                    try? rep.representation(using: .png, properties: [:])?.write(to: out.appendingPathComponent(s.name + ".png"))
                }
                let tail = {
                    self.run("JSON.stringify(window.__errs || [])") { r in
                        for e in (try? JSONSerialization.jsonObject(with: Data(((r as? String) ?? "[]").utf8))) as? [String] ?? [] { fail("\(s.name): page error: \(e)") }
                        print("shot \(s.name)")
                        self.next()
                    }
                }
                guard s.canvases == true else { tail(); return }
                self.run("JSON.stringify(window.__office.canvases())") { r in
                    let c = (try? JSONSerialization.jsonObject(with: Data(((r as? String) ?? "{}").utf8))) as? [String: String] ?? [:]
                    for (name, allow) in [("clock", 0.0), ("clockOff", 0.0), ("tv", 0.04), ("board", 0.04)] {
                        guard let url = c[name], let comma = url.firstIndex(of: ","), let png = Data(base64Encoded: String(url[url.index(after: comma)...])) else { fail("\(name): the page gave no picture"); continue }
                        compare(name, png, allow: allow)
                    }
                    tail()
                }
            }
        }
    }
    func finish() {
        print(failures.isEmpty ? "All \(states.count) states pass. Screenshots: \(out.path)" : "\(failures.count) problem\(failures.count == 1 ? "" : "s"). Screenshots: \(out.path)")
        exit(failures.isEmpty ? 0 : 1)
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let runner = Runner()
DispatchQueue.main.async { runner.next() }
// A state that never loads must not hang CI.
DispatchQueue.main.asyncAfter(deadline: .now() + Double(states.count) * 20 + 20) { fail("timed out"); runner.finish() }
app.run()
