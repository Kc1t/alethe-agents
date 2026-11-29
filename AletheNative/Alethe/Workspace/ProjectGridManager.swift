import AletheDesign
import AletheModel
import SwiftUI

@MainActor
enum ProjectGridManager {
    static func show(for project: ProjectID, environment: AppEnvironment, workspace: WorkspaceModel,
                     undoManager: UndoManager?) {
        Task {
            while true {
                let outcome = await WebDialogCenter.shared.present(width: 480) { finish in
                    ProjectGridManagerModal(projectID: project, workspace: workspace, environment: environment,
                                            undoManager: undoManager, finish: finish)
                }
                guard case .confirmed(let working) = outcome else { return }
                await ProjectGridArchive.confirmAndArchive(ProjectGridID(rawValue: working), in: project,
                                                           environment: environment, workspace: workspace,
                                                           undoManager: undoManager)
            }
        }
    }
}

private struct ProjectGridManagerModal: View {
    let projectID: ProjectID
    let workspace: WorkspaceModel
    let environment: AppEnvironment
    let undoManager: UndoManager?
    let finish: (WebDialogCenter.Outcome) -> Void
    @Environment(\.metrics) private var metrics
    @Environment(\.theme) private var theme
    @AppStorage(ProjectGridTabsVisibility.tabsKey) private var hiddenTabs = ""

    var body: some View {
        let project = workspace.document.project(projectID)
        GitWebModal(close: cancel, closeIdentifier: "projectGrid.manage.close") {
            Text("projectGrid.web.manage")
        } content: {
            VStack(alignment: .leading, spacing: metrics.size(14)) {
                if let project {
                    section("projectGrid.web.open", grids: project.openGrids, empty: "projectGrid.web.openEmpty",
                            in: project)
                    section("projectGrid.web.archivedTitle", grids: project.archivedGrids,
                            empty: "projectGrid.web.archivedEmpty", in: project)
                }
            }
        } footer: {
            Spacer(minLength: 0)
            Button("projectGrid.web.done", action: cancel)
                .keyboardShortcut(.defaultAction)
                .accessibilityIdentifier("projectGrid.manage.done")
        }
    }

    private func section(_ title: LocalizedStringKey, grids: [ProjectGrid], empty: LocalizedStringKey,
                         in project: Project) -> some View {
        VStack(alignment: .leading, spacing: metrics.size(4)) {
            Text(title).font(metrics.font(size: 11, weight: .semibold)).foregroundStyle(theme[.fgFaint])
            if grids.isEmpty {
                Text(empty).font(metrics.font(size: 12)).foregroundStyle(theme[.fgMuted])
                    .padding(.vertical, metrics.size(4))
            }
            ForEach(grids) { grid in row(grid, in: project) }
        }
    }

    private func row(_ grid: ProjectGrid, in project: Project) -> some View {
        let hidden = ProjectGridTabsVisibility.isTabHidden(grid.id, in: projectID, stored: hiddenTabs)
        return HStack(spacing: metrics.size(8)) {
            Image(systemName: grid.isArchived ? "archivebox" : "square.grid.2x2")
                .font(metrics.font(size: 11)).foregroundStyle(theme[.fgMuted])
                .frame(width: metrics.size(16))
            Text(verbatim: grid.name).font(metrics.font(size: 12.5, weight: .medium)).lineLimit(1)
                .foregroundStyle(theme[grid.isArchived || hidden ? .fgMuted : .fg])
            Text(verbatim: String(project.panes(in: grid.id).count))
                .font(metrics.font(size: 11)).foregroundStyle(theme[.fgFaint])
            Spacer(minLength: 0)
            if grid.isArchived {
                action("projectGrid.web.restore", id: "restore", grid: grid) {
                    ProjectGridArchive.restore(grid.id, in: projectID, environment: environment,
                                               workspace: workspace, undoManager: undoManager)
                }
            } else {
                action(hidden ? "projectGrid.web.showTab" : "projectGrid.web.hideTab", id: "visibility", grid: grid) {
                    hiddenTabs = ProjectGridTabsVisibility.tabToggled(grid.id, in: projectID, stored: hiddenTabs)
                }
                action("projectGrid.web.archiveShort", id: "archive", grid: grid) { archive(grid.id) }
            }
        }
        .frame(minHeight: metrics.size(34))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("projectGrid.manage.\(grid.id.rawValue)")
    }

    private func action(_ title: LocalizedStringKey, id: String, grid: ProjectGrid,
                        perform: @escaping () -> Void) -> some View {
        Button(title, action: perform)
            .buttonStyle(AletheButtonStyle())
            .accessibilityIdentifier("projectGrid.manage.\(id).\(grid.id.rawValue)")
    }

    private func cancel() { finish(.cancelled) }

    private func archive(_ grid: ProjectGridID) {
        if ProjectGridArchive.isWorking(grid, in: projectID, environment: environment, workspace: workspace) {
            finish(.confirmed(grid.rawValue))
        } else {
            ProjectGridArchive.apply(grid, in: projectID, workspace: workspace, undoManager: undoManager)
        }
    }
}
