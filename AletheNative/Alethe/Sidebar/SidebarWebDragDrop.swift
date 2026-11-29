import AletheDesign
import AletheModel
import AppKit
import Observation
import SwiftUI
import UniformTypeIdentifiers

struct SidebarWebDrop: ViewModifier {
    let target: SidebarWebDropTarget
    let actions: SidebarActions
    @Environment(\.metrics) private var metrics
    @Environment(\.theme) private var theme
    @Environment(\.sidebarWebDrag) private var drag
    @Environment(\.sidebarDropGeometry) private var geometry
    @State private var token = UUID()

    @ViewBuilder func body(content: Content) -> some View {
        if metrics.isWebInterface {
            let top: CGFloat = if case .project = target { metrics.size(6) } else { 0 }
            content.background {
                ZStack {
                    RoundedRectangle(cornerRadius: metrics.radius(.sm))
                        .fill(theme[.panelHover].opacity(drag?.plan?.fill == target ? 1 : 0))
                        .padding(.top, top)
                    SidebarDropProbe(token: token, target: target, geometry: geometry, unit: metrics.size(1))
                }
            }
        } else { content }
    }
}

struct SidebarWebGroupRegion: ViewModifier {
    let group: GroupID
    @Environment(\.metrics) private var metrics
    @Environment(\.sidebarWebAncestors) private var ancestors

    @ViewBuilder func body(content: Content) -> some View {
        if metrics.isWebInterface { content.environment(\.sidebarWebAncestors, ancestors + [group]) } else { content }
    }
}

extension EnvironmentValues {
    @Entry var sidebarWebDrag: SidebarWebDragState? = nil
    @Entry var sidebarWebAncestors: [GroupID] = []
    @Entry var sidebarDropGeometry: SidebarDropGeometry? = nil
}

struct SidebarWebTerminalBodyDrop: ViewModifier {
    let enabled: Bool
    let project: ProjectID?
    @Environment(\.sidebarDropGeometry) private var geometry
    @Environment(\.metrics) private var metrics
    @State private var token = UUID()

    @ViewBuilder func body(content: Content) -> some View {
        if metrics.isWebInterface, enabled, let project {
            content.background {
                SidebarDropProbe(token: token, target: .terminals(project), geometry: geometry, unit: metrics.size(1))
            }
        } else { content }
    }
}

struct SidebarWebDropSurface: ViewModifier {
    let actions: SidebarActions
    @Environment(\.metrics) private var metrics
    @Environment(\.theme) private var theme
    @State private var state = SidebarWebDragState()
    @State private var store = SidebarDropGeometry()

    @ViewBuilder func body(content: Content) -> some View {
        if metrics.isWebInterface {
            content
                .environment(\.sidebarWebDrag, state)
                .environment(\.sidebarDropGeometry, store)
                .background(SidebarDropSurfaceProbe(geometry: store))
                .overlay(alignment: .topLeading) {
                    if case .line(let rect, let edge, let indent)? = state.plan?.mark {
                        Capsule().fill(theme[.accent])
                            .frame(width: max(0, rect.width - indent - metrics.size(10)), height: metrics.size(2))
                            .allowsHitTesting(false)
                            .offset(x: rect.minX + indent + metrics.size(5),
                                    y: edge == .before ? rect.minY - metrics.size(2) : rect.maxY)
                    }
                }
                .overlay(alignment: .topLeading) {
                    if case .box(let rect)? = state.plan?.mark {
                        RoundedRectangle(cornerRadius: metrics.radius(.sm))
                            .strokeBorder(theme[.borderStrong], lineWidth: metrics.size(1))
                            .frame(width: rect.width, height: rect.height)
                            .offset(x: rect.minX, y: rect.minY)
                            .allowsHitTesting(false)
                    }
                }
                .clipped()
                .onDrop(of: [.fileURL], delegate: SidebarFileDropDelegate(
                    state: state, geometry: store, actions: actions, unit: metrics.size(1)))
                .onAppear {
                    let document = { actions.workspace.document }
                    let perform: (SidebarDropPlan.Action) -> Void = { actions.webDrop($0) }
                    state.configure(geometry: store, document: document, perform: perform)
                    #if DEBUG
                    if SidebarDragSelfTest.enabled {
                        Task {
                            await SidebarDragSelfTest.run(state: state, geometry: store, document: document,
                                                          restore: { state.configure(geometry: store,
                                                              document: document, perform: perform) })
                        }
                    }
                    #endif
                }
                .task(id: state.plan != nil && !state.isDragging) {
                    while !Task.isCancelled, state.plan != nil, !state.isDragging {
                        try? await Task.sleep(for: .milliseconds(100))
                        if NSEvent.pressedMouseButtons == 0 { state.clearHover() }
                    }
                }
                .onDisappear { state.cancel() }
        } else { content }
    }
}

