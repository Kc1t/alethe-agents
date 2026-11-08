import SwiftUI

public enum WindowControlKind: String, CaseIterable, Sendable {
    case close, minimize, zoom
}

public enum WindowControlMetrics {
    public static let diameter: CGFloat = 14
    public static let spacing: CGFloat = 9
    public static let leading: CGFloat = 9
    public static let glyph: CGFloat = 7
    public static var groupWidth: CGFloat {
        leading + diameter * CGFloat(WindowControlKind.allCases.count)
            + spacing * CGFloat(WindowControlKind.allCases.count - 1)
    }
}

struct WindowControlPalette {
    let fill: Color
    let rim: Color
    let glyph: Color

    init(fill: String, rim: String, glyph: String) {
        self.fill = ThemeColor(hex: fill)?.color ?? .clear
        self.rim = ThemeColor(hex: rim)?.color ?? .clear
        self.glyph = ThemeColor(hex: glyph)?.color ?? .clear
    }

    static let system: [WindowControlKind: WindowControlPalette] = [
        .close: WindowControlPalette(fill: "#ff5f57", rim: "#e0443e", glyph: "#4d0000"),
        .minimize: WindowControlPalette(fill: "#febc2e", rim: "#dea123", glyph: "#985712"),
        .zoom: WindowControlPalette(fill: "#28c840", rim: "#1aab29", glyph: "#006500"),
    ]
}

public struct AletheWindowControlStyle: ButtonStyle {
    let kind: WindowControlKind
    let showsGlyph: Bool
    let isActive: Bool

    public init(kind: WindowControlKind, showsGlyph: Bool, isActive: Bool) {
        self.kind = kind
        self.showsGlyph = showsGlyph
        self.isActive = isActive
    }

    public func makeBody(configuration: Configuration) -> some View {
        WindowControlBody(configuration: configuration, palette: WindowControlPalette.system[kind],
                          showsGlyph: showsGlyph, isLit: isActive || showsGlyph)
    }
}

private struct WindowControlBody: View {
    let configuration: ButtonStyleConfiguration
    let palette: WindowControlPalette?
    let showsGlyph: Bool
    let isLit: Bool
    @Environment(\.theme) private var theme
    @Environment(\.metrics) private var metrics

    var body: some View {
        let side = metrics.size(WindowControlMetrics.diameter)
        let fill = isLit ? palette?.fill ?? theme[.borderStrong] : theme[.borderStrong]
        let rim = isLit ? palette?.rim ?? theme[.border] : theme[.border]
        let glyph = palette?.glyph ?? theme[.fg]
        Circle()
            .fill(fill)
            .overlay(Circle().strokeBorder(rim, lineWidth: metrics.size(0.5)))
            .overlay(Circle().fill(glyph.opacity(configuration.isPressed ? 0.25 : 0)))
            .overlay {
                configuration.label
                    .foregroundStyle(glyph)
                    .opacity(showsGlyph ? 1 : 0)
            }
            .frame(width: side, height: side)
            .contentShape(Circle())
    }
}
