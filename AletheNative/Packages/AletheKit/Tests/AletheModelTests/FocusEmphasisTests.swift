@testable import AletheModel
import CoreGraphics
import Testing

@Suite struct FocusEmphasisTrackTests {
    typealias Axis = FocusEmphasis.Axis

    @Test func focusedTrackWeighsThreeTimesTheOthers() {
        #expect(FocusEmphasis.weights(Axis(count: 2, focused: 0..<1), length: 1000, minimum: 100, gap: 0) == [3, 1])
        #expect(FocusEmphasis.weights(Axis(count: 3, focused: 1..<2), length: 1000, minimum: 100, gap: 0) == [1, 3, 1])
    }

    @Test func spanningEveryTrackLeavesTheAxisAlone() {
        #expect(FocusEmphasis.weights(Axis(count: 2, focused: 0..<2), length: 1000, minimum: 100, gap: 0) == nil)
        #expect(FocusEmphasis.weights(Axis(count: 1, focused: 0..<1), length: 1000, minimum: 100, gap: 0) == nil)
    }

    @Test func focusedTracksNeverTakeMoreThanThreeQuarters() {
        let weights = FocusEmphasis.weights(Axis(count: 3, focused: 0..<2), length: 1000, minimum: 100, gap: 0)
        #expect(weights == [1.5, 1.5, 1])
    }

    @Test func otherTracksKeepTheMinimumSize() {
        let weights = FocusEmphasis.weights(Axis(count: 3, focused: 0..<1), length: 400, minimum: 100, gap: 0)
        #expect(weights == [2, 1, 1])
        let sizes = TrackMath.sizes(count: 3, weights: weights ?? [], total: 400, gap: 0)
        #expect(sizes == [200, 100, 100])
    }

    @Test func noRoomMeansNoEmphasis() {
        #expect(FocusEmphasis.weights(Axis(count: 3, focused: 0..<1), length: 300, minimum: 100, gap: 0) == nil)
        #expect(FocusEmphasis.weights(Axis(count: 3, focused: 0..<1), length: 1000, minimum: 0, gap: 0) == nil)
    }

    @Test func gapsAreTakenOutBeforeCheckingTheMinimum() {
        let weights = FocusEmphasis.weights(Axis(count: 3, focused: 0..<1), length: 420, minimum: 100, gap: 10)
        #expect(weights == [2, 1, 1])
    }

    @Test func activatesFromFivePanes() {
        #expect(!FocusEmphasis.applies(toPaneCount: 4))
        #expect(FocusEmphasis.applies(toPaneCount: 5))
    }
}

@Suite struct FocusEmphasisLayoutTests {
    let area = CGSize(width: 1200, height: 900)
    let minimum = CGSize(width: 160, height: 100)

    func emphasis(_ index: Int) -> FocusEmphasis {
        FocusEmphasis(index: index, area: area, minimum: minimum, gap: 0)
    }

    @Test func autoLayoutGrowsTheFocusedColumnAndRow() {
        let weights = emphasis(3).weights(GridWeights(), count: 6, mode: .auto, grid: nil, ids: [])
        #expect(weights.columns == [1, 3])
        #expect(weights.rows == [1, 3, 1])
    }

    @Test func aFullWidthPaneOnlyGrowsItsRow() {
        let base = GridWeights(columns: [0.4, 0.6], rows: [])
        let weights = emphasis(4).weights(base, count: 5, mode: .auto, grid: nil, ids: [])
        #expect(weights.columns == [0.4, 0.6])
        #expect(weights.rows == [1, 1, 3])
    }

    @Test func spotlightMainPaneWidensTheMainColumnOnly() {
        let base = GridWeights(columns: [], rows: [0.1, 0.2, 0.3, 0.4])
        let weights = emphasis(0).weights(base, count: 5, mode: .spotlight, grid: nil, ids: [])
        #expect(weights.columns == [3, 1])
        #expect(weights.rows == [0.1, 0.2, 0.3, 0.4])
    }

