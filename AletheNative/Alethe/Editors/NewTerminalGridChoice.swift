import AletheModel

struct NewTerminalGridChoice: Equatable {
    enum Target: Hashable {
        case main
        case grid(ProjectGridID)
        case new
    }

    var target: Target
    var newName = ""

    init(_ grid: ProjectGridID?) {
        target = grid.map(Target.grid) ?? .main
    }

    var isNew: Bool { target == .new }

    var existingGrid: ProjectGridID? {
        guard case .grid(let id) = target else { return nil }
        return id
    }

    func nameProblem(in document: WorkspaceDocument, project: ProjectID) -> WorkspaceDocument.GridNameProblem? {
        guard isNew else { return nil }
        return document.gridNameProblem(newName, in: project)
    }
}

extension WorkspaceDocument {
    mutating func showGrid(for choice: NewTerminalGridChoice, in projectID: ProjectID) {
        if choice.isNew {
            createGrid(named: choice.newName, in: projectID)
            return
        }
        if choice.existingGrid != project(projectID)?.shownGridID { activateGrid(choice.existingGrid, in: projectID) }
    }
}
