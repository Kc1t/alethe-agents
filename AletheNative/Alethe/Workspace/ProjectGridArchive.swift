import AletheDesign
import AletheModel
import SwiftUI

@MainActor
enum ProjectGridArchive {
    static func archive(_ grid: ProjectGridID, in project: ProjectID, environment: AppEnvironment,
                        workspace: WorkspaceModel, undoManager: UndoManager?) {
        guard isWorking(grid, in: project, environment: environment, workspace: workspace) else {
            apply(grid, in: project, workspace: workspace, undoManager: undoManager)
            return
        }
        Task {
            await confirmAndArchive(grid, in: project, environment: environment, workspace: workspace,
                                    undoManager: undoManager)
        }
    }

    static func isWorking(_ grid: ProjectGridID, in project: ProjectID, environment: AppEnvironment,
                          workspace: WorkspaceModel) -> Bool {
        let tabs = workspace.document.project(project)?.panes(in: grid).flatMap(\.tabs) ?? []
        return tabs.contains { environment.terminals.activity[$0.id] == .working }
    }

    static func confirmAndArchive(_ grid: ProjectGridID, in project: ProjectID, environment: AppEnvironment,
                                  workspace: WorkspaceModel, undoManager: UndoManager?) async {
        guard let name = workspace.document.project(project)?.gridName(grid) else { return }
        guard await WebDialogCenter.shared.confirm(format("projectGrid.web.confirmArchive", name),
            confirmTitle: String(localized: "projectGrid.web.archive")) else { return }
        apply(grid, in: project, workspace: workspace, undoManager: undoManager)
    }

    static func apply(_ grid: ProjectGridID, in project: ProjectID, workspace: WorkspaceModel,
                      undoManager: UndoManager?) {
        workspace.update(undoManager: undoManager, actionName: String(localized: "undo.archiveGrid")) {
            $0.archiveGrid(grid, in: project)
        }
    }

    static func restore(_ grid: ProjectGridID, in project: ProjectID, environment: AppEnvironment,
                        workspace: WorkspaceModel, undoManager: UndoManager?) {
        workspace.update(undoManager: undoManager, actionName: String(localized: "undo.restoreGrid")) {
            $0.restoreGrid(grid, in: project)
        }
        environment.showingHome = false
    }
}

struct SidebarArchivedGrids: View {
    let project: Project
    let actions: SidebarActions
    @Environment(\.metrics) private var metrics
    @Environment(\.theme) private var theme
    @State private var expanded = false

    var body: some View {
        Button { expanded.toggle() } label: {
            HStack(spacing: metrics.size(9)) {
                Image(systemName: "chevron.right").font(metrics.font(size: 8, weight: .semibold))
                    .rotationEffect(.degrees(expanded ? 90 : 0))
                    .frame(width: metrics.size(15), height: metrics.size(18))
                Text(verbatim: format("projectGrid.web.archived", project.archivedGrids.count)).lineLimit(1)
                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .font(metrics.font(size: 10.5, weight: .medium))
        .foregroundStyle(theme[.fgFaint])
        .padding(.leading, -metrics.size(12))
        .modifier(SidebarWebRow(kind: .terminal))
        .accessibilityIdentifier("sidebar.archivedGrids")
        if expanded {
            ForEach(project.archivedGrids) { grid in
                SidebarArchivedGridRow(grid: grid, project: project, actions: actions)
            }
        }
    }
}

private struct SidebarArchivedGridRow: View {
    let grid: ProjectGrid
    let project: Project
    let actions: SidebarActions
    @Environment(AppEnvironment.self) private var environment
    @Environment(\.metrics) private var metrics
    @Environment(\.theme) private var theme

    var body: some View {
        HStack(spacing: metrics.size(6)) {
            Image(systemName: "archivebox").font(metrics.font(size: 10))
            Text(verbatim: grid.name).lineLimit(1)
            Text(verbatim: String(project.panes(in: grid.id).count)).foregroundStyle(theme[.fgFaint])
            Spacer(minLength: 0)
            Button("projectGrid.web.restore", action: restore)
                .buttonStyle(.plain)
                .foregroundStyle(theme[.accent])
                .accessibilityIdentifier("sidebar.grid.restore.\(grid.id.rawValue)")
        }
        .font(metrics.font(size: 11))
        .foregroundStyle(theme[.fgMuted])
        .modifier(SidebarWebRow(kind: .terminal))
        .webContextMenu {
            SidebarMenuButton("projectGrid.web.restore", symbol: "arrow.uturn.backward", action: restore)
            WebMenuDivider()
            SidebarMenuButton("projectGrid.web.delete", symbol: "trash", role: .destructive) {
                ProjectGridPrompts.deleteGrid(grid.id, in: project.id, workspace: actions.workspace,
                                         undoManager: actions.undoManager)
            }
        }
    }

    private func restore() {
        ProjectGridArchive.restore(grid.id, in: project.id, environment: environment, workspace: actions.workspace,
                                   undoManager: actions.undoManager)
    }
}
