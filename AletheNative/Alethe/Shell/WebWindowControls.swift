import AletheDesign
import AppKit
import SwiftUI

struct WebWindowControls: View {
    @Environment(\.metrics) private var metrics
    @Environment(\.controlActiveState) private var activeState
    @State private var window = WindowReference()
    @State private var hovering = false
    @State private var isFullScreen = false
    @State private var minimizesAfterExit = false

    static func trailingEdge(_ metrics: Metrics) -> CGFloat { metrics.size(WindowControlMetrics.groupWidth) }

    var body: some View {
        HStack(spacing: metrics.size(WindowControlMetrics.spacing)) {
            control(.close, label: "chrome.window.close", action: close) { glyph("xmark") }
            control(.minimize, label: "chrome.window.minimize", action: minimize) { glyph("minus") }
            control(.zoom, label: isFullScreen ? "chrome.window.exitFullScreen" : "chrome.window.enterFullScreen",
                    action: zoom) {
                ZStack {
                    glyph("arrow.up.left.and.arrow.down.right").opacity(isFullScreen ? 0 : 1)
                    glyph("arrow.down.right.and.arrow.up.left").opacity(isFullScreen ? 1 : 0)
                }
            }
        }
        .padding(.leading, metrics.size(WindowControlMetrics.leading))
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
        .background(WindowReader(reference: window) { isFullScreen = $0 })
        .onReceive(NotificationCenter.default.publisher(for: NSWindow.didEnterFullScreenNotification)) { note in
            if note.object as? NSWindow === window.value { isFullScreen = true }
        }
        .onReceive(NotificationCenter.default.publisher(for: NSWindow.didExitFullScreenNotification)) { note in
            guard note.object as? NSWindow === window.value else { return }
            isFullScreen = false
            if minimizesAfterExit {
                minimizesAfterExit = false
                window.value?.miniaturize(nil)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("chrome.windowControls")
    }

    private func control(_ kind: WindowControlKind, label: LocalizedStringKey, action: @escaping () -> Void,
                         @ViewBuilder glyph: () -> some View) -> some View {
        Button(action: action) { glyph() }
            .buttonStyle(AletheWindowControlStyle(kind: kind, showsGlyph: hovering, isActive: activeState != .inactive))
            .accessibilityLabel(Text(label))
            .accessibilityIdentifier("chrome.window.\(kind.rawValue)")
    }

    private func glyph(_ symbol: String) -> some View {
        let side = metrics.size(WindowControlMetrics.diameter)
        return Image(systemName: symbol)
            .font(metrics.font(size: WindowControlMetrics.glyph, weight: .bold))
            .frame(width: side, height: side)
            .accessibilityHidden(true)
    }

    private func close() { window.value?.performClose(nil) }

    private func minimize() {
        guard let target = window.value else { return }
        guard target.styleMask.contains(.fullScreen) else {
            target.miniaturize(nil)
            return
        }
        minimizesAfterExit = true
        target.toggleFullScreen(nil)
    }

    private func zoom() {
        guard let target = window.value else { return }
        if NSEvent.modifierFlags.contains(.option), !target.styleMask.contains(.fullScreen) {
            target.zoom(nil)
        } else {
            target.toggleFullScreen(nil)
        }
    }
}

@MainActor
private final class WindowReference {
    weak var value: NSWindow?
}

private struct WindowReader: NSViewRepresentable {
    let reference: WindowReference
    let onAttach: (Bool) -> Void

    func makeNSView(context: Context) -> ReaderView { ReaderView(reference: reference, onAttach: onAttach) }

    func updateNSView(_ view: ReaderView, context: Context) {
        view.onAttach = onAttach
        if view.reference !== reference {
            view.reference = reference
            view.publish()
        }
    }

    final class ReaderView: NSView {
        var reference: WindowReference
        var onAttach: (Bool) -> Void

        init(reference: WindowReference, onAttach: @escaping (Bool) -> Void) {
            self.reference = reference
            self.onAttach = onAttach
            super.init(frame: .zero)
        }

        @available(*, unavailable)
        required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

        override func hitTest(_ point: NSPoint) -> NSView? { nil }

        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            publish()
        }

        func publish() {
            reference.value = window
            let fullScreen = window?.styleMask.contains(.fullScreen) ?? false
            let report = onAttach
            Task { @MainActor in report(fullScreen) }
        }
    }
}