private struct SidebarFileDropDelegate: DropDelegate {
    let state: SidebarWebDragState
    let geometry: SidebarDropGeometry
    let actions: SidebarActions
    let unit: CGFloat

    func validateDrop(info: DropInfo) -> Bool { info.hasItemsConforming(to: [.fileURL]) }

    @MainActor private func resolve(_ info: DropInfo) -> SidebarDropPlan? {
        guard let width = geometry.surface?.bounds.width else { return nil }
        return SidebarWebDropRules.plan(.files, regions: geometry.regions(), at: info.location, width: width,
                                        in: actions.workspace.document)
    }

    func dropEntered(info: DropInfo) { _ = dropUpdated(info: info) }
    func dropExited(info: DropInfo) { MainActor.assumeIsolated { state.clearHover() } }

    func dropUpdated(info: DropInfo) -> DropProposal? {
        MainActor.assumeIsolated {
            let plan = resolve(info)
            state.hover(plan)
            geometry.autoscroll(pointer: info.location, unit: unit)
            return DropProposal(operation: plan == nil ? .forbidden : .copy)
        }
    }

    func performDrop(info: DropInfo) -> Bool {
        MainActor.assumeIsolated {
            let plan = resolve(info)
            state.clearHover()
            guard case .addFolders(let container)? = plan?.action else { return false }
            let location: ProjectLocation = container.map { .group($0) } ?? .ungrouped
            var onProject: ProjectID?
            if case .project(let id)? = plan?.fill { onProject = id }
            for provider in info.itemProviders(for: [.fileURL]) {
                _ = provider.loadObject(ofClass: URL.self) { [actions, onProject] url, _ in
                    guard let url else { return }
                    Task { @MainActor in
                        var isDirectory: ObjCBool = false
                        let exists = FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory)
                        if exists, !isDirectory.boolValue, let onProject {
                            actions.openFile(url, in: onProject)
                        } else {
                            actions.addProjects(folders: [url], in: location)
                        }
                    }
                }
            }
            return true
        }
    }
}

extension SidebarActions {
    func openFile(_ url: URL, in project: ProjectID) {
        guard let content = PaneContent.forFile(url.standardizedFileURL.path) else {
            NSSound.beep()
            return
        }
        if let existing = workspace.document.project(project)?.panes.first(where: { $0.content == content }) {
            workspace.update {
                $0.open(project)
                $0.workspace.focusedPaneID = existing.id
            }
            return
        }
        workspace.update(undoManager: undoManager, actionName: String(localized: "undo.openLink")) {
            $0.addPane(to: project, content: content)
        }
    }

    func webDrop(_ action: SidebarDropPlan.Action) {
        workspace.update(undoManager: undoManager, actionName: String(localized: "undo.move")) { doc in
            if case .place(let item, let container, let before) = action {
                doc.place(item, in: container, before: before)
            } else if case .movePane(let id, let project, let grid) = action {
                doc.moveWebPane(id, to: project, grid: grid)
            } else if case .addFolders = action {
            }
        }
    }
}

struct SidebarWebDragSource: ViewModifier {
    let payload: String
    let name: String
    @Environment(\.metrics) private var metrics
    @Environment(\.theme) private var theme
    @Environment(\.sidebarWebDrag) private var drag
    @Environment(\.sidebarWebAncestors) private var ancestors
    @State private var rowView = SidebarViewBox()
    @State private var started = false

