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

struct BrandMark: View {
    var size: CGFloat = 36

    var body: some View {
        ZStack {
            BrandTriangle()
                .fill(AppColor.brandGradient)
            Text("A")
                .font(.system(size: size * 0.42, weight: .bold))
                .foregroundStyle(.white)
                .offset(y: size * 0.04)
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

private struct BrandTriangle: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: rect.midX, y: rect.minY + rect.height * 0.08))
        path.addLine(to: CGPoint(x: rect.maxX - rect.width * 0.06, y: rect.maxY - rect.height * 0.06))
        path.addLine(to: CGPoint(x: rect.minX + rect.width * 0.06, y: rect.maxY - rect.height * 0.06))
        path.closeSubpath()
        return path
    }
}

struct BrandLockup: View {
    var language: String

    var body: some View {
        HStack(spacing: 10) {
            BrandMark()
            VStack(alignment: .leading, spacing: 1) {
                Text("AdPilot")
                    .font(.system(size: 22, weight: .bold))
                    .foregroundStyle(AppColor.foreground)
                Text(Copy.text("Your AI Advertising Agency", "وكالتك الإعلانية بالذكاء الاصطناعي", language: language))
                    .font(AppFont.caption)
                    .foregroundStyle(AppColor.mutedForeground)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

enum Copy {
    static func text(_ en: String, _ ar: String, language: String) -> String {
        language == "ar" ? ar : en
    }
}

enum Portal {
    static let page = Color(red: 0.961, green: 0.961, blue: 0.969)
    static let ink = Color(red: 0.090, green: 0.090, blue: 0.110)
    static let muted = Color(red: 0.420, green: 0.420, blue: 0.460)
    static let purple = Color(red: 0.451, green: 0.322, blue: 0.961)
    static let card = Color.white
    static let hairline = Color(red: 0.839, green: 0.839, blue: 0.855)
    static let radius: CGFloat = 20
    static let hero = AppColor.heroGradient
}

enum PortalChrome {
    static func install() {
        let page = UIColor(red: 0.961, green: 0.961, blue: 0.969, alpha: 1)
        let ink = UIColor(red: 0.090, green: 0.090, blue: 0.110, alpha: 1)
        let muted = UIColor(red: 0.420, green: 0.420, blue: 0.460, alpha: 1)
        let purple = UIColor(red: 0.451, green: 0.322, blue: 0.961, alpha: 1)

        let nav = UINavigationBarAppearance()
        nav.configureWithOpaqueBackground()
        nav.backgroundColor = page
        nav.shadowColor = UIColor(white: 0, alpha: 0.06)
        nav.titleTextAttributes = [.foregroundColor: ink]
        nav.largeTitleTextAttributes = [.foregroundColor: ink]
        UINavigationBar.appearance().standardAppearance = nav
        UINavigationBar.appearance().scrollEdgeAppearance = nav
        UINavigationBar.appearance().compactAppearance = nav
        UINavigationBar.appearance().tintColor = purple

        let tab = UITabBarAppearance()
        tab.configureWithOpaqueBackground()
        tab.backgroundColor = page
        tab.shadowColor = UIColor(white: 0, alpha: 0.08)
        let item = UITabBarItemAppearance()
        item.normal.iconColor = muted
        item.normal.titleTextAttributes = [.foregroundColor: muted]
        item.selected.iconColor = purple
        item.selected.titleTextAttributes = [.foregroundColor: purple]
        tab.stackedLayoutAppearance = item
        tab.inlineLayoutAppearance = item
        tab.compactInlineLayoutAppearance = item
        UITabBar.appearance().standardAppearance = tab
        UITabBar.appearance().scrollEdgeAppearance = tab
    }
}

struct PortalMark: View {
    var size: CGFloat = 36

    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.32, style: .continuous)
            .fill(AppColor.brandGradient)
            .frame(width: size, height: size)
            .overlay {
                Text("A")
                    .font(.system(size: size * 0.48, weight: .bold, design: .rounded))
                    .foregroundStyle(.white)
            }
            .accessibilityHidden(true)
    }
}

struct PortalMonogram: View {
    var name: String
    var size: CGFloat = 44

    private var letter: String {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let first = trimmed.first else { return "A" }
        return String(first).uppercased()
    }

    var body: some View {
        Circle()
            .fill(Portal.hero)
            .frame(width: size, height: size)
            .overlay {
                Text(letter)
                    .font(.system(size: size * 0.4, weight: .bold, design: .rounded))
                    .foregroundStyle(.white)
            }
            .accessibilityHidden(true)
    }
}

struct PortalWordmark: View {
    var language: String

    var body: some View {
        HStack(spacing: 10) {
            PortalMark()
            Text(Copy.text("Ad portal", "بوابة الإعلانات", language: language))
                .font(.system(size: 20, weight: .semibold))
                .foregroundStyle(Portal.ink)
        }
        .accessibilityElement(children: .combine)
    }
}

struct PortalTitleBlock: View {
    var title: String
    var subtitle: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(.system(size: 34, weight: .bold))
                .foregroundStyle(Portal.ink)
                .fixedSize(horizontal: false, vertical: true)
            if let subtitle, !subtitle.isEmpty {
                Text(subtitle)
                    .font(AppFont.secondary)
                    .foregroundStyle(Portal.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

private struct PortalSurface: ViewModifier {
    func body(content: Content) -> some View {
        content
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Portal.card)
            .clipShape(RoundedRectangle(cornerRadius: Portal.radius, style: .continuous))
            .appShadow(.card)
    }
}

extension View {
    func portalSurface() -> some View {
        modifier(PortalSurface())
    }
}
