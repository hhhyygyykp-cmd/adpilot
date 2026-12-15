import SwiftUI

@main
struct AdPilotApp: App {
    @StateObject private var model = AppModel()
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage("adpilot.appearance") private var appearance = AppAppearance.dark
    @State private var restoring = true

    var body: some Scene {
        WindowGroup {
            RootView(restoring: restoring)
                .environmentObject(model)
                .environment(\.layoutDirection, model.language == "ar" ? .rightToLeft : .leftToRight)
                .environment(\.locale, Locale(identifier: model.language))
                .tint(AppColor.primary)
                .background(AppColor.background)
                .preferredColorScheme(appearance.scheme)
                .task {
                    await model.restore()
                    restoring = false
                }
                .onChange(of: scenePhase) { _, phase in
                    if phase == .active && !restoring {
                        Task {
                            if model.customer == nil { await model.restore() }
                            else { await model.refreshLocalTestMode() }
                        }
                    }
                }
                .onOpenURL { url in
                    model.handleIncomingURL(url)
                }
        }
    }
}

struct RootView: View {
    @EnvironmentObject private var model: AppModel
    @State private var toastText: String?
    var restoring = false

    var body: some View {
        Group {
            if restoring {
                StartupView(language: model.language)
            } else if model.customer == nil {
                AuthView()
            } else {
                MainTabs()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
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

private struct StartupView: View {
    let language: String

    var body: some View {
        VStack(spacing: AppSpacing.md) {
            Text("AD Pilot")
                .font(AppFont.screenTitle.font(arabic: false))
                .foregroundStyle(AppColor.foreground)
            ProgressView()
                .tint(AppColor.primary)
                .accessibilityLabel(Copy.text("Opening AdPilot", "جارٍ فتح أدبايلوت", language: language))
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color("LaunchBackground").ignoresSafeArea())
    }
}

struct MainTabs: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        TabView(selection: tab) {
            HomeView().tag(0).tabItem { Label(Copy.text("Home", "الرئيسية", language: model.language), systemImage: "house") }
            AssistantTab().tag(3).tabItem { Label(Copy.text("Assistant", "المساعد", language: model.language), systemImage: "sparkles") }
            AdsDashboardView().tag(1).tabItem { Label(Copy.text("My Ads", "إعلاناتي", language: model.language), systemImage: "square.grid.2x2") }
            ReelsView().tag(2).tabItem { Label(Copy.text("Reels", "ريلز", language: model.language), systemImage: "play.rectangle") }
            if model.customer?.isAdmin == true {
                AdminDashboardView().tag(5).tabItem {
                    Label(Copy.text("Admin", "الإدارة", language: model.language), systemImage: "checkmark.shield")
                }
            }
            AccountView().tag(4).tabItem { Label(Copy.text("Profile", "الملف", language: model.language), systemImage: "person") }
        }
        .toolbarBackground(AppColor.background, for: .tabBar)
        .toolbarBackground(.visible, for: .tabBar)
        .toolbarColorScheme(colorScheme, for: .tabBar)
        .sheet(isPresented: $model.showCampaignDetail) {
            CampaignDetailView()
                .environment(\.layoutDirection, model.language == "ar" ? .rightToLeft : .leftToRight)
                .environment(\.locale, Locale(identifier: model.language))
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