    @Test func stackedPaneWidensTheStackAndItsRow() {
        let spotlight = emphasis(2).weights(GridWeights(), count: 5, mode: .spotlight, grid: nil, ids: [])
        #expect(spotlight.columns == [1, 3])
        #expect(spotlight.rows == [1, 3, 1, 1])
        let sidebar = emphasis(0).weights(GridWeights(), count: 5, mode: .sidebar, grid: nil, ids: [])
        #expect(sidebar.columns == [1, 3])
    }

    @Test func customGridUsesTheCellSpan() {
        let grid = CustomGrid(cols: 3, rows: 2, cells: [
            "a": GridCell(col: 1, row: 1, colSpan: 2), "b": GridCell(col: 3, row: 1),
            "c": GridCell(col: 1, row: 2), "d": GridCell(col: 2, row: 2), "e": GridCell(col: 3, row: 2),
        ])
        let ids = ["a", "b", "c", "d", "e"]
        let wide = emphasis(0).weights(GridWeights(), count: 5, mode: .grid, grid: grid, ids: ids)
        #expect(wide.columns == [1.5, 1.5, 1])
        #expect(wide.rows == [3, 1])
        let corner = emphasis(4).weights(GridWeights(), count: 5, mode: .grid, grid: grid, ids: ids)
        #expect(corner.columns == [1, 1, 3])
        #expect(corner.rows == [1, 3])
    }

    @Test func unknownPaneKeepsTheBaseWeights() {
        let base = GridWeights(columns: [0.5, 0.5], rows: [0.2, 0.8])
        #expect(emphasis(9).weights(base, count: 6, mode: .auto, grid: nil, ids: []) == base)
        let grid = CustomGrid.auto(["a", "b"])
        #expect(emphasis(1).weights(base, count: 2, mode: .grid, grid: grid, ids: ["a"]) == base)
    }

    @Test func focusedPaneGetsTheLargestFrame() throws {
        let rect = CGRect(origin: .zero, size: area)
        let weights = emphasis(2).weights(GridWeights(), count: 6, mode: .auto, grid: nil, ids: [])
        let geometry = PaneGridGeometry(count: 6, in: rect, weights: weights, gap: 0, handle: 6)
        let areas = geometry.paneFrames.map { $0.width * $0.height }
        let largest = try #require(areas.max())
        #expect(areas[2] == largest)
        #expect(geometry.paneFrames[2].width == 900)
        #expect(geometry.paneFrames[2].height == 540)
    }
}

@Suite struct OnScreenPaneCountTests {
    func document(panes: [Int]) -> (WorkspaceDocument, [ProjectID]) {
        var doc = WorkspaceDocument()
        let projects = panes.enumerated().map { index, count in
            let project = doc.addProject(name: "p\(index)", folder: "/private/tmp")
            for _ in 0..<count { _ = doc.addPane(to: project, tab: PaneTab(agent: "shell")) }
            return project
        }
        doc.workspace.openProjectIDs = projects
        return (doc, projects)
    }

    @Test func countsEveryOpenProject() {
        let (doc, _) = document(panes: [3, 2])
        #expect(doc.onScreenPaneCount(web: true) == 5)
    }

    @Test func collapsedProjectsAreOffScreen() {
        var (doc, projects) = document(panes: [3, 2])
        doc.workspace.collapsedProjectIDs = [projects[1]]
        #expect(doc.onScreenPaneCount(web: true) == 3)
        doc.workspace.flat = true
        #expect(doc.onScreenPaneCount(web: true) == 5)
    }

    @Test func fullscreenProjectShowsOnlyItsPanes() {
        var (doc, projects) = document(panes: [3, 4])
        doc.workspace.fullscreenProjectID = projects[1]
        #expect(doc.onScreenPaneCount(web: false) == 4)
        doc.workspace.isolatedPaneID = doc.project(projects[1])?.panes.first?.id
        #expect(doc.onScreenPaneCount(web: false) == 1)
    }
}
