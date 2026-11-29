#if DEBUG
import AppKit

@MainActor
enum SidebarScrollSelfTest {
    static var enabled: Bool { UserDefaults.standard.bool(forKey: "debug.sidebarScrollSelfTest") }

    private struct Sample {
        let wheel: CGFloat
        let origin: CGFloat
        let height: CGFloat
    }

    static func run(geometry: SidebarDropGeometry) async {
        try? await Task.sleep(for: .seconds(3))
        var report = ["\(Date()) sidebar scroll self-test"]
        defer { write(report) }
        guard let surface = geometry.surface, let scroll = findScroll(from: surface),
              let document = scroll.documentView else {
            report.append("FAIL no scroll view")
            return
        }
        let table = document as? NSTableView
        report.append("document=\(type(of: document)) rows=\(table?.numberOfRows ?? -1) "
            + "height=\(Int(document.bounds.height)) clip=\(Int(scroll.contentView.bounds.height))")
        snapshot(scroll)
        guard document.bounds.height > scroll.contentView.bounds.height else {
            report.append("FAIL nothing to scroll")
            return
        }
        var samples: [Sample] = []
        for wheel in Array(repeating: CGFloat(-24), count: 90) + Array(repeating: CGFloat(24), count: 90) {
            guard let event = wheelEvent(wheel) else {
                report.append("FAIL no wheel event")
                return
            }
            scroll.scrollWheel(with: event)
            try? await Task.sleep(for: .milliseconds(24))
            samples.append(Sample(wheel: wheel, origin: scroll.contentView.bounds.origin.y,
                                  height: document.bounds.height))
        }
        summarize(samples, report: &report)
    }

    private static func summarize(_ samples: [Sample], report: inout [String]) {
        var reversals = 0
        var heightChanges = 0
        var worst: CGFloat = 0
        for (previous, current) in zip(samples, samples.dropFirst()) {
            let moved = current.origin - previous.origin
            if moved * -current.wheel < -0.5 { reversals += 1 }
            if abs(current.height - previous.height) > 0.5 { heightChanges += 1 }
            if abs(moved) > 0.5 { worst = max(worst, abs(moved + current.wheel)) }
            report.append(String(format: "wheel=%+.0f origin=%.1f moved=%+.1f height=%.1f",
                                 current.wheel, current.origin, moved, current.height))
        }
        let passed = reversals == 0 && heightChanges == 0
        report.append("\(passed ? "PASS" : "FAIL") reversals=\(reversals) heightChanges=\(heightChanges) "
            + String(format: "worstStepError=%.1f", worst))
    }

    private static func wheelEvent(_ delta: CGFloat) -> NSEvent? {
        CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: Int32(delta), wheel2: 0, wheel3: 0)
            .flatMap(NSEvent.init(cgEvent:))
    }

    private static func findScroll(from surface: NSView) -> NSScrollView? {
        var ancestor = surface.superview
        while let root = ancestor {
            var queue = [root]
            while !queue.isEmpty {
                let view = queue.removeFirst()
                if let scroll = view as? NSScrollView, scroll.hasVerticalScroller { return scroll }
                queue.append(contentsOf: view.subviews)
            }
            ancestor = root.superview
        }
        return nil
    }

    private static func snapshot(_ view: NSView) {
        guard let bitmap = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { return }
        view.cacheDisplay(in: view.bounds, to: bitmap)
        let root = UserDefaults.standard.string(forKey: "AletheDataRoot") ?? NSTemporaryDirectory()
        try? bitmap.representation(using: .png, properties: [:])?
            .write(to: URL(filePath: root).appending(path: "sidebar-scroll-selftest.png"))
    }

    private static func write(_ lines: [String]) {
        let root = UserDefaults.standard.string(forKey: "AletheDataRoot") ?? NSTemporaryDirectory()
        let url = URL(filePath: root).appending(path: "sidebar-scroll-selftest.log")
        try? Data((lines.joined(separator: "\n") + "\n").utf8).write(to: url)
    }
}
#endif
