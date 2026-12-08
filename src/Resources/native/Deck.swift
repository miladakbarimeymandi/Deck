// Deck — menu-bar helper: global hotkey (Option+D), floating panel, and the local server.
import Cocoa
import WebKit
import Carbon.HIToolbox

let deckPort: Int = Int(ProcessInfo.processInfo.environment["DECK_PORT"] ?? "") ?? 7777
var gDelegate: AppDelegate?

final class DeckPanel: NSPanel {
    override var canBecomeKey: Bool { return true }
    override var canBecomeMain: Bool { return false }
    override func cancelOperation(_ sender: Any?) { orderOut(nil) }
}

final class NotchWindow: NSPanel {
    override var canBecomeKey: Bool { return false }
    override var canBecomeMain: Bool { return false }
}

final class NotchView: NSView {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { return true }
    override func mouseDown(with event: NSEvent) {
        gDelegate?.flipPanel(at: "notch")
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate, NSWindowDelegate {
    var statusItem: NSStatusItem!
    var panel: DeckPanel!
    var webView: WKWebView!
    var server: Process?
    var hotKeyRef: EventHotKeyRef?
    var loaded = false
    var notchWindow: NotchWindow?
    let supportDir = NSHomeDirectory() + "/Library/Application Support/Deck"

    var baseURL: String { return "http://127.0.0.1:\(deckPort)" }

    func applicationDidFinishLaunching(_ notification: Notification) {
        startServer()
        buildStatusItem()
        buildPanel()
        installHotKey()
        buildNotch()
        NotificationCenter.default.addObserver(self, selector: #selector(screensChanged),
                                               name: NSApplication.didChangeScreenParametersNotification, object: nil)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { self.loadPanel() }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        // The Dock launcher leaves a small marker file saying where the panel should appear.
        let marker = supportDir + "/show_at"
        let mode = ((try? String(contentsOfFile: marker, encoding: .utf8)) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        try? FileManager.default.removeItem(atPath: marker)
        if mode == "dock" {
            flipPanel(at: "dock")
        } else if !panel.isVisible {
            showPanel(at: "center")
        }
        return false
    }

    func applicationWillTerminate(_ notification: Notification) {
        server?.terminate()
    }

    // MARK: server
    func resourceText(_ name: String) -> String? {
        guard let p = Bundle.main.path(forResource: name, ofType: "txt"),
              let s = try? String(contentsOfFile: p, encoding: .utf8) else { return nil }
        let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? nil : t
    }

    func startServer() {
        guard let node = resourceText("node_path"), let home = resourceText("deck_home") else {
            NSLog("Deck: node_path / deck_home missing")
            return
        }
        let p = Process()
        p.executableURL = URL(fileURLWithPath: node)
        p.arguments = [home + "/server.js"]
        p.currentDirectoryURL = URL(fileURLWithPath: home)
        var env = ProcessInfo.processInfo.environment
        env["DECK_PORT"] = String(deckPort)
        p.environment = env
        do {
            try p.run()
            server = p
        } catch {
            NSLog("Deck: could not start server: \(error.localizedDescription)")
        }
    }

    // MARK: menu bar
    func buildStatusItem() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        if let button = statusItem.button {
            if #available(macOS 11.0, *),
               let img = NSImage(systemSymbolName: "square.grid.3x3.fill", accessibilityDescription: "Deck") {
                button.image = img
            } else {
                button.title = "▦"
            }
        }
        let menu = NSMenu()
        let show = NSMenuItem(title: "Show Deck", action: #selector(togglePanel), keyEquivalent: "d")
        show.keyEquivalentModifierMask = [.option]
        show.target = self
        menu.addItem(show)
        let edit = NSMenuItem(title: "Edit Keys…", action: #selector(openEditor), keyEquivalent: "")
        edit.target = self
        menu.addItem(edit)
        let conn = NSMenuItem(title: "Settings & iPhone…", action: #selector(openConnect), keyEquivalent: "")
        conn.target = self
        menu.addItem(conn)
        menu.addItem(NSMenuItem.separator())
        let quit = NSMenuItem(title: "Quit Deck", action: #selector(quitApp), keyEquivalent: "q")
        quit.target = self
        menu.addItem(quit)
        statusItem.menu = menu
    }

    @objc func openEditor() { openInBrowser("/?edit=1") }
    @objc func openConnect() { openInBrowser("/?connect=1") }
    @objc func quitApp() { NSApp.terminate(nil) }

    func openInBrowser(_ path: String) {
        panel.orderOut(nil)
        if let url = URL(string: "http://localhost:\(deckPort)" + path) {
            NSWorkspace.shared.open(url)
        }
    }

    // MARK: panel
    func buildPanel() {
        let size = NSSize(width: 720, height: 500)
        panel = DeckPanel(contentRect: NSRect(origin: .zero, size: size),
                          styleMask: [.borderless, .nonactivatingPanel],
                          backing: .buffered, defer: false)
        panel.level = .floating
        panel.isFloatingPanel = true
        panel.hidesOnDeactivate = false
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.isMovableByWindowBackground = true
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panel.isReleasedWhenClosed = false
        panel.delegate = self

        let conf = WKWebViewConfiguration()
        conf.userContentController.add(self, name: "deck")
        webView = WKWebView(frame: NSRect(origin: .zero, size: size), configuration: conf)
        webView.navigationDelegate = self
        webView.setValue(false, forKey: "drawsBackground")
        webView.autoresizingMask = [.width, .height]
        panel.contentView = webView
    }

    func loadPanel() {
        guard let url = URL(string: baseURL + "/?panel=1") else { return }
        webView.load(URLRequest(url: url))
    }

    @objc func togglePanel() {
        flipPanel(at: "center")
    }

    func flipPanel(at place: String) {
        if panel.isVisible {
            panel.orderOut(nil)
        } else {
            showPanel(at: place)
        }
    }

    func showPanel(at place: String) {
        if !loaded { loadPanel() }
        let mouse = NSEvent.mouseLocation
        let screen = NSScreen.screens.first(where: { NSMouseInRect(mouse, $0.frame, false) }) ?? NSScreen.main
        if let sc = screen {
            let vf = sc.visibleFrame
            let f = panel.frame
            var x = vf.midX - f.width / 2
            var y = vf.midY - f.height / 2 + vf.height * 0.06
            if place == "dock" {
                // just above the Dock, centred on the pointer (which is on the Dock icon)
                x = mouse.x - f.width / 2
                y = vf.minY + 10
            } else if place == "notch" {
                // drops down from the top centre, right under the menu bar
                x = sc.frame.midX - f.width / 2
                y = vf.maxY - f.height - 6
            }
            x = min(max(x, vf.minX + 8), vf.maxX - f.width - 8)
            panel.setFrameOrigin(NSPoint(x: x, y: y))
        }
        panel.alphaValue = 0
        panel.makeKeyAndOrderFront(nil)
        NSAnimationContext.runAnimationGroup({ ctx in
            ctx.duration = 0.14
            self.panel.animator().alphaValue = 1
        }, completionHandler: nil)
        panel.makeFirstResponder(webView)
        webView.evaluateJavaScript("window.deckShown && window.deckShown()", completionHandler: nil)
    }

    func windowDidResignKey(_ notification: Notification) {
        panel.orderOut(nil)
    }

    // MARK: notch click area
    @objc func screensChanged() {
        buildNotch()
    }

    func buildNotch() {
        notchWindow?.orderOut(nil)
        notchWindow = nil
        guard #available(macOS 12.0, *) else { return }
        guard let sc = NSScreen.screens.first(where: { $0.safeAreaInsets.top > 0 }) else { return }
        let top = sc.safeAreaInsets.top
        var x0 = sc.frame.midX - 100
        var x1 = sc.frame.midX + 100
        if let l = sc.auxiliaryTopLeftArea, let r = sc.auxiliaryTopRightArea {
            x0 = sc.frame.minX + l.width
            x1 = sc.frame.maxX - r.width
        }
        if x1 - x0 < 40 { return }
        let rect = NSRect(x: x0, y: sc.frame.maxY - top, width: x1 - x0, height: top)
        let w = NotchWindow(contentRect: rect, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        w.level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 2)
        w.isOpaque = false
        w.backgroundColor = NSColor(white: 0, alpha: 0.02)
        w.hasShadow = false
        w.ignoresMouseEvents = false
        w.hidesOnDeactivate = false
        w.isReleasedWhenClosed = false
        w.collectionBehavior = [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle]
        w.contentView = NotchView(frame: NSRect(origin: .zero, size: rect.size))
        w.setFrame(rect, display: true)
        w.orderFrontRegardless()
        notchWindow = w
    }

    // MARK: web view
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        loaded = true
        panel.invalidateShadow()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        loaded = false
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { self.loadPanel() }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        loaded = false
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let cmd = message.body as? String else { return }
        switch cmd {
        case "hide": panel.orderOut(nil)
        case "edit": openEditor()
        case "connect": openConnect()
        default: break
        }
    }

    // MARK: global hotkey  Option+D
    func installHotKey() {
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { (_, _, _) -> OSStatus in
            DispatchQueue.main.async { gDelegate?.togglePanel() }
            return noErr
        }, 1, &spec, nil, nil)
        let hotKeyID = EventHotKeyID(signature: OSType(0x4445434B), id: 1) // 'DECK'
        RegisterEventHotKey(UInt32(kVK_ANSI_D), UInt32(optionKey), hotKeyID, GetApplicationEventTarget(), 0, &hotKeyRef)
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
gDelegate = delegate
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
