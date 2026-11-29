import Foundation

extension Project {
    public var openGrids: [ProjectGrid] { namedGrids.filter { !$0.isArchived } }
    public var archivedGrids: [ProjectGrid] { namedGrids.filter(\.isArchived) }

    public func isArchived(_ pane: Pane) -> Bool {
        pane.gridID.map { id in archivedGrids.contains { $0.id == id } } ?? false
    }
}

extension ProjectGrid {
    public var isArchived: Bool { archived == true }
}

extension WorkspaceDocument {
    public mutating func archiveGrid(_ gridID: ProjectGridID, in projectID: ProjectID) {
        guard let project = project(projectID), project.openGrids.contains(where: { $0.id == gridID }) else { return }
        setArchived(true, gridID, in: projectID)
        let members = Set(project.panes.filter { $0.gridID == gridID }.map(\.id))
        workspace.closedTabs.removeAll { $0.webPaneID.map(members.contains) == true }
        let individual = workspace.tabs.filter { $0.webPaneID.map(members.contains) == true }
        let wasActive = individual.contains { $0.id == workspace.activeTabID }
        for tab in individual { closeWorkspaceTab(tab.id) }
        workspace.closedTabs.removeAll { $0.webPaneID.map(members.contains) == true }
        if wasActive { openWebProject(projectID) }
        if let isolated = workspace.isolatedPaneID, members.contains(isolated) { workspace.isolatedPaneID = nil }
        if let focused = workspace.focusedPaneID, members.contains(focused) {
            workspace.focusedPaneID = self.project(projectID)?.visiblePanes.first?.id
        }
    }

    public mutating func restoreGrid(_ gridID: ProjectGridID, in projectID: ProjectID) {
        guard project(projectID)?.archivedGrids.contains(where: { $0.id == gridID }) == true else { return }
        setArchived(false, gridID, in: projectID)
        activateGrid(gridID, in: projectID)
    }

    mutating func restoreGrid(holding paneID: PaneID) {
        guard let (project, pane) = pane(paneID), project.isArchived(pane), let grid = pane.gridID else { return }
        setArchived(false, grid, in: project.id)
    }

    private mutating func setArchived(_ archived: Bool, _ gridID: ProjectGridID, in projectID: ProjectID) {
        updateProject(projectID) { project in
            guard let index = project.grids?.firstIndex(where: { $0.id == gridID }) else { return }
            project.grids?[index].archived = archived ? true : nil
            if archived, project.activeGridID == gridID { project.activeGridID = nil }
        }
    }
}
