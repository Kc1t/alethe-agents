import Foundation

public struct SidebarGridTarget: Equatable, Sendable {
    public let grid: ProjectGridID?

    public init(_ grid: ProjectGridID?) {
        self.grid = grid
    }
}

public struct SidebarGridSection: Equatable, Sendable {
    public let target: SidebarGridTarget
    public let rect: CGRect
}

struct SidebarGridSections {
    private let headers: [SidebarDropRegion]
    private let rows: [SidebarDropRegion]

    init(headers: [SidebarDropRegion], rows: [SidebarDropRegion]) {
        self.headers = headers.sorted { $0.visual.minY < $1.visual.minY }
        self.rows = rows
    }

    func section(containing row: SidebarDropRegion) -> SidebarGridSection? {
        guard let index = headers.lastIndex(where: { $0.visual.minY <= row.visual.minY }),
              case .gridHeader(_, let grid) = headers[index].target else { return nil }
        let start = headers[index].visual.minY
        let end = headers.indices.contains(index + 1) ? headers[index + 1].visual.minY : .infinity
        let members = rows.filter { $0.visual.minY >= start && $0.visual.minY < end }
        let rect = members.reduce(headers[index].visual) { $0.union($1.visual) }
        return SidebarGridSection(target: SidebarGridTarget(grid), rect: rect)
    }
}

extension SidebarWebDropTarget {
    public var terminalsOwner: ProjectID? {
        if case .terminals(let id) = self { return id }
        if case .gridHeader(let id, _) = self { return id }
        return nil
    }
}

extension WorkspaceDocument {
    public mutating func moveWebPane(_ id: PaneID, to target: ProjectID, grid: SidebarGridTarget?) {
        moveWebPane(id, to: target)
        if let grid { movePane(id, toGrid: grid.grid) }
    }
}
