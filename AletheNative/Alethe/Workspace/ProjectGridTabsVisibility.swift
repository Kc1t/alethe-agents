import AletheModel
import Foundation

enum ProjectGridTabsVisibility {
    static let key = "workspace.web.hiddenGridTabs"

    static func isHidden(_ project: ProjectID, in stored: String) -> Bool {
        ids(stored).contains(project.rawValue)
    }

    static func toggled(_ project: ProjectID, in stored: String) -> String {
        var hidden = ids(stored)
        if hidden.remove(project.rawValue) == nil { hidden.insert(project.rawValue) }
        return hidden.sorted().joined(separator: "|")
    }

    private static func ids(_ stored: String) -> Set<String> {
        Set(stored.split(separator: "|").map(String.init))
    }
}
