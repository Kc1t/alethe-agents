import Foundation

extension AppEnvironment {
    var hasModalOpen: Bool { editorRequest != nil || !WebDialogCenter.shared.queue.isEmpty }
}
