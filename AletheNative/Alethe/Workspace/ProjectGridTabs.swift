import AletheDesign
import AletheModel
import SwiftUI

struct ProjectGridTabs: View {
    let workspace: WorkspaceModel
    let project: Project
    let showsProjectName: Bool
    @Environment(AppEnvironment.self) private var environment
    @Environment(\.metrics) private var metrics
    @Environment(\.theme) private var theme
    @Environment(\.undoManager) private var undoManager
    @AppStorage(ProjectGridTabsVisibility.key) private var hiddenGridTabs = ""

    var body: some View {
        HStack(spacing: metrics.size(4)) {
            if showsProjectName { projectName }
            tab(nil, title: String(localized: "projectGrid.main"))
            ForEach(project.namedGrids) { grid in tab(grid.id, title: grid.name) }
            Button(action: createGrid) {
                Label { Text("projectGrid.web.create") } icon: { Image(systemName: "plus") }
            }
            .buttonStyle(ProjectGridTabStyle(isActive: false, iconOnly: true))
            .help(Text("projectGrid.web.create"))
            .accessibilityIdentifier("projectGrid.tabs.new")
            Spacer(minLength: 0)
            Button(action: hide) {
                Label { Text("projectGrid.web.hideTabs") } icon: { Image(systemName: "chevron.up") }
            }
            .buttonStyle(ProjectGridTabStyle(isActive: false, iconOnly: true))
            .help(Text("projectGrid.web.hideTabs"))
            .accessibilityIdentifier("projectGrid.tabs.hide")
        }
        .padding(.horizontal, metrics.size(8))
        .frame(height: metrics.size(34))
        .background(theme[.bg])
        .overlay(alignment: .bottom) { theme[.border].frame(height: metrics.size(1)) }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text("projectGrid.switch"))
        .accessibilityIdentifier("projectGrid.tabs")
    }

    private var projectName: some View {
        HStack(spacing: metrics.size(6)) {
            Circle().fill(theme[project.color.token]).frame(width: metrics.size(7), height: metrics.size(7))
            Text(verbatim: project.name)
                .font(metrics.font(size: 11, weight: .semibold))
                .foregroundStyle(theme[.fgMuted])
                .lineLimit(1)
        }
        .padding(.trailing, metrics.size(6))
    }

    private func tab(_ grid: ProjectGridID?, title: String) -> some View {
        let active = project.shownGridID == grid
        return Button { workspace.update { $0.activateGrid(grid, in: project.id) } } label: {
            Label {
                HStack(spacing: metrics.size(6)) {
                    Text(verbatim: title).lineLimit(1)
                    Text(verbatim: String(project.panes(in: grid).count))
                        .font(metrics.font(size: 10, weight: .bold))
                        .foregroundStyle(theme[.fgFaint])
                }
            } icon: {
                Image(systemName: grid == nil ? "terminal" : "square.grid.2x2")
            }
        }
        .buttonStyle(ProjectGridTabStyle(isActive: active, iconOnly: false))
        .webContextMenu { menu(for: grid) }
        .accessibilityIdentifier("projectGrid.tab.\(grid?.rawValue ?? "main")")
        .accessibilityAddTraits(active ? .isSelected : [])
    }

    @ViewBuilder private func menu(for grid: ProjectGridID?) -> some View {
        SidebarMenuButton("projectGrid.web.newTerminalHere", symbol: "plus") {
            workspace.update { $0.activateGrid(grid, in: project.id) }
            environment.editorRequest = .newTerminal(project.id)
        }
        if let grid {
            WebMenuDivider()
            SidebarMenuButton("projectGrid.web.rename", symbol: "pencil") {
                ProjectGridPrompts.renameGrid(grid, in: project.id, workspace: workspace, undoManager: undoManager)
            }
            SidebarMenuButton("projectGrid.web.delete", symbol: "trash", role: .destructive) {
                ProjectGridPrompts.deleteGrid(grid, in: project.id, workspace: workspace, undoManager: undoManager)
            }
        }
        WebMenuDivider()
        SidebarMenuButton("projectGrid.web.hideTabs", symbol: "chevron.up", action: hide)
    }

    private func hide() {
        hiddenGridTabs = ProjectGridTabsVisibility.toggled(project.id, in: hiddenGridTabs)
    }

    private func createGrid() {
        ProjectGridPrompts.createGrid(in: project.id, workspace: workspace, undoManager: undoManager)
    }
}

private struct ProjectGridTabStyle: ButtonStyle {
    let isActive: Bool
    let iconOnly: Bool

    func makeBody(configuration: Configuration) -> some View {
        ProjectGridTabBody(configuration: configuration, isActive: isActive, iconOnly: iconOnly)
    }
}

private struct ProjectGridTabBody: View {
    let configuration: ButtonStyleConfiguration
    let isActive: Bool
    let iconOnly: Bool
    @Environment(\.metrics) private var metrics
    @Environment(\.theme) private var theme
    @State private var hovering = false

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: metrics.size(6))
        Group {
            if iconOnly {
                configuration.label.labelStyle(.iconOnly).frame(width: metrics.size(24))
            } else {
                configuration.label
                    .labelStyle(ProjectGridTabLabelStyle(spacing: metrics.size(6), iconFont: metrics.font(size: 10)))
                    .padding(.horizontal, metrics.size(10))
            }
        }
        .font(metrics.font(size: 11.5, weight: .medium))
        .foregroundStyle(theme[isActive || hovering ? .fg : .fgMuted])
        .frame(height: metrics.size(24))
        .background(theme[.panelHover].opacity(isActive ? 1 : hovering ? 0.6 : 0), in: shape)
        .overlay(shape.strokeBorder(theme[.border].opacity(isActive ? 1 : 0), lineWidth: metrics.size(1)))
        .contentShape(shape)
        .opacity(configuration.isPressed ? 0.8 : 1)
        .onHover { hovering = $0 }
    }
}

private struct ProjectGridTabLabelStyle: LabelStyle {
    let spacing: CGFloat
    let iconFont: Font

    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: spacing) {
            configuration.icon.font(iconFont)
            configuration.title
        }
    }
}
