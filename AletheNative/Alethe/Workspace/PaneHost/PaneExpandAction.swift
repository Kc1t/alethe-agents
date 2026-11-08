import AletheDesign
import AletheModel
import SwiftUI

extension PaneHeader {
    var focusModeSymbol: String {
        isInFocusMode ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right"
    }

    var focusModeLabel: LocalizedStringKey {
        isInFocusMode ? "pane.web.exitFocusModeEsc" : "pane.web.focusModeFullscreen"
    }
}

struct PaneExpandAction: View {
    static let symbol = "square.arrowtriangle.4.outward"

    let tab: PaneTab
    let isFocused: Bool
    let pinned: Bool
    @AppStorage(AppEnvironment.expandFocusedPaneKey) private var expandsFocusedPane = false
    @Environment(AppEnvironment.self) private var environment

    private var isExpanded: Bool { expandsFocusedPane && isFocused }

    var body: some View {
        if environment.canExpandFocusedPane, !expandsFocusedPane || isFocused {
            let label: LocalizedStringKey = isExpanded ? "pane.web.stopExpanding" : "pane.web.expandInGrid"
            Button(action: toggle) { Label(label, systemImage: Self.symbol) }
                .buttonStyle(AletheTerminalHeaderActionStyle(pinned: pinned, active: isExpanded))
                .help(Text(label))
                .accessibilityLabel(Text(label))
                .accessibilityIdentifier("pane.expandInGrid")
                .accessibilityAddTraits(isExpanded ? .isSelected : [])
        }
    }

    private func toggle() {
        if isExpanded {
            expandsFocusedPane = false
            return
        }
        if let workspace = environment.workspace, let location = workspace.document.paneHolding(tab.id),
           workspace.document.workspace.focusedPaneID != location.pane.id {
            workspace.update {
                $0.workspace.focusedPaneID = location.pane.id
                $0.workspace.selectedProjectID = location.project.id
            }
        }
        expandsFocusedPane = true
    }
}
