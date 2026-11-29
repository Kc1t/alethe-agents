#if DEBUG
import AletheModel
import AppKit

@MainActor
enum ProjectGridTabsSelfTest {
    static var enabled: Bool { UserDefaults.standard.bool(forKey: "debug.gridTabsSelfTest") }

    private struct Bar {
        let window: NSWindow
        let tabs: [WebMenuTriggerView]
    }

    static func run(names: @escaping () -> [String], shown: @escaping () -> String?) async {
        try? await Task.sleep(for: .seconds(3))
        var report = ["\(Date()) grid tabs self-test"]
        defer { write(report) }
        guard let bar = findBar() else {
            report.append("FAIL no tab bar")
            return
        }
        report.append("key=\(bar.window.isKeyWindow) active=\(NSApp.isActive) names=\(names())")
        await drag(0, by: 150, bar: bar, label: "first tab past the second", report: &report)
        report.append("names=\(names()) shown=\(shown() ?? "main")")
        await drag(1, by: 12, bar: bar, label: "small move", report: &report)
        report.append("names=\(names()) shown=\(shown() ?? "main")")
        await drag(2, by: -400, bar: bar, label: "last tab to the start", report: &report)
        report.append("names=\(names()) shown=\(shown() ?? "main")")
        await drag(0, by: 900, bar: bar, label: "first tab far right", report: &report)
        report.append("names=\(names()) shown=\(shown() ?? "main")")
        if let bar = findBar(), let tab = bar.tabs.dropFirst().first {
            let point = center(tab)
            send(.leftMouseDown, point, bar.window)
            send(.leftMouseUp, point, bar.window)
            try? await Task.sleep(for: .milliseconds(400))
            report.append("after click shown=\(shown() ?? "main")")
        }
    }

    private static func drag(_ index: Int, by distance: CGFloat, bar: Bar, label: String,
                             report: inout [String]) async {
        guard let bar = findBar(), bar.tabs.count > index + 1 else {
            report.append("FAIL \(label): no tab \(index)")
            return
        }
        let start = center(bar.tabs[index + 1])
        report.append("drag \(label) start=\(positions(bar))")
        send(.leftMouseDown, start, bar.window)
        try? await Task.sleep(for: .milliseconds(40))
        for step in 1...15 {
            let x = start.x + distance * CGFloat(step) / 15
            send(.leftMouseDragged, CGPoint(x: x, y: start.y), bar.window)
            try? await Task.sleep(for: .milliseconds(25))
            report.append("  moved=\(Int(x - start.x)) \(positions(bar))")
        }
        send(.leftMouseUp, CGPoint(x: start.x + distance, y: start.y), bar.window)
        for delay in [10, 40, 80, 150, 400] {
            try? await Task.sleep(for: .milliseconds(delay))
            report.append("  released+\(delay) \(positions(bar))")
        }
    }

    private static func findBar() -> Bar? {
        let triggers = WebMenuTriggerView.registry.allObjects.filter { $0.window?.isVisible == true }
        for bar in triggers {
            let rect = bar.convert(bar.bounds, to: nil)
            let height = rect.height * 24 / 34
            let tabs = triggers.filter {
                let frame = $0.convert($0.bounds, to: nil)
                return $0 !== bar && abs(frame.height - height) < 1 && frame.midY > rect.minY && frame.midY < rect.maxY
                    && frame.minX > rect.minX
            }.sorted { center($0).x < center($1).x }
            if tabs.count > 3, rect.width > 300, let window = bar.window { return Bar(window: window, tabs: tabs) }
        }
        return nil
    }

    private static func center(_ view: NSView) -> CGPoint {
        let rect = view.convert(view.bounds, to: nil)
        return CGPoint(x: rect.midX, y: rect.midY)
    }

    private static func positions(_ bar: Bar) -> [Int] {
        bar.tabs.map { Int($0.convert($0.bounds, to: nil).minX) }
    }

    private static func send(_ type: NSEvent.EventType, _ point: CGPoint, _ window: NSWindow) {
        guard let event = NSEvent.mouseEvent(with: type, location: point, modifierFlags: [],
            timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil,
            eventNumber: 0, clickCount: 1, pressure: type == .leftMouseUp ? 0 : 1) else { return }
        window.sendEvent(event)
    }

    private static func write(_ lines: [String]) {
        let root = UserDefaults.standard.string(forKey: "AletheDataRoot") ?? NSTemporaryDirectory()
        let url = URL(filePath: root).appending(path: "grid-tabs-selftest.log")
        try? Data((lines.joined(separator: "\n") + "\n").utf8).write(to: url)
    }
}
#endif
