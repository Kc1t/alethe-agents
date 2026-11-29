import XCTest

@MainActor
final class SidebarScrollTests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    func testScrollingTheSidebarKeepsItsHeight() throws {
        let (app, dataRoot) = launchAlethe(arguments: ["-AletheUITestSeed", "sidebarLarge",
                                                        "-debug.sidebarScrollSelfTest", "YES"])
        defer { app.terminate() }
        let log = dataRoot.appending(path: "sidebar-scroll-selftest.log")
        XCTAssertTrue(eventually(timeout: 30) { FileManager.default.fileExists(atPath: log.path) })
        let verdict = try String(contentsOf: log, encoding: .utf8).split(separator: "\n").last.map(String.init)
        XCTAssertEqual(verdict?.hasPrefix("PASS"), true, verdict ?? "no verdict")
    }
}
