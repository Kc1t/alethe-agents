import AletheModel

extension AppEnvironment {
    static let expandFocusedPaneKey = "workspace.expandFocusedPane"

    var canExpandFocusedPane: Bool {
        guard let workspace else { return false }
        return FocusEmphasis.applies(toPaneCount: workspace.document.onScreenPaneCount(web: metrics.isWebInterface))
    }
}
