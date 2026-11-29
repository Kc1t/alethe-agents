@testable import AletheModel
import Foundation
import Testing

@Suite struct ProjectGridsTests {
    private func sample() -> (WorkspaceDocument, ProjectID, [PaneID]) {
        var doc = WorkspaceDocument()
        let project = doc.addProject(name: "p", folder: "/p")
        let panes = ["one", "two"].compactMap { doc.addPane(to: project, tab: PaneTab(agent: "shell", title: $0)) }
        return (doc, project, panes)
    }

    @Test func namesAreValidated() throws {
        var (doc, project, _) = sample()
        #expect(doc.gridNameProblem("  ", in: project) == .empty)
        #expect(doc.gridNameProblem("Main", in: project) == .reserved)
        #expect(doc.gridNameProblem("Principal", in: project) == .reserved)
        doc.createGrid(named: "Review", in: project)
        #expect(doc.gridNameProblem("review", in: project) == .taken)
        let review = try #require(doc.project(project)?.namedGrids.first?.id)
        #expect(doc.gridNameProblem("Review", in: project, except: review) == nil, "renaming to itself is fine")
    }

    @Test func aNewGridIsShownEmptyAndNewPanesJoinIt() {
        var (doc, project, panes) = sample()
        let grid = doc.createGrid(named: "Review", in: project)
        #expect(doc.project(project)?.shownGridID == grid)
        #expect(doc.project(project)?.visiblePanes.isEmpty == true)
        let added = doc.addPane(to: project, tab: PaneTab(agent: "shell"))
        #expect(doc.project(project)?.visiblePanes.map(\.id) == added.map { [$0] })
        doc.activateGrid(nil, in: project)
        #expect(doc.project(project)?.visiblePanes.map(\.id) == panes)
    }

    @Test func eachGridKeepsItsOwnLayout() throws {
        var (doc, project, _) = sample()
        doc.setLayoutMode(.spotlight, for: project)
        let grid = doc.createGrid(named: "Review", in: project)
        #expect(doc.project(project)?.layout == .auto, "a new grid starts in Auto")
        doc.setLayoutMode(.sidebar, for: project)
        doc.activateGrid(nil, in: project)
        #expect(doc.project(project)?.layout == .spotlight)
        doc.activateGrid(grid, in: project)
        #expect(doc.project(project)?.layout == .sidebar)
        #expect(doc.project(project)?.weightsKey == "\(project.rawValue):\(try #require(grid).rawValue)")
    }

