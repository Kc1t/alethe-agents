import Foundation

public enum GridTabOrder {
    public struct Tab: Equatable, Sendable {
        public let id: ProjectGridID
        public let minX: Double
        public let maxX: Double

        public init(id: ProjectGridID, minX: Double, maxX: Double) {
            self.id = id
            self.minX = minX
            self.maxX = maxX
        }

        var midX: Double { (minX + maxX) / 2 }
    }

    public struct Slide: Equatable, Sendable {
        public let translation: Double
        public let settled: Double
        public let offsets: [ProjectGridID: Double]
        public let before: ProjectGridID?

        public var moves: Bool { !offsets.isEmpty }
    }

    public static func slide(_ dragged: ProjectGridID, translation: Double, tabs: [Tab]) -> Slide? {
        guard let from = tabs.firstIndex(where: { $0.id == dragged }), let first = tabs.first, let last = tabs.last
        else { return nil }
        let tab = tabs[from]
        let clamped = min(max(translation, first.minX - tab.minX), last.maxX - tab.maxX)
        let passed = clamped < 0
            ? tabs[..<from].filter { $0.midX > tab.minX + clamped }
            : tabs[(from + 1)...].filter { $0.midX < tab.maxX + clamped }
        guard let nearest = passed.first, let farthest = passed.last else {
            return Slide(translation: clamped, settled: 0, offsets: [:], before: nil)
        }
        let left = clamped < 0
        let gap = left ? tab.minX - farthest.maxX : nearest.minX - tab.maxX
        let shift = (tab.maxX - tab.minX + gap) * (left ? 1 : -1)
        let next = from + passed.count + 1
        return Slide(translation: clamped, settled: left ? nearest.minX - tab.minX : farthest.maxX - tab.maxX,
                     offsets: Dictionary(uniqueKeysWithValues: passed.map { ($0.id, shift) }),
                     before: left ? nearest.id : next < tabs.count ? tabs[next].id : nil)
    }
}

extension WorkspaceDocument {
    public mutating func moveGrid(_ gridID: ProjectGridID, before target: ProjectGridID?, in projectID: ProjectID) {
        guard gridID != target, let grids = project(projectID)?.namedGrids,
              let moving = grids.first(where: { $0.id == gridID }) else { return }
        var reordered = grids.filter { $0.id != gridID }
        let index = target.flatMap { id in reordered.firstIndex { $0.id == id } } ?? reordered.count
        reordered.insert(moving, at: index)
        guard reordered != grids else { return }
        updateProject(projectID) { $0.grids = reordered }
    }
}
