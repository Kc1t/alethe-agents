import AletheDesign
import SwiftUI

struct FocusExpandSlot: View {
    let side: CGFloat
    let spacing: CGFloat
    @AppStorage(AppEnvironment.expandFocusedPaneKey) private var expandsFocusedPane = false
    @Environment(AppEnvironment.self) private var environment
    @Environment(\.metrics) private var metrics

    var body: some View {
        HStack(spacing: spacing) {
            Spacer(minLength: 0)
            if environment.canExpandFocusedPane {
                Button { expandsFocusedPane.toggle() } label: {
                    Image(systemName: "square.grid.3x3.middle.filled")
                        .resizable().scaledToFit()
                        .frame(width: metrics.size(14), height: metrics.size(14))
                }
                .buttonStyle(AletheIconButtonStyle(side: side, isOn: expandsFocusedPane))
                .fixedSize()
                .help(Text(expandsFocusedPane ? "leftSidebar.focusExpand.off" : "leftSidebar.focusExpand.on"))
                .accessibilityLabel(Text("leftSidebar.focusExpand"))
                .accessibilityIdentifier("leftSidebar.focusExpand")
                .accessibilityAddTraits(expandsFocusedPane ? .isSelected : [])
            }
        }
    }
}