    @Test func movingAPaneAndRevealingIt() throws {
        var (doc, project, panes) = sample()
        let grid = doc.createGrid(named: "Review", in: project)
        doc.activateGrid(nil, in: project)
        doc.movePane(panes[1], toGrid: grid)
        #expect(doc.project(project)?.visiblePanes.map(\.id) == [panes[0]])
        doc.activateTab(try #require(doc.pane(panes[1])?.pane.tabs.first?.id))
        #expect(doc.project(project)?.shownGridID == grid, "activating a hidden pane's tab shows its grid")
    }

    @Test func deletingKeepsOrClosesPanes() throws {
        var (doc, project, panes) = sample()
        let created = doc.createGrid(named: "Review", in: project)
        let grid = try #require(created)
        doc.movePane(panes[0], toGrid: grid)
        doc.deleteGrid(grid, in: project, closingPanes: false)
        #expect(doc.project(project)?.grids == nil)
        #expect(doc.project(project)?.visiblePanes.count == 2, "kept panes go back to the main grid")
        let createdSecond = doc.createGrid(named: "Scratch", in: project)
        let second = try #require(createdSecond)
        doc.movePane(panes[1], toGrid: second)
        doc.deleteGrid(second, in: project, closingPanes: true)
        #expect(doc.project(project)?.panes.map(\.id) == [panes[0]])
    }

    @Test func closingATerminalInAnotherGridLeavesTheShownGridSizesAlone() throws {
        var (doc, project, _) = sample()
        let created = doc.createGrid(named: "Review", in: project)
        let added = doc.addPane(to: project, tab: PaneTab(agent: "shell"))
        let grid = try #require(created)
        let hidden = try #require(added)
        doc.activateGrid(nil, in: project)
        let mainKey = try #require(doc.project(project)?.weightsKey)
        let reviewKey = "\(project.rawValue):\(grid.rawValue)"
        doc.workspace.gridWeights[mainKey] = GridWeights(columns: [2, 1], rows: [1])
        doc.workspace.gridWeights[reviewKey] = GridWeights(columns: [1, 3], rows: [1])
        #expect(doc.project(project)?.weightsKey(of: hidden) == reviewKey)
        doc.closePane(hidden)
        #expect(doc.workspace.gridWeights[mainKey] == GridWeights(columns: [2, 1], rows: [1]))
        #expect(doc.workspace.gridWeights[reviewKey] == nil)
    }

    private struct Archivable {
        var doc: WorkspaceDocument
        let project: ProjectID
        let grid: ProjectGridID
        let pane: PaneID
        let tab: TabID
    }

    private func archivable() throws -> Archivable {
        var (doc, project, _) = sample()
        let created = doc.createGrid(named: "Review", in: project)
        doc.setLayoutMode(.sidebar, for: project)
        let tab = PaneTab(agent: "claude", sessionID: "resume-me")
        let added = doc.addPane(to: project, tab: tab)
        return Archivable(doc: doc, project: project, grid: try #require(created),
                          pane: try #require(added), tab: tab.id)
    }

    @Test func archivingPutsTheGridAwayAndRestoringBringsItBack() throws {
        let fixture = try archivable()
        var doc = fixture.doc
        let project = fixture.project, grid = fixture.grid, pane = fixture.pane, tab = fixture.tab
        doc.archiveGrid(grid, in: project)
        let archived = try #require(doc.project(project))
        #expect(archived.shownGridID == nil)
        #expect(archived.openGrids.isEmpty)
        #expect(archived.archivedGrids.map(\.id) == [grid])
        #expect(!archived.visiblePanes.contains { $0.id == pane }, "its terminals do not fall into Main")
        #expect(!archived.panes(in: nil).contains { $0.id == pane })
        #expect(doc.disabledTabIDs == [tab], "its processes are suspended")
        #expect(doc.pane(pane)?.pane.disabled == nil)
        #expect(doc.workspace.focusedPaneID != pane)
        doc.activateGrid(grid, in: project)
        #expect(doc.project(project)?.shownGridID == nil, "an archived grid is restored, not activated")
        #expect(doc.gridNameProblem("Review", in: project) == .taken)

        doc.restoreGrid(grid, in: project)
        let restored = try #require(doc.project(project))
        #expect(restored.shownGridID == grid)
        #expect(restored.layout == .sidebar)
        #expect(restored.visiblePanes.map(\.id) == [pane])
        #expect(restored.visiblePanes.first?.activeTab?.sessionID == "resume-me")
        #expect(doc.disabledTabIDs.isEmpty)
        #expect(restored.grids?.first?.archived == nil)
    }

    @Test func goingToAnArchivedTerminalRestoresItsGrid() throws {
        let fixture = try archivable()
        let base = fixture.doc
        let project = fixture.project, grid = fixture.grid, pane = fixture.pane, tab = fixture.tab
        for visit: (inout WorkspaceDocument) -> Void in [
            { $0.activateTab(tab) }, { $0.focusWebPane(pane) }, { $0.openWebPane(pane) },
        ] {
            var doc = base
            doc.archiveGrid(grid, in: project)
            visit(&doc)
            #expect(doc.project(project)?.archivedGrids.isEmpty == true)
        }
    }

    @Test func archivingClosesTheGridsIndividualTabs() throws {
        let fixture = try archivable()
        var doc = fixture.doc
        let project = fixture.project, grid = fixture.grid, pane = fixture.pane
        doc.openWebPane(pane)
        doc.archiveGrid(grid, in: project)
        #expect(!doc.workspace.tabs.contains { $0.webPaneID == pane })
        #expect(!doc.workspace.closedTabs.contains { $0.webPaneID == pane })
        #expect(doc.workspace.selectedProjectID == project)
        #expect(doc.workspace.isolatedPaneID == nil)
    }

    @Test func archivedGridsSurviveTheWebProjectFileAndOlderGridsDecode() throws {
        let fixture = try archivable()
        var doc = fixture.doc
        let project = fixture.project, grid = fixture.grid
        doc.archiveGrid(grid, in: project)
        let file = try WebProjectFile.data(try #require(doc.project(project)))
        #expect(try WebProjectFile.decode(file).archivedGrids.map(\.id) == [grid])
        let older = try JSONDecoder().decode(ProjectGrid.self, from: Data(#"{"id":"g","name":"Old"}"#.utf8))
        #expect(!older.isArchived)
    }

    @Test func gridsAreReorderedAndKeepTheirOrderInTheWebProjectFile() throws {
        var (doc, project, _) = sample()
        for name in ["a", "b", "c"] { doc.createGrid(named: name, in: project) }
        let ids = try #require(doc.project(project)).namedGrids.map(\.id)
        let names = { (doc: WorkspaceDocument) in doc.project(project)?.namedGrids.map(\.name) }
        doc.moveGrid(ids[2], before: ids[0], in: project)
        #expect(names(doc) == ["c", "a", "b"])
        doc.moveGrid(ids[2], before: nil, in: project)
        #expect(names(doc) == ["a", "b", "c"])
        doc.moveGrid(ids[0], before: ids[0], in: project)
        doc.moveGrid(ProjectGridID(rawValue: "gone"), before: ids[0], in: project)
        #expect(names(doc) == ["a", "b", "c"])
        doc.moveGrid(ids[0], before: ids[2], in: project)
        #expect(doc.project(project)?.shownGridID == ids[2], "reordering does not switch grids")
        let file = try WebProjectFile.data(try #require(doc.project(project)))
        #expect(try WebProjectFile.decode(file).namedGrids.map(\.name) == ["b", "a", "c"])
    }

    @Test func draggingATabSlidesTheTabsItPassesAndStaysInTheRow() throws {
        let ids = ["a", "b", "c"].map { ProjectGridID(rawValue: $0) }
        let edges: [(Double, Double)] = [(0, 80), (84, 184), (188, 248)]
        let tabs = zip(ids, edges).map { GridTabOrder.Tab(id: $0, minX: $1.0, maxX: $1.1) }
        let slide = { (index: Int, translation: Double) throws in
            try #require(GridTabOrder.slide(ids[index], translation: translation, tabs: tabs))
        }
        #expect(try !slide(0, 40).moves)
        let right = try slide(0, 60)
        #expect(right.offsets == [ids[1]: -84])
        #expect(right.settled == 104)
        #expect(right.before == ids[2])
        let end = try slide(0, 900)
        #expect(end.translation == 168, "the tab stays in the row")
        #expect(end.settled == 168)
        #expect(end.before == nil && end.moves)
        let left = try slide(2, -900)
        #expect(left.translation == -188)
        #expect(left.offsets == [ids[0]: 64, ids[1]: 64])
        #expect(left.before == ids[0])
        #expect(try slide(1, -900).before == ids[0])
        #expect(GridTabOrder.slide(ProjectGridID(rawValue: "gone"), translation: 9, tabs: tabs) == nil)
    }

    @Test func olderPanesAndProjectsDecodeWithoutGrids() throws {
        let pane = try JSONDecoder().decode(Pane.self, from: Data(#"{"id":"x","content":{"kind":"terminal"},"tabs":[]}"#.utf8))
        #expect(pane.gridID == nil)
    }
}
