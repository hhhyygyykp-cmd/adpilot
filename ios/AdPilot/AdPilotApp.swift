import SwiftUI

/// Device appearance. System leaves the phone setting in charge.
enum AppearanceChoice: String {
    static let storageKey = "adpilot.appearance"

    case light
    case dark
    case system

    var colorScheme: ColorScheme? {
        switch self {
        case .light: return .light
        case .dark: return .dark
        case .system: return nil
        }
    }

    static func stored(_ raw: String) -> AppearanceChoice {
        AppearanceChoice(rawValue: raw) ?? .system
    }
}

@main
struct AdPilotApp: App {
    @StateObject private var model = AppModel()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(model)
                .environment(\.layoutDirection, model.language == "ar" ? .rightToLeft : .leftToRight)
                .tint(AppColor.primary)
                .background(AppColor.background)
                .task { await model.restore() }
                .onOpenURL { url in
                    model.handleIncomingURL(url)
                }
        }
    }
}

struct RootView: View {
    @EnvironmentObject private var model: AppModel
    @AppStorage(AppearanceChoice.storageKey) private var appearance = AppearanceChoice.system.rawValue
    @State private var toastText: String?

    var body: some View {
        Group {
            if model.customer == nil {
                AuthView()
            } else {
                MainTabs()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .preferredColorScheme(AppearanceChoice.stored(appearance).colorScheme)
        .background(AppColor.background.ignoresSafeArea())
        .overlay(alignment: .top) {
            if let toastText, model.customer != nil, model.tab != 4 {
                AppToast(message: toastText) {
                    self.toastText = nil
                    model.errorMessage = nil
                }
                .padding(.horizontal, AppSpacing.md)
                .padding(.top, AppSpacing.sm)
            }
        }
        .onChange(of: model.errorMessage) { _, newValue in
            guard let newValue, !newValue.isEmpty else {
                toastText = nil
                return
            }
            if model.customer == nil || model.tab == 4 {
                toastText = nil
                return
            }
            Keyboard.dismiss()
            toastText = newValue
        }
    }
}

struct MainTabs: View {
    @EnvironmentObject private var model: AppModel

    var body: some View {
        TabView(selection: tab) {
            HomeView().tag(0).tabItem { Label(Copy.text("Home", "الرئيسية", language: model.language), systemImage: "house") }
            AdsDashboardView().tag(1).tabItem { Label(Copy.text("My Ads", "إعلاناتي", language: model.language), systemImage: "chart.bar") }
            ReelsView().tag(2).tabItem { Label(Copy.text("Reels", "ريلز", language: model.language), systemImage: "play.rectangle.on.rectangle") }
            BusinessTab().tag(3).tabItem { Label(Copy.text("Business", "العمل", language: model.language), systemImage: "building.2") }
            if model.customer?.isAdmin == true {
                AgencyQueueView().tag(5).tabItem { Label(Copy.text("Queue", "القائمة", language: model.language), systemImage: "tray.full") }
            }
            AccountView().tag(4).tabItem { Label(Copy.text("Settings", "الإعدادات", language: model.language), systemImage: "gearshape") }
        }
        .toolbarBackground(AppColor.background, for: .tabBar)
        .toolbarBackground(.visible, for: .tabBar)
        .sheet(isPresented: $model.showCampaignDetail) {
            CampaignDetailView()
                .interactiveDismissDisabled(model.busy)
        }
    }

    private var tab: Binding<Int> {
        Binding(
            get: { model.tab },
            set: { newValue in
                Keyboard.dismiss()
                model.tab = newValue
            }
        )
    }
}
