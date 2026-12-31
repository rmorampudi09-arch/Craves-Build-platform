import XCTest
/** One real finger drag (DRAG = "x0,y0,x1,y1" in points) or a turn of the device (TURN = side | up) on the running Craves app. */
final class SwipeTests: XCTestCase {
  func testDrag() {
    let app = XCUIApplication(bundleIdentifier: "com.cravesapp")
    XCTAssertTrue(app.state == .runningForeground || app.state == .runningBackground, "Craves is not running")
    app.activate()
    let env = ProcessInfo.processInfo.environment
    if let turn = env["TURN"], !turn.isEmpty { XCUIDevice.shared.orientation = turn == "side" ? .landscapeLeft : .portrait; sleep(2); return }
    if let tap = env["TAP"], !tap.isEmpty { let p = tap.split(separator: ",").map { Double($0)! }; app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: p[0], dy: p[1])).tap(); sleep(1); return }
    if let words = env["TYPE"], !words.isEmpty { app.typeText(words == "DEL" ? XCUIKeyboardKey.delete.rawValue : words); sleep(1); return }
    let n = env["DRAG"]!.split(separator: ",").map { Double($0)! }
    let at = { (x: Double, y: Double) in app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: x, dy: y)) }
    let speed: XCUIGestureVelocity = env["SPEED"] == "slow" ? .slow : env["SPEED"] == "default" ? .default : .fast
    at(n[0], n[1]).press(forDuration: Double(env["PRESS"] ?? "") ?? 0.05, thenDragTo: at(n[2], n[3]), withVelocity: speed, thenHoldForDuration: 0)
  }
}
