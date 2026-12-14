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
            Text("AD Pilot")
                .font(AppFont.screenTitle.font(arabic: false))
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
        HStack(alignment: .firstTextBaseline) {
            Text(title).appFont(.section).accessibilityAddTraits(.isHeader)
            Spacer(minLength: AppSpacing.xs)
            trailing()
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
    static func text(_ en: String, _ ar: String, language: String) -> String {
        language == "ar" ? ar : en
    }
}
