import AppKit
import SwiftUI

extension Notification.Name {
    static let aletheToggleWebSidebar = Notification.Name("alethe.toggleWebSidebar")
}

struct WindowChromeBridge: NSViewRepresentable {
    let web: Bool

    func makeNSView(context: Context) -> ChromeView { ChromeView() }

    func updateNSView(_ view: ChromeView, context: Context) {
        view.web = web
        view.apply()
    }

    final class ChromeView: NSView {
        private static let lights: [NSWindow.ButtonType] = [.closeButton, .miniaturizeButton, .zoomButton]
        private static let observed: [Notification.Name] = [
            NSWindow.didResizeNotification, NSWindow.didBecomeKeyNotification,
            NSWindow.willEnterFullScreenNotification, NSWindow.didEnterFullScreenNotification,
            NSWindow.willExitFullScreenNotification, NSWindow.didExitFullScreenNotification,
        ]
        var web = false
        private var previousWeb: Bool?
        private var savedToolbar: NSToolbar?
        private var savedTitleVisibility: NSWindow.TitleVisibility = .visible
        private var savedTransparent = false
        private var savedFullSize = false
        private var savedLightVisibility: [NSWindow.ButtonType: Bool] = [:]
        private weak var observedWindow: NSWindow?

        override var isFlipped: Bool { true }

        override func hitTest(_ point: NSPoint) -> NSView? { nil }

        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            if observedWindow !== window {
                NotificationCenter.default.removeObserver(self)
                observedWindow = window
                if let window {
                    for name in Self.observed {
                        NotificationCenter.default.addObserver(self, selector: #selector(windowChanged(_:)),
                                                               name: name, object: window)
                    }
                }
            }
            apply()
        }

        override func layout() {
            super.layout()
            sync()
        }

        @objc private func windowChanged(_ notification: Notification) {
            sync()
        }

        func apply() {
            guard let window else { return }
            if previousWeb != web {
                if web {
                    enterWeb(window)
                } else if previousWeb != nil {
                    leaveWeb(window)
                }
                previousWeb = web
            }
            sync()
        }

        private func enterWeb(_ window: NSWindow) {
            savedToolbar = window.toolbar
            for kind in Self.lights {
                if let button = window.standardWindowButton(kind) { savedLightVisibility[kind] = button.isHidden }
            }
            savedTitleVisibility = window.titleVisibility
            savedTransparent = window.titlebarAppearsTransparent
            savedFullSize = window.styleMask.contains(.fullSizeContentView)
            window.toolbar = nil
            window.isMovableByWindowBackground = false
            window.titleVisibility = .hidden
            window.titlebarAppearsTransparent = true
            window.styleMask.insert(.fullSizeContentView)
        }

        private func leaveWeb(_ window: NSWindow) {
            window.titleVisibility = savedTitleVisibility
            window.titlebarAppearsTransparent = savedTransparent
            if !savedFullSize { window.styleMask.remove(.fullSizeContentView) }
            if window.toolbar == nil { window.toolbar = savedToolbar }
            for kind in Self.lights {
                window.standardWindowButton(kind)?.isHidden = savedLightVisibility[kind] ?? false
            }
            savedLightVisibility.removeAll()
        }

        private func sync() {
            syncTitleBarSafeArea()
            guard web, let window else { return }
            for kind in Self.lights {
                guard let button = window.standardWindowButton(kind), !button.isHidden else { continue }
                button.isHidden = true
            }
        }

        private func syncTitleBarSafeArea() {
            guard let window, let content = window.contentView else { return }
            let titleBar = web ? max(0, window.frame.height - window.contentLayoutRect.height) : 0
            guard content.additionalSafeAreaInsets.top != -titleBar else { return }
            content.additionalSafeAreaInsets = NSEdgeInsets(top: -titleBar, left: 0, bottom: 0, right: 0)
        }
    }
}

struct WindowDragRegion: NSViewRepresentable {
    func makeNSView(context: Context) -> DragView { DragView() }
    func updateNSView(_ view: DragView, context: Context) {}

    final class DragView: NSView {
        override var mouseDownCanMoveWindow: Bool { true }
        override func mouseDown(with event: NSEvent) {
            if event.clickCount == 2 {
                window?.performZoom(nil)
            } else {
                window?.performDrag(with: event)
            }
        }
    }
}
