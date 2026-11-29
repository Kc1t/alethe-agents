import AletheModel
import AppKit
import SwiftUI

@MainActor final class SidebarDropGeometry {
    private struct Entry {
        let target: SidebarWebDropTarget
        let unit: CGFloat
        weak var view: NSView?
    }

    private var entries: [UUID: Entry] = [:]
    private var tokens: [ObjectIdentifier: UUID] = [:]
    private weak var cachedScroll: NSScrollView?
    weak var surface: NSView?

    func register(_ token: UUID, target: SidebarWebDropTarget, unit: CGFloat, view: NSView) {
        let key = ObjectIdentifier(view)
        if let previous = tokens[key], previous != token, let stale = entries[previous]?.view, stale === view {
            entries[previous] = nil
        }
        tokens[key] = token
        entries[token] = Entry(target: target, unit: unit, view: view)
    }

    func unregister(_ token: UUID) {
        if let view = entries[token]?.view, tokens[ObjectIdentifier(view)] == token {
            tokens[ObjectIdentifier(view)] = nil
        }
        entries[token] = nil
    }

    private func local(_ view: NSView) -> CGRect? {
        guard let surface, surface.window != nil, view.window === surface.window, !view.isHiddenOrHasHiddenAncestor,
              view.bounds.width > 0, view.bounds.height > 0 else { return nil }
        var rect = surface.convert(view.bounds, from: view)
        if !surface.isFlipped { rect.origin.y = surface.bounds.height - rect.maxY }
        return rect
    }

    func rect(of token: UUID) -> CGRect? { entries[token]?.view.flatMap(local) }

    #if DEBUG
    var pointerOverride: CGPoint?
    #endif

    func screenPointer() -> CGPoint {
        #if DEBUG
        if let point = pointerOverride, let surface, let window = surface.window {
            let local = CGPoint(x: point.x, y: surface.isFlipped ? point.y : surface.bounds.height - point.y)
            return window.convertPoint(toScreen: surface.convert(local, to: nil))
        }
        #endif
        return NSEvent.mouseLocation
    }

    func pointer() -> CGPoint? {
        guard let surface, let window = surface.window else { return nil }
        var point = surface.convert(window.convertPoint(fromScreen: screenPointer()), from: nil)
        if !surface.isFlipped { point.y = surface.bounds.height - point.y }
        return point
    }

    func regions() -> [SidebarDropRegion] {
        var result: [SidebarDropRegion] = []
        entries = entries.filter { $0.value.view != nil }
        for entry in entries.values {
            guard let view = entry.view, let hit = local(view) else { continue }
            let top: CGFloat
            let bottom: CGFloat
            if case .project = entry.target {
                (top, bottom) = (6 * entry.unit, 0)
            } else if case .groupHeader = entry.target {
                (top, bottom) = (max(0, hit.height - 26 * entry.unit), 2 * entry.unit)
            } else {
                (top, bottom) = (0, 0)
            }
            result.append(SidebarDropRegion(
                target: entry.target, hit: hit,
                visual: CGRect(x: hit.minX, y: hit.minY + top, width: hit.width,
                               height: max(0, hit.height - top - bottom))))
        }
        return result
    }

    func autoscroll(pointer: CGPoint, unit: CGFloat) {
        guard let surface, let scroll = scrollView() else { return }
        let size = surface.bounds.size
        guard size.height > 0, pointer.x > -20 * unit, pointer.x < size.width + 20 * unit else { return }
        let zone = min(size.height * 0.2, 80 * unit)
        let fromBottom = size.height - pointer.y
        let direction: CGFloat
        if pointer.y < zone {
            direction = -(1 - max(pointer.y, 0) / zone)
        } else if fromBottom < zone {
            direction = 1 - max(fromBottom, 0) / zone
        } else {
            return
        }
        guard let document = scroll.documentView else { return }
        let clip = scroll.contentView
        let insets = scroll.contentInsets
        let lowest = -insets.top
        let highest = max(lowest, document.bounds.height - clip.bounds.height + insets.bottom)
        let y = min(max(clip.bounds.origin.y + direction * 14 * unit, lowest), highest)
        guard y != clip.bounds.origin.y else { return }
        clip.scroll(to: NSPoint(x: clip.bounds.origin.x, y: y))
        scroll.reflectScrolledClipView(clip)
    }

    private func scrollView() -> NSScrollView? {
        if let cachedScroll, cachedScroll.window != nil { return cachedScroll }
        guard let surface else { return nil }
        let area = surface.bounds.width * surface.bounds.height
        var ancestor = surface.superview
        while let root = ancestor {
            var queue = [root]
            while !queue.isEmpty {
                let view = queue.removeFirst()
                if let scroll = view as? NSScrollView {
                    let overlap = surface.convert(scroll.bounds, from: scroll).intersection(surface.bounds)
                    if overlap.width * overlap.height > area * 0.5 {
                        cachedScroll = scroll
                        return scroll
                    }
                }
                queue.append(contentsOf: view.subviews)
            }
            ancestor = root.superview
        }
        return nil
    }
}

struct SidebarDropProbe: NSViewRepresentable {
    let token: UUID
    let target: SidebarWebDropTarget
    let geometry: SidebarDropGeometry?
    let unit: CGFloat

    final class View: NSView {
        var token: UUID?
        weak var geometry: SidebarDropGeometry?
        override func hitTest(_ point: NSPoint) -> NSView? { nil }
    }

    func makeNSView(context: Context) -> View { View() }

    func updateNSView(_ view: View, context: Context) {
        view.token = token
        view.geometry = geometry
        geometry?.register(token, target: target, unit: unit, view: view)
    }

    static func dismantleNSView(_ view: View, coordinator: ()) {
        if let token = view.token { MainActor.assumeIsolated { view.geometry?.unregister(token) } }
    }
}

struct SidebarDropSurfaceProbe: NSViewRepresentable {
    let geometry: SidebarDropGeometry

    final class View: NSView {
        override func hitTest(_ point: NSPoint) -> NSView? { nil }
    }

    func makeNSView(context: Context) -> View {
        let view = View()
        geometry.surface = view
        #if DEBUG
        if SidebarScrollSelfTest.enabled { Task { await SidebarScrollSelfTest.run(geometry: geometry) } }
        #endif
        return view
    }

    func updateNSView(_ view: View, context: Context) { geometry.surface = view }
}
