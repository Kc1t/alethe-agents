import AletheDesign
import AletheModel
import SwiftUI

struct NewTerminalGridRow: View {
    let project: Project
    @Binding var choice: NewTerminalGridChoice
    let onSubmit: () -> Void
    @Environment(\.metrics) private var metrics
    @Environment(\.theme) private var theme
    @FocusState private var nameFocused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: metrics.size(8)) {
            NewTerminalRowSelect(selection: $choice.target, options: options, title: title, side: count) { target in
                Image(systemName: symbol(target)).font(metrics.font(size: 15))
            }
            .accessibilityLabel(Text("newTerminal.grid"))
            .accessibilityIdentifier("newTerminal.grid")
            if choice.isNew { nameField }
        }
        .onChange(of: choice.target) { _, target in nameFocused = target == .new }
    }

    private var options: [NewTerminalGridChoice.Target] {
        [.main] + project.namedGrids.map { .grid($0.id) } + [.new]
    }

    private var nameField: some View {
        TextField(text: $choice.newName) { Text("projectGrid.web.name") }
            .textFieldStyle(.plain)
            .font(metrics.font(size: 12))
            .focused($nameFocused)
            .padding(.horizontal, metrics.size(10))
            .frame(height: metrics.size(32))
            .background(theme[.bgSunken], in: RoundedRectangle(cornerRadius: metrics.size(8)))
            .overlay(RoundedRectangle(cornerRadius: metrics.size(8))
                .strokeBorder(theme[nameFocused ? .accent : .border], lineWidth: metrics.size(1)))
            .onSubmit(onSubmit)
            .accessibilityIdentifier("newTerminal.gridName")
    }

    private func title(_ target: NewTerminalGridChoice.Target) -> String {
        if case .grid(let id) = target { return project.gridName(id) ?? "" }
        if target == .new { return String(localized: "projectGrid.web.newOption") }
        return String(localized: "projectGrid.main")
    }

    private func count(_ target: NewTerminalGridChoice.Target) -> String? {
        if case .grid(let id) = target { return String(project.panes(in: id).count) }
        return target == .main ? String(project.panes(in: nil).count) : nil
    }

    private func symbol(_ target: NewTerminalGridChoice.Target) -> String {
        if target == .new { return "plus" }
        return target == .main ? "terminal" : "square.grid.2x2"
    }
}
