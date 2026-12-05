import SwiftUI

@main
struct AdPilotApp: App {
    @StateObject private var model = AppModel()

    init() {
        PortalChrome.install()
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(model)
                .environment(\.layoutDirection, model.language == "ar" ? .rightToLeft : .leftToRight)
                .tint(Portal.purple)
                .preferredColorScheme(.light)
                .background(Portal.page)
                .task { await model.restore() }
                .onOpenURL { url in
                    model.handleIncomingURL(url)
                }
        }
    }
}

struct RootView: View {
    @EnvironmentObject private var model: AppModel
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
            AdsDashboardView().tag(1).tabItem { Label(Copy.text("Ads", "الإعلانات", language: model.language), systemImage: "chart.bar") }
            ReelsView().tag(2).tabItem { Label(Copy.text("Reels", "ريلز", language: model.language), systemImage: "play.rectangle.on.rectangle") }
            BusinessTab().tag(3).tabItem { Label(Copy.text("Business", "العمل", language: model.language), systemImage: "building.2") }
            if model.customer?.isAdmin == true {
                AgencyQueueView().tag(5).tabItem { Label(Copy.text("Queue", "القائمة", language: model.language), systemImage: "tray.full") }
            }
            AccountView().tag(4).tabItem { Label(Copy.text("Profile", "الملف", language: model.language), systemImage: "person") }
        }
        .toolbarBackground(Portal.page, for: .tabBar)
        .toolbarBackground(.visible, for: .tabBar)
        .toolbarColorScheme(.light, for: .tabBar)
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
