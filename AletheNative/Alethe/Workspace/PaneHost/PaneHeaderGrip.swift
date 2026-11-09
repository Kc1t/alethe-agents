import AletheDesign
import SwiftUI

struct PaneHeaderGrip: View {
    let visible: Bool
    let pinned: Bool
    let onDrag: (CGSize?) -> Void
    @Environment(\.metrics) private var metrics
    @Environment(\.theme) private var theme

    var body: some View {
        if visible {
            Image(systemName: "circle.grid.2x3.fill")
                .font(metrics.font(size: 11))
                .foregroundStyle(theme[.fgMuted]).opacity(0.7)
                .frame(width: metrics.size(14), height: metrics.size(pinned ? 22 : 20))
                .contentShape(Rectangle())
                .gesture(DragGesture(minimumDistance: metrics.size(4), coordinateSpace: .global)
                    .onChanged { onDrag($0.translation) }.onEnded { _ in onDrag(nil) })
                .help(Text("pane.web.dragToReorder"))
                .accessibilityLabel(Text("pane.web.dragToReorder"))
                .accessibilityIdentifier("pane.grip")
                .transition(.opacity)
        }
    }
}