    private var dimmed: Bool {
        guard let drag else { return false }
        if drag.source == payload { return true }
        return drag.sourceGroup.map { ancestors.contains($0) } ?? false
    }

    @ViewBuilder func body(content: Content) -> some View {
        if metrics.isWebInterface, let item = SidebarDrag.parse(payload) {
            content
                .opacity(dimmed ? 0.45 : 1)
                .animation(.easeOut(duration: 0.12), value: dimmed)
                .background(SidebarRowViewProbe(box: rowView))
                .simultaneousGesture(DragGesture(minimumDistance: metrics.size(8), coordinateSpace: .global)
                    .onChanged { value in
                        guard !started, let drag else { return }
                        started = true
                        drag.begin(item, raw: payload, label: name, translation: value.translation,
                                   row: rowView.view, theme: theme, metrics: metrics)
                    }
                    .onEnded { _ in
                        started = false
                        drag?.finish()
                    })
        } else { content }
    }
}

final class SidebarViewBox {
    weak var view: NSView?
}

private struct SidebarRowViewProbe: NSViewRepresentable {
    let box: SidebarViewBox

    final class View: NSView {
        override func hitTest(_ point: NSPoint) -> NSView? { nil }
    }

    func makeNSView(context: Context) -> View {
        let view = View()
        box.view = view
        return view
    }

    func updateNSView(_ view: View, context: Context) { box.view = view }
}

struct SidebarUngroupedDropArea: View {
    let actions: SidebarActions
    @Environment(\.metrics) private var metrics
    @Environment(\.theme) private var theme
    @Environment(\.sidebarWebDrag) private var drag

    var body: some View {
        if let source = drag?.source, !source.hasPrefix(SidebarDrag.panePrefix) {
            Text("sidebar.drag.ungrouped")
                .font(metrics.font(size: 10)).foregroundStyle(theme[.fgFaint])
                .frame(maxWidth: .infinity, minHeight: metrics.size(metrics.style == .clean ? 22 : 24))
                .modifier(SidebarWebDrop(target: .ungrouped, actions: actions))
                .padding(.top, metrics.size(metrics.style == .clean ? 0 : 2))
                .accessibilityIdentifier("sidebar.drop.ungrouped")
        }
    }
}

struct SidebarGroupRowDrop: ViewModifier {
    let target: GroupID
    let actions: SidebarActions
    @Binding var targeted: Bool
    @Environment(\.metrics) private var metrics

    @ViewBuilder func body(content: Content) -> some View {
        if metrics.isWebInterface {
            content.modifier(SidebarWebDrop(target: .groupHeader(target), actions: actions))
        } else {
            content.modifier(SidebarDropAppearance(targeted: targeted))
                .onDrop(of: [.plainText], isTargeted: $targeted) { providers in
                    SidebarDrag.load(providers) { actions.drop($0, onGroup: target) }
                    return true
                }
        }
    }
}

struct SidebarProjectRowDrop: ViewModifier {
    let project: ProjectID
    let actions: SidebarActions
    @Binding var targeted: Bool
    @Binding var inside: Bool
    @Environment(\.metrics) private var metrics

    @ViewBuilder func body(content: Content) -> some View {
        if metrics.isWebInterface {
            content.modifier(SidebarWebDrop(target: .project(project), actions: actions))
        } else {
            content.modifier(SidebarDropAppearance(targeted: targeted, insertion: !inside))
                .onDrop(of: [.plainText, SidebarDrag.paneType], delegate: SidebarProjectDrop(
                    targeted: $targeted, inside: $inside, project: project, actions: actions))
        }
    }
}

struct SidebarNativeFolderDrop: ViewModifier {
    let actions: SidebarActions
    @Environment(\.metrics) private var metrics

    @ViewBuilder func body(content: Content) -> some View {
        if metrics.isWebInterface { content } else {
            content.dropDestination(for: URL.self) { urls, _ in
                !actions.addProjects(folders: urls).isEmpty
            }
        }
    }
}
