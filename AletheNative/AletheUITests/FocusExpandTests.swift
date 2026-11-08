import XCTest

@MainActor
final class FocusExpandTests: XCTestCase {
    override func setUp() async throws {
        continueAfterFailure = false
    }

    private func element(_ app: XCUIApplication, _ identifier: String) -> XCUIElement {
        app.descendants(matching: .any)[identifier].firstMatch
    }

    private func expandButton(_ app: XCUIApplication, pane: String) -> XCUIElement {
        element(app, "pane.header.\(pane)").descendants(matching: .any)["pane.expandInGrid"].firstMatch
    }

    func testTerminalHeaderButtonExpandsThatTerminalAndTheFocusCarriesIt() {
        let (app, _) = launchAlethe(arguments: ["-AletheUITestSeed", "focusExpand"])
        let one = element(app, "pane.one"), two = element(app, "pane.two"), four = element(app, "pane.four")
        XCTAssertTrue(four.waitForExistence(timeout: 5))
        let isEven = { abs(one.frame.width - two.frame.width) < 2 && abs(one.frame.height - four.frame.height) < 2 }
        XCTAssertTrue(eventually(isEven), "six panes start in even rows of two")
        let even = four.frame

        XCTAssertTrue(expandButton(app, pane: "four").waitForExistence(timeout: 5), "every terminal offers the button")
        expandButton(app, pane: "four").click()
        XCTAssertTrue(eventually { four.frame.width > even.width * 1.3 && four.frame.height > even.height * 1.3 },
                      "the terminal whose button was clicked takes a larger column and row")
        XCTAssertTrue(eventually { one.frame.width < even.width && one.frame.height < even.height },
                      "a pane outside its row and column shrinks")
        XCTAssertTrue(eventually { !self.expandButton(app, pane: "one").exists },
                      "while expanding, only the expanded terminal keeps the button")

        one.click()
        XCTAssertTrue(eventually { one.frame.width > four.frame.width && one.frame.height > four.frame.height },
                      "clicking another terminal moves the emphasis")

        expandButton(app, pane: "one").click()
        XCTAssertTrue(eventually(isEven), "the expanded terminal's button turns the mode off")

        element(app, "leftSidebar.focusExpand").click()
        XCTAssertTrue(eventually { one.frame.width > two.frame.width }, "the sidebar checkbox turns the mode on")
        app.typeKey("f", modifierFlags: [.command, .option])
        XCTAssertTrue(eventually(isEven), "⌥⌘F turns the mode off and the grid is even again")
        app.terminate()
    }
}
