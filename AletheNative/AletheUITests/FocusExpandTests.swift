import XCTest

@MainActor
final class FocusExpandTests: XCTestCase {
    override func setUp() async throws {
        continueAfterFailure = false
    }

    private func element(_ app: XCUIApplication, _ identifier: String) -> XCUIElement {
        app.descendants(matching: .any)[identifier].firstMatch
    }

    func testFocusedTerminalGrowsInTheGridAndFollowsTheFocus() {
        let (app, _) = launchAlethe(arguments: ["-AletheUITestSeed", "focusExpand"])
        let one = element(app, "pane.one"), two = element(app, "pane.two"), four = element(app, "pane.four")
        XCTAssertTrue(four.waitForExistence(timeout: 5))
        XCTAssertTrue(eventually { abs(one.frame.width - two.frame.width) < 2 }, "six panes start in even rows of two")
        let even = four.frame

        element(app, "leftSidebar.focusExpand").click()
        four.click()
        XCTAssertTrue(eventually { four.frame.width > even.width * 1.3 && four.frame.height > even.height * 1.3 },
                      "the focused pane takes a larger column and row")
        XCTAssertTrue(eventually { one.frame.width < even.width && one.frame.height < even.height },
                      "a pane outside its row and column shrinks")

        one.click()
        XCTAssertTrue(eventually { one.frame.width > four.frame.width && one.frame.height > four.frame.height },
                      "focusing another pane moves the emphasis")

        app.typeKey("f", modifierFlags: [.command, .option])
        let isEven = { abs(one.frame.width - two.frame.width) < 2 && abs(one.frame.height - four.frame.height) < 2 }
        XCTAssertTrue(eventually(isEven), "⌥⌘F turns the mode off and the grid is even again")
        app.terminate()
    }
}
