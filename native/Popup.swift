import AppKit
import WebKit

final class Popup: NSObject, WKNavigationDelegate, WKScriptMessageHandler, NSWindowDelegate {
    private let page: URL
    private let webView: WKWebView
    private let panel: NSPanel
    private var outsideMonitor: Any?
    private var keyMonitor: Any?
    private var currentState: [String: Any]?
    private var ready = false
    private var selectionTimer: Timer?
    private var selectionClipboard = SelectionClipboard()
    private var copyShortcutMonitor: Any?
    private var selectionMouseMonitor: Any?
    private var copyShortcutAt: CFTimeInterval = 0
    private var mouseReleasedAt: CFTimeInterval = 0
    private var suppressed = false

    init(page: URL) {
        self.page = page
        let config = WKWebViewConfiguration()
        webView = WKWebView(frame: .zero, configuration: config)
        panel = NSPanel(
            contentRect: NSRect(x: 0, y: 0, width: 420, height: 300),
            styleMask: [.titled, .fullSizeContentView, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        super.init()
        config.userContentController.add(self, name: "anot")
        webView.navigationDelegate = self
        panel.contentView = webView
        panel.delegate = self
        panel.title = "Anot"
        panel.titleVisibility = .hidden
        panel.titlebarAppearsTransparent = true
        panel.isMovableByWindowBackground = true
        panel.isReleasedWhenClosed = false
        panel.level = .floating
        panel.collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary]
        panel.hidesOnDeactivate = false
        webView.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
    }

    func receive(_ line: String) {
        guard let data = line.data(using: .utf8),
              let value = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let type = value["type"] as? String else { return }
        switch type {
        case "capture":
            let clipboard = NSPasteboard.general
            var result: [String: Any] = ["type": "clipboard", "changeCount": clipboard.changeCount]
            if let text = clipboard.string(forType: .string) { result["text"] = text }
            emit(result)
        case "state":
            currentState = value
            render(value)
        case "hide":
            hide()
        case "watch":
            watchSelections(value["enabled"] as? Bool == true)
        case "suppress":
            suppressed = value["enabled"] as? Bool == true
            selectionClipboard.reset()
        case "notice":
            render(value)
        default:
            break
        }
    }

    private var foregroundOrcaPID: Int32? {
        let app = NSWorkspace.shared.frontmostApplication
        return app?.bundleIdentifier == "com.stablyai.orca" ? app?.processIdentifier : nil
    }

    private func watchSelections(_ enabled: Bool) {
        selectionTimer?.invalidate()
        selectionTimer = nil
        if let copyShortcutMonitor { NSEvent.removeMonitor(copyShortcutMonitor) }
        if let selectionMouseMonitor { NSEvent.removeMonitor(selectionMouseMonitor) }
        copyShortcutMonitor = nil
        selectionMouseMonitor = nil
        copyShortcutAt = 0
        mouseReleasedAt = 0
        selectionClipboard.reset()
        guard enabled else { return }
        copyShortcutMonitor = NSEvent.addGlobalMonitorForEvents(matching: .keyDown) { [weak self] event in
            let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
            guard event.keyCode == 8,
                  flags.contains(.command) || flags.contains(.control) else { return }
            self?.copyShortcutAt = CFAbsoluteTimeGetCurrent()
        }
        selectionMouseMonitor = NSEvent.addGlobalMonitorForEvents(matching: .leftMouseUp) { [weak self] _ in
            self?.mouseReleasedAt = CFAbsoluteTimeGetCurrent()
        }
        guard copyShortcutMonitor != nil, selectionMouseMonitor != nil else {
            fputs("Anot input monitors unavailable\n", stderr)
            emit(["type": "watchStatus", "enabled": false])
            return
        }
        let timer = Timer(timeInterval: 0.07, repeats: true) { [weak self] _ in
            self?.sampleSelection()
        }
        selectionTimer = timer
        RunLoop.main.add(timer, forMode: .common)
        sampleSelection()
        emit(["type": "watchStatus", "enabled": true])
    }

    private func sampleSelection() {
        guard !suppressed else { return }
        guard !panel.isVisible else { return }
        guard let pid = foregroundOrcaPID else {
            _ = selectionClipboard.sample(orcaPID: nil, revision: 0, mouseDown: false)
            return
        }
        let clipboard = NSPasteboard.general
        let revision = clipboard.changeCount
        let mouseDown = (NSEvent.pressedMouseButtons & 1) != 0
        let selected = selectionClipboard.sample(orcaPID: pid, revision: revision, mouseDown: mouseDown)
        guard selected else { return }
        let now = CFAbsoluteTimeGetCurrent()
        // Copy on Select follows a mouse selection; an explicit copy command must not open the popup.
        guard now - copyShortcutAt >= 0.6, now - mouseReleasedAt < 1.0 else {
            fputs("Anot selection ignored: copy=\(now - copyShortcutAt) mouse=\(now - mouseReleasedAt)\n", stderr)
            return
        }
        guard let text = clipboard.string(forType: .string), clipboard.changeCount == revision else { return }
        let location = NSEvent.mouseLocation
        emit(["type": "autoSelection", "text": text, "changeCount": revision,
              "generation": selectionClipboard.generation, "appPID": pid, "x": location.x, "y": location.y])
    }

    private func emit(_ value: [String: Any]) {
        guard let bytes = try? JSONSerialization.data(withJSONObject: value),
              let line = String(data: bytes, encoding: .utf8) else { return }
        print(line)
        fflush(stdout)
    }

    private func render(_ value: [String: Any]) {
        guard ready else { return }
        var message = value
        let requestId = value["requestId"] as? String
        message["show"] = requestId != nil
        webView.callAsyncJavaScript(
            "window.receiveAnot(message)",
            arguments: ["message": message],
            in: nil,
            in: .page,
            completionHandler: { [weak self] result in
                guard let self, let requestId,
                      self.currentState?["requestId"] as? String == requestId else { return }
                self.currentState?.removeValue(forKey: "requestId")
                switch result {
                case .success:
                    if let automatic = value["automatic"] as? [String: Any] {
                        guard automatic["generation"] as? Int == self.selectionClipboard.generation,
                              let pid = automatic["appPID"] as? Int32, pid == self.foregroundOrcaPID,
                              let x = automatic["x"] as? CGFloat, let y = automatic["y"] as? CGFloat else {
                            self.emit(["type": "dismissed", "requestId": requestId])
                            return
                        }
                        self.show(at: CGPoint(x: x, y: y), takeFocus: true)
                    } else {
                        self.show(at: NSEvent.mouseLocation, takeFocus: true)
                    }
                    self.emit(["type": "shown", "requestId": requestId])
                case .failure(let error):
                    fputs("Anot render: \(error.localizedDescription)\n", stderr)
                    self.emit(["type": "windowError", "requestId": requestId])
                }
            }
        )
    }

    private func show(at mouse: CGPoint, takeFocus: Bool) {
        if let screen = NSScreen.screens.first(where: { $0.frame.contains(mouse) }) ?? NSScreen.main {
            let bounds = screen.visibleFrame.insetBy(dx: 12, dy: 12)
            let width = min(panel.frame.width, bounds.width)
            let height = min(panel.frame.height, bounds.height)
            let x = min(max(bounds.minX, mouse.x + 12), bounds.maxX - width)
            let y = min(max(bounds.minY, mouse.y - height - 12), bounds.maxY - height)
            panel.setFrame(NSRect(x: x, y: y, width: width, height: height), display: true)
        }
        panel.orderFrontRegardless()
        if takeFocus {
            panel.makeKey()
            panel.makeFirstResponder(webView)
        }
        guard outsideMonitor == nil else { return }
        outsideMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] _ in
            self?.hide()
        }
        keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            if event.keyCode == 53 {
                self?.hide()
                return nil
            }
            return event
        }
    }

    private func hide() {
        if let outsideMonitor { NSEvent.removeMonitor(outsideMonitor) }
        if let keyMonitor { NSEvent.removeMonitor(keyMonitor) }
        outsideMonitor = nil
        keyMonitor = nil
        panel.orderOut(nil)
        selectionClipboard.reset()
    }

    deinit {
        if let copyShortcutMonitor { NSEvent.removeMonitor(copyShortcutMonitor) }
        if let selectionMouseMonitor { NSEvent.removeMonitor(selectionMouseMonitor) }
        selectionTimer?.invalidate()
    }

    func windowDidResignKey(_ notification: Notification) {
        if outsideMonitor != nil { hide() }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        ready = true
        if let currentState { render(currentState) }
    }

    func webView(
        _ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        decisionHandler(navigationAction.request.url == page ? .allow : .cancel)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame,
              let value = message.body as? [String: Any] else { return }
        if value["type"] as? String == "hide" {
            hide()
        } else if value["type"] as? String == "focus" {
            panel.makeKey()
            panel.makeFirstResponder(webView)
        } else if value["type"] as? String == "resize", let height = value["height"] as? CGFloat,
                  let bounds = panel.screen?.visibleFrame {
            let frame = panel.frame
            let target = min(max(height, 132), min(bounds.height - 24, 570))
            if abs(frame.height - target) > 1 {
                let y = max(bounds.minY + 12, frame.maxY - target)
                panel.setFrame(NSRect(x: frame.minX, y: y, width: frame.width, height: target), display: true)
            }
        } else if value["type"] as? String == "action" {
            emit(value)
        }
    }
}

@main
struct AnotPopup {
    static func main() {
        guard CommandLine.arguments.count == 2 else { exit(2) }
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        let popup = Popup(page: URL(fileURLWithPath: CommandLine.arguments[1]))
        DispatchQueue.global().async {
            while let line = readLine() {
                DispatchQueue.main.async { popup.receive(line) }
            }
            DispatchQueue.main.async { app.terminate(nil) }
        }
        app.run()
    }
}
