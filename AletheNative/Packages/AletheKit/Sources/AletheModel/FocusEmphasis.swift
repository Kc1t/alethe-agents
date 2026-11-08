import CoreGraphics

public struct FocusEmphasis: Equatable, Sendable {
    public struct Axis: Equatable, Sendable {
        public var count: Int
        public var focused: Range<Int>

        public init(count: Int, focused: Range<Int>) {
            self.count = count
            self.focused = focused
        }

        static func track(start: Int, span: Int, count: Int) -> Axis {
            let lower = min(max(0, start), count)
            return Axis(count: count, focused: lower..<min(count, lower + max(1, span)))
        }
    }

    public static let minimumPaneCount = 5
    static let focusedTrackWeight = 3.0
    static let maximumFocusedShare = 0.75

    public var index: Int
    public var area: CGSize
    public var minimum: CGSize
    public var gap: CGFloat

    public init(index: Int, area: CGSize, minimum: CGSize, gap: CGFloat) {
        self.index = index
        self.area = area
        self.minimum = minimum
        self.gap = gap
    }

    public static func applies(toPaneCount count: Int) -> Bool { count >= minimumPaneCount }

    public func weights(_ base: GridWeights, count: Int, mode: PaneLayoutMode, grid: CustomGrid?,
                        ids: [String]) -> GridWeights {
        guard (0..<count).contains(index), let spans = spans(count: count, mode: mode, grid: grid, ids: ids) else {
            return base
        }
        return GridWeights(
            columns: Self.weights(spans.columns, length: area.width, minimum: minimum.width, gap: gap) ?? base.columns,
            rows: Self.weights(spans.rows, length: area.height, minimum: minimum.height, gap: gap) ?? base.rows)
    }

    public static func weights(_ axis: Axis, length: CGFloat, minimum: CGFloat, gap: CGFloat) -> [Double]? {
        let focused = axis.focused.clamped(to: 0..<max(0, axis.count))
        let others = axis.count - focused.count
        guard !focused.isEmpty, others > 0, minimum > 0 else { return nil }
        let available = Double(max(0, length - gap * CGFloat(axis.count - 1)))
        let roomy = available / Double(minimum) - Double(others)
        let capped = Double(others) * maximumFocusedShare / (1 - maximumFocusedShare)
        let total = min(focusedTrackWeight * Double(focused.count), capped, roomy)
        guard total > Double(focused.count) else { return nil }
        let share = total / Double(focused.count)
        return (0..<axis.count).map { focused.contains($0) ? share : 1 }
    }

    private func spans(count: Int, mode: PaneLayoutMode, grid: CustomGrid?,
                       ids: [String]) -> (columns: Axis, rows: Axis)? {
        if mode == .grid, let grid, count > 1 { return gridSpans(grid, ids: ids) }
        if mode == .spotlight || mode == .sidebar, count > 1 {
            return sideSpans(count: count, main: mode == .spotlight ? 0 : 1)
        }
        return autoSpans(count: count)
    }

    private func autoSpans(count: Int) -> (columns: Axis, rows: Axis) {
        let rows = AutoLayout.rows(for: count)
        let columns = rows.contains(AutoLayout.columns) ? AutoLayout.columns : 1
        let row = index / AutoLayout.columns
        let paired = rows.indices.contains(row) && rows[row] == AutoLayout.columns
        let column = paired ? Axis.track(start: index % AutoLayout.columns, span: 1, count: columns)
            : Axis(count: columns, focused: 0..<columns)
        return (column, Axis.track(start: row, span: 1, count: rows.count))
    }

    private func sideSpans(count: Int, main: Int) -> (columns: Axis, rows: Axis) {
        let stackRows = count - 1
        guard index > 0 else {
            return (Axis.track(start: main, span: 1, count: 2), Axis(count: stackRows, focused: 0..<stackRows))
        }
        return (Axis.track(start: 1 - main, span: 1, count: 2), Axis.track(start: index - 1, span: 1, count: stackRows))
    }

    private func gridSpans(_ grid: CustomGrid, ids: [String]) -> (columns: Axis, rows: Axis)? {
        guard ids.indices.contains(index), let cell = grid.cells[ids[index]] else { return nil }
        return (Axis.track(start: cell.col - 1, span: cell.colSpan, count: grid.cols),
                Axis.track(start: cell.row - 1, span: cell.rowSpan, count: grid.rows))
    }
}

extension WorkspaceDocument {
    public func onScreenPaneCount(web: Bool) -> Int {
        let state = workspace
        let open = state.openProjectIDs.compactMap(project)
        if let fullscreen = open.first(where: { $0.id == state.fullscreenProjectID }) {
            return state.isolatedPaneID == nil ? shownPaneCount(fullscreen, web: web) : 1
        }
        if state.flat { return open.reduce(0) { $0 + $1.visiblePanes.count } }
        let collapsed = Set(state.collapsedProjectIDs)
        return open.filter { !collapsed.contains($0.id) }.reduce(0) { $0 + shownPaneCount($1, web: web) }
    }

    private func shownPaneCount(_ project: Project, web: Bool) -> Int {
        guard web, let isolated = activeWorkspaceTab?.webPaneID else { return project.visiblePanes.count }
        return project.panes.contains { $0.id == isolated } ? 1 : 0
    }
}
