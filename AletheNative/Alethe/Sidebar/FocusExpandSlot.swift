import AletheDesign
import SwiftUI

struct FocusExpandSlot: View {
    let side: CGFloat
    let spacing: CGFloat
    @AppStorage(AppEnvironment.expandFocusedPaneKey) private var expandsFocusedPane = false
    @Environment(AppEnvironment.self) private var environment
    @Environment(\.metrics) private var metrics
    @Environment(\.theme) private var theme

    var body: some View {
        HStack(spacing: spacing) {
            if environment.canExpandFocusedPane {
                if metrics.isWebInterface { webButton } else { nativeButton }
            }
            Spacer(minLength: 0)
        }
        .layoutPriority(-1)
    }

    private var webButton: some View {
        let clean = metrics.style == .clean
        return button
            .buttonStyle(AletheSidebarSizeLayoutStyle(isSelected: expandsFocusedPane))
            .fixedSize()
            .padding(metrics.size(clean ? 0 : 2))
            .background(theme[.bgElevated].opacity(clean ? 0 : 1),
                        in: RoundedRectangle(cornerRadius: clean ? 0 : metrics.radius(.md)))
            .overlay(RoundedRectangle(cornerRadius: metrics.radius(.md))
                .strokeBorder(theme[.border].opacity(clean ? 0 : 1), lineWidth: metrics.size(1)))
    }

    private var nativeButton: some View {
        button.buttonStyle(AletheIconButtonStyle(side: side, isOn: expandsFocusedPane))
    }

    private var button: some View {
        Button { expandsFocusedPane.toggle() } label: {
            Label { Text("leftSidebar.focusExpand") } icon: {
                Image(systemName: PaneExpandAction.symbol).webProfileSized(14)
            }
        }
        .help(Text(hint))
        .accessibilityIdentifier("leftSidebar.focusExpand")
        .accessibilityAddTraits(expandsFocusedPane ? .isSelected : [])
    }

    private var hint: LocalizedStringKey {
        expandsFocusedPane ? "leftSidebar.focusExpand.off" : "leftSidebar.focusExpand.on"
    }
}
