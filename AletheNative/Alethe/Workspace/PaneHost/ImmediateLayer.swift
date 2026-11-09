import QuartzCore

private let immediateGeometryKeys: Set<String> = ["bounds", "position"]

final class ImmediateLayer: CALayer {
    override func action(forKey event: String) -> CAAction? {
        immediateGeometryKeys.contains(event) ? nil : super.action(forKey: event)
    }
}

final class ImmediateShapeLayer: CAShapeLayer {
    override func action(forKey event: String) -> CAAction? {
        immediateGeometryKeys.contains(event) || event == "path" ? nil : super.action(forKey: event)
    }
}
