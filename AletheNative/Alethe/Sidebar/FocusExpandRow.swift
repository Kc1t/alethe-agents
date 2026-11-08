import AletheDesign
import SwiftUI

struct SidebarOrganizationRows<Content: View>: View {
    let spacing: CGFloat
    let content: Content

    init(spacing: CGFloat, @ViewBuilder content: () -> Content) {
        self.spacing = spacing
        self.content = content()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: spacing) {
            HStack(spacing: spacing) { content }
            FocusExpandRow()
        }
    }
}

struct FocusExpandRow: View {
    @AppStorage(AppEnvironment.expandFocusedPaneKey) private var expandsFocusedPane = false
    @Environment(AppEnvironment.self) private var environment
    @Environment(\.theme) private var theme
    @Environment(\.metrics) private var metrics

    var body: some View {
        let available = environment.canExpandFocusedPane
        if available || expandsFocusedPane {
            Toggle(isOn: $expandsFocusedPane) {
                HStack(spacing: metrics.size(6)) {
                    Image(systemName: PaneExpandAction.symbol)
                        .font(metrics.font(size: 12))
                        .foregroundStyle(theme[expandsFocusedPane ? .accent : .fgMuted])
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: metrics.size(1)) {
                        Text("leftSidebar.focusExpand")
                            .font(metrics.font(size: 12, weight: .medium))
                            .foregroundStyle(theme[.fg])
                        Text(caption(available: available))
                            .font(metrics.font(size: 10.5))
                            .foregroundStyle(theme[.fgFaint])
                    }
                }
            }
            .toggleStyle(.checkbox)
            .tint(theme[.accent])
            .accessibilityIdentifier("leftSidebar.focusExpand")
        }
    }

    private func caption(available: Bool) -> LocalizedStringKey {
        guard expandsFocusedPane else { return "leftSidebar.focusExpand.hint" }
        return available ? "leftSidebar.focusExpand.active" : "leftSidebar.focusExpand.paused"
    }
}
