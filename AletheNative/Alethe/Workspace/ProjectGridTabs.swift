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

    @AppStorage(ProjectGridTabsVisibility.tabsKey) private var hiddenTabs = ""
    @GestureState private var dragging = false
    @State private var drag: ProjectGridTabDrag?
    @State private var frames: [ProjectGridID: CGRect] = [:]
    @State private var hovering = false

    private static let space = "projectGrid.tabs"

    private var shownGrids: [ProjectGrid] {
        project.openGrids.filter {
            $0.id == project.shownGridID
                || !ProjectGridTabsVisibility.isTabHidden($0.id, in: project.id, stored: hiddenTabs)
        }
    }

    private var hasHiddenTabs: Bool {
        project.openGrids.contains { ProjectGridTabsVisibility.isTabHidden($0.id, in: project.id, stored: hiddenTabs) }
    }

    var body: some View {
        HStack(spacing: metrics.size(4)) {
            if showsProjectName { projectName }
            ScrollView(.horizontal) { tabs }
                .scrollIndicators(.never)
                .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
            optionsMenu
        }
        .padding(.horizontal, metrics.size(8))
        .frame(height: metrics.size(34))
        .background(theme[.bg])
        .overlay(alignment: .bottom) { theme[.border].frame(height: metrics.size(1)) }
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
        .onChange(of: dragging) { _, active in if !active, drag?.settling == false { drag = nil } }
        .onChange(of: project.id) { _, _ in drag = nil }
        .webContextMenu { barMenu }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text("projectGrid.switch"))
        .accessibilityIdentifier("projectGrid.tabs")
        #if DEBUG
        .task {
            guard ProjectGridTabsSelfTest.enabled else { return }
            let current = { workspace.document.project(project.id) }
            await ProjectGridTabsSelfTest.run(names: { current()?.openGrids.map(\.name) ?? [] },
                                              shown: { current()?.gridName(current()?.shownGridID) })
        }
        #endif
    }

    private var tabs: some View {
        let grids = shownGrids
        return HStack(spacing: metrics.size(4)) {
            tab(nil, title: String(localized: "projectGrid.main"))
            ForEach(grids) { grid in draggableTab(grid, among: grids) }
            Button(action: createGrid) {
                Label { Text("projectGrid.web.create") } icon: { Image(systemName: "plus") }
            }
            .buttonStyle(ProjectGridTabStyle(isActive: false, iconOnly: !project.openGrids.isEmpty))
            .help(Text("projectGrid.web.create"))
            .accessibilityIdentifier("projectGrid.tabs.new")
        }
        .frame(height: metrics.size(34))
        .coordinateSpace(.named(Self.space))
    }

    private func draggableTab(_ grid: ProjectGrid, among grids: [ProjectGrid]) -> some View {
        let dragged = drag?.grid == grid.id
        let offset = dragged ? drag?.offset ?? 0 : drag?.slide?.offsets[grid.id] ?? 0
        return tab(grid.id, title: grid.name, lifted: dragged)
            .simultaneousGesture(TapGesture(count: 2).onEnded { rename(grid.id) })
            .onGeometryChange(for: CGRect.self) { $0.frame(in: .named(Self.space)) } action: { frames[grid.id] = $0 }
            .offset(x: offset)
            .animation(dragged && drag?.settling != true ? nil : animation, value: offset)
            .zIndex(dragged ? 1 : 0)
            .highPriorityGesture(dragGesture(grid.id, among: grids))
    }

    private var animation: Animation { Motion.animation(Motion.quick, reduceMotion: metrics.reducesMotion) }

    private func dragGesture(_ grid: ProjectGridID, among grids: [ProjectGrid]) -> some Gesture {
        DragGesture(minimumDistance: metrics.size(5), coordinateSpace: .global)
            .updating($dragging) { _, state, _ in state = true }
            .onChanged { value in
                guard drag?.settling != true else { return }
                let tabs = drag?.grid == grid ? drag?.tabs : nil
                drag = ProjectGridTabDrag(grid: grid, tabs: tabs ?? order(of: grids),
                                          translation: value.translation.width)
            }
            .onEnded { _ in settle(grid) }
    }

    private func order(of grids: [ProjectGrid]) -> [GridTabOrder.Tab] {
        grids.compactMap { grid in
            frames[grid.id].map { GridTabOrder.Tab(id: grid.id, minX: $0.minX, maxX: $0.maxX) }
        }
    }

    private func settle(_ grid: ProjectGridID) {
        guard let current = drag, current.grid == grid, !current.settling else { return }
        withAnimation(animation) {
            drag?.settling = true
        } completion: {
            var transaction = Transaction()
            transaction.disablesAnimations = true
            withTransaction(transaction) {
                if let slide = current.slide, slide.moves {
                    workspace.update(undoManager: undoManager, actionName: String(localized: "undo.reorderGrids")) {
                        $0.moveGrid(grid, before: slide.before, in: project.id)
                    }
                }
                drag = nil
            }
        }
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

    private func tab(_ grid: ProjectGridID?, title: String, lifted: Bool = false) -> some View {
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
        .buttonStyle(ProjectGridTabStyle(isActive: active || lifted, iconOnly: false))
        .background(theme[.bg].opacity(lifted ? 1 : 0), in: RoundedRectangle(cornerRadius: metrics.size(6)))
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
            gridItems(grid)
            SidebarMenuButton("projectGrid.web.delete", symbol: "trash", role: .destructive) {
                ProjectGridPrompts.deleteGrid(grid, in: project.id, workspace: workspace, undoManager: undoManager)
            }
        }
    }

    @ViewBuilder private func gridItems(_ grid: ProjectGridID) -> some View {
        SidebarMenuButton("projectGrid.web.rename", symbol: "pencil") { rename(grid) }
        let hidden = ProjectGridTabsVisibility.isTabHidden(grid, in: project.id, stored: hiddenTabs)
        SidebarMenuButton(hidden ? "projectGrid.web.showTab" : "projectGrid.web.hideTab",
                          symbol: hidden ? "eye" : "eye.slash") { toggleTab(grid) }
        SidebarMenuButton("projectGrid.web.archive", symbol: "archivebox") {
            ProjectGridArchive.archive(grid, in: project.id, environment: environment, workspace: workspace,
                                       undoManager: undoManager)
        }
    }

    @ViewBuilder private var barMenu: some View {
        SidebarMenuButton("projectGrid.web.create", symbol: "square.grid.2x2", action: createGrid)
        SidebarMenuButton("projectGrid.web.newTerminalHere", symbol: "plus") {
            environment.editorRequest = .newTerminal(project.id)
        }
        if !project.namedGrids.isEmpty {
            WebMenuDivider()
            SidebarMenuButton("projectGrid.web.manage", symbol: "archivebox") {
                ProjectGridManager.show(for: project.id, environment: environment, workspace: workspace,
                                        undoManager: undoManager)
            }
        }
        if hasHiddenTabs {
            SidebarMenuButton("projectGrid.web.showHiddenTabs", symbol: "eye", action: showHiddenTabs)
        }
        WebMenuDivider()
        SidebarMenuButton("projectGrid.web.hideTabs", symbol: "chevron.up", action: hide)
    }

    private var optionsMenu: some View {
        WebMenu(content: {
            if let grid = project.shownGridID {
                gridItems(grid)
                WebMenuDivider()
            }
            barMenu
        }, label: {
            Label { Text("projectGrid.web.options") } icon: { Image(systemName: "ellipsis") }
                .labelStyle(.iconOnly)
                .font(metrics.font(size: 12))
                .foregroundStyle(theme[.fgMuted])
                .frame(width: metrics.size(24), height: metrics.size(24))
                .contentShape(Rectangle())
        }, trailing: true)
        .opacity(hovering ? 1 : 0)
        .help(Text("projectGrid.web.options"))
        .accessibilityIdentifier("projectGrid.tabs.options")
    }

    private func toggleTab(_ grid: ProjectGridID) {
        let hiding = !ProjectGridTabsVisibility.isTabHidden(grid, in: project.id, stored: hiddenTabs)
        hiddenTabs = ProjectGridTabsVisibility.tabToggled(grid, in: project.id, stored: hiddenTabs)
        if hiding, project.shownGridID == grid { workspace.update { $0.activateGrid(nil, in: project.id) } }
    }

    private func showHiddenTabs() {
        for grid in project.openGrids
        where ProjectGridTabsVisibility.isTabHidden(grid.id, in: project.id, stored: hiddenTabs) {
            hiddenTabs = ProjectGridTabsVisibility.tabToggled(grid.id, in: project.id, stored: hiddenTabs)
        }
    }

    private func rename(_ grid: ProjectGridID) {
        ProjectGridPrompts.renameGrid(grid, in: project.id, workspace: workspace, undoManager: undoManager)
    }

    private func hide() {
        hiddenGridTabs = ProjectGridTabsVisibility.toggled(project.id, in: hiddenGridTabs)
    }

    private func createGrid() {
        ProjectGridPrompts.createGrid(in: project.id, workspace: workspace, undoManager: undoManager)
    }
}

private struct ProjectGridTabDrag {
    let grid: ProjectGridID
    let tabs: [GridTabOrder.Tab]
    let slide: GridTabOrder.Slide?
    var settling = false

    init(grid: ProjectGridID, tabs: [GridTabOrder.Tab], translation: CGFloat) {
        self.grid = grid
        self.tabs = tabs
        slide = GridTabOrder.slide(grid, translation: translation, tabs: tabs)
    }

    var offset: CGFloat { (settling ? slide?.settled : slide?.translation) ?? 0 }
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
