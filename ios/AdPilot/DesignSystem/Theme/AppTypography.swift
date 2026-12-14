import SwiftUI

enum AppFont {
    case largeTitle, screenTitle, section, body, secondary, caption, button, fieldLabel

    private var specification: (CGFloat, Font.TextStyle, Font.Weight) {
        switch self {
        case .largeTitle: return (34, .largeTitle, .semibold)
        case .screenTitle: return (28, .title, .semibold)
        case .section: return (20, .title3, .semibold)
        case .body: return (17, .body, .regular)
        case .secondary: return (15, .subheadline, .regular)
        case .caption: return (13, .caption, .regular)
        case .button: return (16, .body, .semibold)
        case .fieldLabel: return (15, .subheadline, .medium)
        }
    }

    func font(arabic: Bool, weight: Font.Weight? = nil) -> Font {
        let (size, style, defaultWeight) = specification
        return Font.custom(arabic ? "NotoSansArabic-Regular" : "Inter-Regular", size: size, relativeTo: style)
            .weight(weight ?? defaultWeight)
    }
}

private struct AppFontModifier: ViewModifier {
    @Environment(\.locale) private var locale
    var role: AppFont
    var weight: Font.Weight?

    func body(content: Content) -> some View {
        content.font(role.font(arabic: locale.language.languageCode?.identifier == "ar", weight: weight))
    }
}

extension View {
    func appFont(_ role: AppFont, weight: Font.Weight? = nil) -> some View {
        modifier(AppFontModifier(role: role, weight: weight))
    }
}
