import AletheDesign
import AletheModel
import SwiftUI

struct SidebarProjectPanes: View {
    let project: Project
    let actions: SidebarActions
    @AppStorage("sidebar.web.collapsedGrids") private var collapsedGrids = ""

    var body: some View {
        if project.openGrids.isEmpty {
            rows(project.panes(in: nil))
        } else {
            section(nil, name: String(localized: "projectGrid.main"))
            ForEach(project.openGrids) { grid in section(grid.id, name: grid.name) }
        }
        if !project.archivedGrids.isEmpty { SidebarArchivedGrids(project: project, actions: actions) }
    }

    @ViewBuilder private func section(_ grid: ProjectGridID?, name: String) -> some View {
        let panes = project.panes(in: grid)
        let key = collapseKey(grid)
        let expanded = !collapsedKeys.contains(key)
        SidebarGridHeader(project: project, grid: grid, name: name, count: panes.count, isExpanded: expanded,
                          actions: actions) { toggle(key) }
        if expanded { rows(panes) }
    }

    private func rows(_ panes: [Pane]) -> some View {
        ForEach(panes) { pane in
            if let tab = pane.activeTab {
                SidebarTerminalRow(tab: tab, project: project, actions: actions)
                    .id(pane.id)
            } else if !pane.content.isTerminal {
                SidebarFileRow(pane: pane, project: project, actions: actions)
            }
        }
    }

    private var collapsedKeys: Set<String> {
        Set(collapsedGrids.split(separator: "|").map(String.init))
    }

    private func collapseKey(_ grid: ProjectGridID?) -> String {
        "\(project.id.rawValue):\(grid?.rawValue ?? "main")"
    }

    private func toggle(_ key: String) {
        var keys = collapsedKeys
        if keys.remove(key) == nil { keys.insert(key) }
        collapsedGrids = keys.sorted().joined(separator: "|")
    }
}

private struct SidebarGridHeader: View {
    let project: Project
    let grid: ProjectGridID?
    let name: String
    let count: Int
    let isExpanded: Bool
    let actions: SidebarActions
    let onToggle: () -> Void
    @Environment(AppEnvironment.self) private var environment
    @Environment(\.metrics) private var metrics
    @Environment(\.theme) private var theme
    @Environment(\.sidebarDropGeometry) private var dropGeometry
    @State private var hovering = false
    @State private var dropToken = UUID()
    @AppStorage(ProjectGridTabsVisibility.key) private var hiddenGridTabs = ""

    private var isShown: Bool {
        project.shownGridID == grid && actions.workspace.document.workspace.openProjectIDs.contains(project.id)
    }

    var body: some View {
        HStack(spacing: metrics.size(9)) {
            Button(action: onToggle) {
                Image(systemName: "chevron.right")
                    .font(metrics.font(size: 8, weight: .semibold))
                    .rotationEffect(.degrees(isExpanded ? 90 : 0))
                    .frame(width: metrics.size(15), height: metrics.size(18))
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(Text(isExpanded ? "sidebar.grid.collapse" : "sidebar.grid.expand"))
            .accessibilityIdentifier("sidebar.grid.toggle.\(identifier)")
            Button(action: show) {
                HStack(spacing: metrics.size(5)) {
                    Text(verbatim: name).lineLimit(1)
                    Text(verbatim: String(count)).foregroundStyle(theme[.fgFaint].opacity(0.8))
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("sidebar.grid.\(identifier)")
            .accessibilityAddTraits(isShown ? .isSelected : [])
            Button(action: newTerminal) {
                Image(systemName: "plus").font(metrics.font(size: 9, weight: .semibold))
                    .frame(width: metrics.size(16), height: metrics.size(16)).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .opacity(hovering ? 1 : 0)
            .help(Text("projectGrid.web.newTerminalHere"))
            .accessibilityLabel(Text("projectGrid.web.newTerminalHere"))
        }
        .font(metrics.font(size: 10.5, weight: .medium))
        .foregroundStyle(theme[isShown ? .fgMuted : .fgFaint])
        .padding(.leading, -metrics.size(12))
        .modifier(SidebarWebRow(kind: .terminal))
        .background {
            SidebarDropProbe(token: dropToken, target: .gridHeader(project.id, grid), geometry: dropGeometry,
                             unit: metrics.size(1))
        }
        .onHover { hovering = $0 }
        .webContextMenu { menu }
        .animation(Motion.animation(Motion.quick, reduceMotion: metrics.reducesMotion), value: isExpanded)
    }

    private var identifier: String { grid?.rawValue ?? "main" }

    private var tabsHidden: Bool { ProjectGridTabsVisibility.isHidden(project.id, in: hiddenGridTabs) }

    @ViewBuilder private var menu: some View {
        SidebarMenuButton("projectGrid.web.newTerminalHere", symbol: "plus", action: newTerminal)
        SidebarMenuButton(tabsHidden ? "projectGrid.web.showTabs" : "projectGrid.web.hideTabs",
                          symbol: tabsHidden ? "chevron.down" : "chevron.up") {
            hiddenGridTabs = ProjectGridTabsVisibility.toggled(project.id, in: hiddenGridTabs)
        }
        if let grid {
            WebMenuDivider()
            SidebarMenuButton("projectGrid.web.rename", symbol: "pencil") {
                ProjectGridPrompts.renameGrid(grid, in: project.id, workspace: actions.workspace,
                                         undoManager: actions.undoManager)
            }
            SidebarMenuButton("projectGrid.web.archive", symbol: "archivebox") {
                ProjectGridArchive.archive(grid, in: project.id, environment: environment, workspace: actions.workspace,
                                           undoManager: actions.undoManager)
            }
            SidebarMenuButton("projectGrid.web.delete", symbol: "trash", role: .destructive) {
                ProjectGridPrompts.deleteGrid(grid, in: project.id, workspace: actions.workspace,
                                         undoManager: actions.undoManager)
            }
        }
    }

    private func show() {
        actions.workspace.update { $0.activateGrid(grid, in: project.id) }
        environment.showingHome = false
    }

    private func newTerminal() {
        show()
        environment.editorRequest = .newTerminal(project.id)
    }
}
