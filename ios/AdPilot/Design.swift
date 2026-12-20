import SwiftUI
import UIKit

enum Keyboard {
    static func dismiss() {
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    }
}

enum AppHaptic {
    static func notify(success: Bool) {
        UINotificationFeedbackGenerator().notificationOccurred(success ? .success : .error)
    }
}

enum AppAppearance: String, CaseIterable, Identifiable {
    case system, light, dark

    var id: Self { self }
    var scheme: ColorScheme? {
        switch self {
        case .system: return nil
        case .light: return .light
        case .dark: return .dark
        }
    }

    func label(_ language: String) -> String {
        switch self {
        case .system: return Copy.text("System", "حسب النظام", language: language)
        case .light: return Copy.text("Light", "فاتح", language: language)
        case .dark: return Copy.text("Dark", "داكن", language: language)
        }
    }
}

struct BrandLockup: View {
    var language: String

    var body: some View {
        VStack(alignment: .leading, spacing: AppSpacing.xs) {
            HStack(spacing: AppSpacing.sm) {
                Image(systemName: "paperplane.fill")
                    .font(.title3).foregroundStyle(AppColor.primary)
                    .frame(width: 42, height: 42)
                    .background(AppColor.primary.opacity(0.12), in: RoundedRectangle(cornerRadius: 13))
                    .accessibilityHidden(true)
                Text("AD Pilot")
                    .font(AppFont.screenTitle.font(arabic: false))
            }
            .foregroundStyle(AppColor.foreground)
            Text(Copy.text("Your AI advertising agency", "وكالتك الإعلانية بالذكاء الاصطناعي", language: language))
                .appFont(.secondary)
                .foregroundStyle(AppColor.mutedForeground)
        }
        .accessibilityElement(children: .combine)
    }
}

struct StudioSectionHeading<Trailing: View>: View {
    let title: String
    @ViewBuilder let trailing: () -> Trailing

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline) {
                Text(title).appFont(.section).accessibilityAddTraits(.isHeader).fixedSize()
                Spacer(minLength: AppSpacing.xs)
                trailing().fixedSize()
            }
            VStack(alignment: .leading, spacing: 0) {
                Text(title).appFont(.section).accessibilityAddTraits(.isHeader)
                trailing()
            }
        }
        .foregroundStyle(AppColor.foreground)
        .frame(minHeight: 32, alignment: .leading)
    }
}

extension StudioSectionHeading where Trailing == EmptyView {
    init(_ title: String) { self.init(title: title, trailing: { EmptyView() }) }
}

struct StudioStatus: View {
    let title: String
    var emphasized = false

    var body: some View {
        HStack(spacing: 6) {
            Circle()
                .fill(emphasized ? AppColor.primary : AppColor.mutedForeground)
                .frame(width: 5, height: 5)
                .accessibilityHidden(true)
            Text(title).appFont(.caption).foregroundStyle(AppColor.mutedForeground)
        }
    }
}

struct StudioRule: View {
    var body: some View {
        Rectangle()
            .fill(AppColor.border)
            .frame(height: 1)
            .accessibilityHidden(true)
    }
}

struct WorkspaceRow: View {
    let icon: String
    let title: String
    var detail: String?
    var showsDisclosure = false

    var body: some View {
        HStack(spacing: AppSpacing.sm) {
            Image(systemName: icon)
                .font(.body.weight(.medium))
                .foregroundStyle(AppColor.mutedForeground)
                .frame(width: 27, height: 32)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                Text(title).appFont(.fieldLabel).foregroundStyle(AppColor.foreground)
                if let detail { Text(detail).appFont(.caption).foregroundStyle(AppColor.mutedForeground) }
            }
            Spacer(minLength: AppSpacing.xs)
            if showsDisclosure {
                Image(systemName: "chevron.forward")
                    .font(.footnote.weight(.semibold)).foregroundStyle(AppColor.mutedForeground)
                    .accessibilityHidden(true)
            }
        }
        .frame(minHeight: 50)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

enum Copy {
    static let languages = ["en", "ar", "zh", "es", "fr", "ur"]
    static let names = ["en": "English", "ar": "العربية", "zh": "简体中文", "es": "Español", "fr": "Français", "ur": "اردو"]
    static var deviceLanguage: String {
        Locale.preferredLanguages.compactMap { $0.split(separator: "-").first.map(String.init) }
            .first(where: languages.contains) ?? "en"
    }
    static func rtl(_ language: String) -> Bool { language == "ar" || language == "ur" }
    private static let phrases: [String: [String: String]] = {
        guard let url = Bundle.main.url(forResource: "locales", withExtension: "json"),
              let data = try? Data(contentsOf: url) else { return [:] }
        return (try? JSONDecoder().decode([String: [String: String]].self, from: data)) ?? [:]
    }()
    static func error(_ value: String, language: String) -> String {
        phrases[language]?[value] ?? value
    }
    static func text(_ en: String, _ ar: String, language: String) -> String {
        if language == "ar" { return ar }
        if language == "en" { return en }
        return phrases[language]?[en] ?? en
    }
}

struct StudioShortcut: View {
    let icon: String
    let title: String
    let detail: String
    var tint: Color = AppColor.primary

    var body: some View {
        VStack(alignment: .leading, spacing: AppSpacing.xs) {
            HStack {
                Image(systemName: icon)
                    .font(.title3.weight(.medium))
                    .foregroundStyle(tint)
                    .frame(width: 38, height: 38)
                    .background(tint.opacity(0.12), in: RoundedRectangle(cornerRadius: 12))
                Spacer()
                Image(systemName: "chevron.forward").font(.caption.weight(.semibold))
                    .foregroundStyle(AppColor.mutedForeground)
            }.accessibilityHidden(true)
            Text(title).appFont(.fieldLabel, weight: .semibold)
                .foregroundStyle(AppColor.foreground)
            Text(detail).appFont(.caption).foregroundStyle(AppColor.mutedForeground)
        }
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
        .padding(AppSpacing.md)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(AppColor.card, in: RoundedRectangle(cornerRadius: AppRadius.card))
        .overlay(RoundedRectangle(cornerRadius: AppRadius.card).stroke(AppColor.border))
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}
