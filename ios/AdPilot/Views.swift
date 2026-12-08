import AVKit
import PhotosUI
import SwiftUI
import UIKit

struct AuthView: View {
    @EnvironmentObject private var model: AppModel
    @State private var registering = true
    @State private var name = ""
    @State private var email = ""
    @State private var password = ""
    @State private var language = "en"

    var body: some View {
        let canSubmit = !model.busy && email.contains("@") && password.count >= 8 && (!registering || name.count >= 2)
        return ScrollView {
            VStack(alignment: .leading, spacing: AppSpacing.lg) {
                BrandLockup(language: language)
                Text(Copy.text(
                    "Tell us what you want to promote. Your AI advertising agency handles the rest.",
                    "أخبرنا بما تريد الترويج له. وكالتك الإعلانية تتولى الباقي.",
                    language: language
                ))
                .font(AppFont.secondary)
                .foregroundStyle(AppColor.mutedForeground)
                Picker("", selection: $registering) {
                    Text(Copy.text("Create account", "حساب جديد", language: language)).tag(true)
                    Text(Copy.text("Sign in", "دخول", language: language)).tag(false)
                }
                .pickerStyle(.segmented)
                .accessibilityLabel(Copy.text("Account mode", "نوع الحساب", language: language))
                .onChange(of: registering) { _, _ in Keyboard.dismiss() }
                if registering {
                    AppTextField(
                        label: Copy.text("Your name", "اسمك", language: language),
                        text: $name
                    )
                    Picker(Copy.text("Language", "اللغة", language: language), selection: $language) {
                        Text("English").tag("en")
                        Text("العربية").tag("ar")
                    }
                }
                AppTextField(
                    label: Copy.text("Email", "البريد", language: language),
                    text: $email,
                    keyboardType: .emailAddress,
                    textInputAutocapitalization: .never
                )
                AppTextField(
                    label: Copy.text("Password", "كلمة المرور", language: language),
                    text: $password,
                    isSecure: true
                )
                Text(Copy.text(
                    "If OpenAI is enabled, AdPilot may send brief text you type to OpenAI to extract campaign fields. This is optional; AdPilot works without it.",
                    "إذا فُعّل OpenAI، قد يُرسل أدبايلوت نص الملخص الذي تكتبه إلى OpenAI لاستخراج حقول الحملة. هذا اختياري؛ يعمل أدبايلوت بدونه.",
                    language: language
                ))
                .font(AppFont.caption)
                .foregroundStyle(AppColor.mutedForeground)
                if let error = model.errorMessage, !error.isEmpty {
                    Text(error)
                        .font(AppFont.caption)
                        .foregroundStyle(AppColor.destructive)
                        .accessibilityLabel(error)
                }
                AppButton(
                    registering
                        ? Copy.text("Create account", "إنشاء الحساب", language: language)
                        : Copy.text("Sign in", "تسجيل الدخول", language: language),
                    isLoading: model.busy,
                    isEnabled: canSubmit
                ) {
                    Keyboard.dismiss()
                    model.errorMessage = nil
                    Task {
                        if registering {
                            await model.register(name: name, email: email, password: password, language: language)
                        } else {
                            await model.login(email: email, password: password)
                        }
                    }
                }
            }
            .padding(AppSpacing.xl)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(AppColor.background)
    }
}

struct HomeView: View {
    @EnvironmentObject private var model: AppModel
    @State private var showNewAd = false
    @State private var showPublishing = false
    @State private var showAllAds = false
    @State private var selectedAdID: String?
    @State private var notice: String?

    /// The create-ad hero stays charcoal with light type in both appearances.
    private let card = Color(red: 0.11, green: 0.11, blue: 0.13)

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: AppSpacing.lg) {
                    header
                    VStack(alignment: .leading, spacing: 6) {
                        Text(Copy.text("Overview", "نظرة عامة", language: model.language))
                            .font(.system(size: 34, weight: .bold))
                            .foregroundStyle(AppColor.foreground)
                        Text(Copy.text(
                            "Submit an ad and track its progress.",
                            "أرسل إعلاناً وتابع تقدمه.",
                            language: model.language
                        ))
                        .font(AppFont.secondary)
                        .foregroundStyle(AppColor.mutedForeground)
                    }
                    submissionCard
                    recentAds
                    performanceRow
                    publishingRow
                    if let notice {
                        Text(notice)
                            .font(AppFont.caption)
                            .foregroundStyle(AppColor.mutedForeground)
                    }
                }
                .padding(AppSpacing.lg)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(AppColor.background.ignoresSafeArea())
            .toolbar(.hidden, for: .navigationBar)
            .fullScreenCover(isPresented: $showNewAd) { NewAdFlow() }
            .sheet(isPresented: $showPublishing) { publishingSheet }
            .sheet(isPresented: $showAllAds, onDismiss: {
                if let id = selectedAdID {
                    selectedAdID = nil
                    Task { await model.openCampaign(id) }
                }
            }) {
                AllAdsView { id in selectedAdID = id; showAllAds = false }
            }
            .task(id: model.tab) {
                guard model.tab == 0 else { return }
                await model.refreshLists()
            }
        }
    }

    private var header: some View {
        HStack(spacing: AppSpacing.sm) {
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(AppColor.primary)
                .frame(width: 36, height: 36)
                .overlay {
                    Text("A")
                        .font(.system(size: 18, weight: .bold))
                        .foregroundStyle(.white)
                }
                .accessibilityHidden(true)
            Text(Copy.text("Ad portal", "بوابة الإعلانات", language: model.language))
                .font(.system(size: 20, weight: .semibold))
                .foregroundStyle(AppColor.foreground)
            Spacer(minLength: AppSpacing.sm)
            Button {
                notice = Copy.text("No notifications yet.", "لا إشعارات بعد.", language: model.language)
            } label: {
                Image(systemName: "bell")
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(AppColor.foreground)
                    .frame(width: 44, height: 44)
                    .background(Circle().fill(AppColor.card))
                    .overlay(Circle().stroke(AppColor.border, lineWidth: 1))
            }
            .accessibilityLabel(Copy.text("Notifications", "الإشعارات", language: model.language))
        }
    }

    private var submissionCard: some View {
        HStack(alignment: .center, spacing: AppSpacing.md) {
            VStack(alignment: .leading, spacing: 8) {
                Text(Copy.text("AD SUBMISSION", "إرسال إعلان", language: model.language))
                    .font(.system(size: 12, weight: .semibold))
                    .tracking(0.6)
                    .foregroundStyle(.white.opacity(0.62))
                Text(Copy.text("Create an ad", "أنشئ إعلاناً", language: model.language))
                    .font(.system(size: 26, weight: .bold))
                    .foregroundStyle(.white)
                Text(Copy.text(
                    "Send us your ad to publish on our social channels.",
                    "أرسل إعلانك لنشره على قنواتنا.",
                    language: model.language
                ))
                .font(AppFont.secondary)
                .foregroundStyle(.white.opacity(0.78))
                .fixedSize(horizontal: false, vertical: true)
                Button {
                    Keyboard.dismiss()
                    if model.activeBusiness == nil {
                        model.tab = 3
                    } else {
                        showNewAd = true
                    }
                } label: {
                    Text(Copy.text("+ New ad", "+ إعلان جديد", language: model.language))
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Color(red: 0.09, green: 0.09, blue: 0.11))
                        .padding(.horizontal, 16)
                        .frame(minHeight: 40)
                        .background(Capsule().fill(Color.white))
                }
                .padding(.top, 6)
                .accessibilityHint(Copy.text(
                    "Starts a new ad. It does not buy media or publish.",
                    "يبدأ إعلاناً جديداً. لا يشتري وسائط ولا ينشر.",
                    language: model.language
                ))
            }
            Spacer(minLength: 0)
            HomePhoneMark()
        }
        .padding(AppSpacing.lg)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(card)
        .clipShape(RoundedRectangle(cornerRadius: 28, style: .continuous))
    }

    private var recentAds: some View {
        VStack(alignment: .leading, spacing: AppSpacing.sm) {
            HStack {
                Text(Copy.text("Recent ads", "الإعلانات الأخيرة", language: model.language))
                    .font(.system(size: 22, weight: .bold))
                    .foregroundStyle(AppColor.foreground)
                Spacer()
                Button(Copy.text("View all", "عرض الكل", language: model.language)) { showAllAds = true }
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(AppColor.primary)
            }
            if model.campaigns.isEmpty {
                Text(Copy.text(
                    "No ads yet. Create one and it will show up here.",
                    "لا إعلانات بعد. أنشئ إعلاناً ليظهر هنا.",
                    language: model.language
                ))
                .font(AppFont.secondary)
                .foregroundStyle(AppColor.mutedForeground)
                .padding(AppSpacing.md)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(AppColor.card)
                .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(AppColor.border, lineWidth: 1))
            } else {
                ForEach(Array(model.campaigns.prefix(3))) { item in
                    Button {
                        Task { await model.openCampaign(item.id) }
                    } label: {
                        HStack(spacing: AppSpacing.md) {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(item.displayName)
                                    .font(.system(size: 16, weight: .semibold))
                                    .foregroundStyle(AppColor.foreground)
                                    .lineLimit(1)
                                Text(statusLine(item))
                                    .font(.system(size: 13))
                                    .foregroundStyle(AppColor.mutedForeground)
                                    .lineLimit(2)
                            }
                            Spacer(minLength: AppSpacing.sm)
                            if let pill = statusPill(item) {
                                Text(pill.title)
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(pill.foreground)
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 6)
                                    .background(Capsule().fill(pill.background))
                            }
                        }
                        .padding(AppSpacing.md)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(AppColor.card)
                        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(AppColor.border, lineWidth: 1))
                    }
                    .accessibilityHint(Copy.text("Opens this ad", "يفتح هذا الإعلان", language: model.language))
                }
            }
        }
    }

    private var performanceRow: some View {
        Button {
            model.tab = 1
        } label: {
            HStack(spacing: AppSpacing.md) {
                Image(systemName: "chart.bar")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(AppColor.primary)
                    .frame(width: 36, height: 36)
                    .background(Circle().fill(AppColor.primary.opacity(0.12)))
                VStack(alignment: .leading, spacing: 2) {
                    Text(Copy.text("Ad performance", "أداء الإعلانات", language: model.language))
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(AppColor.foreground)
                    Text(Copy.text(
                        "Views, reach, saves, and shares for your ads",
                        "المشاهدات والوصول والحفظ والمشاركات لإعلاناتك",
                        language: model.language
                    ))
                    .font(.system(size: 13))
                    .foregroundStyle(AppColor.mutedForeground)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(AppColor.mutedForeground)
            }
            .padding(AppSpacing.md)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(AppColor.card)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(AppColor.border, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityHint(Copy.text(
            "Opens your ads and the numbers Instagram has measured.",
            "يفتح إعلاناتك والأرقام التي قاسها إنستغرام.",
            language: model.language
        ))
    }

    private var publishingRow: some View {
        Button {
            showPublishing = true
        } label: {
            HStack(spacing: AppSpacing.md) {
                Image(systemName: "megaphone")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(AppColor.primary)
                    .frame(width: 36, height: 36)
                    .background(Circle().fill(AppColor.primary.opacity(0.12)))
                VStack(alignment: .leading, spacing: 2) {
                    Text(Copy.text("How publishing works", "كيف يعمل النشر", language: model.language))
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(AppColor.foreground)
                    Text(Copy.text("From submission to social post", "من الإرسال إلى المنشور", language: model.language))
                        .font(.system(size: 13))
                        .foregroundStyle(AppColor.mutedForeground)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(AppColor.mutedForeground)
            }
            .padding(AppSpacing.md)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(AppColor.card)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(AppColor.border, lineWidth: 1))
        }
    }

    private var publishingSheet: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: AppSpacing.md) {
                Text(Copy.text(
                    "You send an ad request. Paid images and video run only after you confirm a price. Nothing is posted until you approve it and an administrator authorizes the agency Instagram account.",
                    "ترسل طلب إعلان. الصور والفيديو المدفوع يعملان فقط بعد أن تؤكد السعر. لا يُنشر شيء حتى توافق ويفوّض المسؤول حساب إنستغرام الخاص بالوكالة.",
                    language: model.language
                ))
                .font(AppFont.secondary)
                .foregroundStyle(AppColor.foreground)
                Spacer()
            }
            .padding(AppSpacing.lg)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(AppColor.background)
            .navigationTitle(Copy.text("How publishing works", "كيف يعمل النشر", language: model.language))
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(AppColor.background, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
        }
        .presentationDetents([.medium])
        .presentationBackground(AppColor.background)
    }

    private func statusLine(_ item: Campaign) -> String {
        if item.publications.contains(where: { $0.status == "published" }) {
            return Copy.text("Published on the agency Instagram account.", "نُشر على حساب إنستغرام الخاص بالوكالة.", language: model.language)
        }
        if item.publications.contains(where: { $0.status == "pending_admin" }) {
            return Copy.text("Approved and waiting for agency review.", "تمت الموافقة وهو بانتظار مراجعة الوكالة.", language: model.language)
        }
        if item.publications.contains(where: { $0.status == "authorized" }) {
            return Copy.text("Authorized and waiting to publish.", "مفوّض وبانتظار النشر.", language: model.language)
        }
        if item.generationStatus == "generating" {
            return Copy.text("Generation is in progress.", "التوليد قيد التنفيذ.", language: model.language)
        }
        if item.generationStatus == "failed" {
            return Copy.text("Generation failed. Open the ad to see the error and retry.", "تعذّر الإنشاء. افتح الإعلان لرؤية الخطأ والمحاولة مجدداً.", language: model.language)
        }
        if item.generationStatus == "ready" {
            return Copy.text("Your ad is ready. Open it to view the result.", "إعلانك جاهز. افتحه لرؤية النتيجة.", language: model.language)
        }
        switch item.status {
        case "drafting":
            return Copy.text("Draft. The brief is still open.", "مسودة. الملخص ما زال مفتوحاً.", language: model.language)
        case "brief_ready":
            return Copy.text("Ready to generate. Open to choose your ad and confirm the price.", "جاهز للإنشاء. افتح الإعلان لاختيار الفكرة وتأكيد السعر.", language: model.language)
        case "confirmed":
            return Copy.text("Confirmed. Media runs only after you authorize it.", "مؤكد. الوسائط تعمل فقط بعد تفويضك.", language: model.language)
        default:
            return item.status
        }
    }

    private func statusPill(_ item: Campaign) -> HomeStatusPill? {
        if item.publications.contains(where: { $0.status == "published" }) {
            return HomeStatusPill(
                title: Copy.text("Published", "منشور", language: model.language),
                foreground: Color(red: 0.08, green: 0.38, blue: 0.22),
                background: Color(red: 0.84, green: 0.95, blue: 0.86)
            )
        }
        if item.publications.contains(where: { $0.status == "pending_admin" || $0.status == "authorized" }) {
            return HomeStatusPill(
                title: Copy.text("In review", "قيد المراجعة", language: model.language),
                foreground: Color(red: 0.45, green: 0.28, blue: 0.05),
                background: Color(red: 1.0, green: 0.93, blue: 0.78)
            )
        }
        if item.status == "drafting" || item.status == "brief_ready" {
            return HomeStatusPill(
                title: item.status == "brief_ready"
                    ? Copy.text("Generate ad", "إنشاء الإعلان", language: model.language)
                    : Copy.text("Complete brief", "أكمل الملخص", language: model.language),
                foreground: Color(red: 0.25, green: 0.25, blue: 0.28),
                background: Color(red: 0.91, green: 0.91, blue: 0.93)
            )
        }
        return nil
    }
}

private struct HomeStatusPill {
    var title: String
    var foreground: Color
    var background: Color
}

private struct HomePhoneMark: View {
    var body: some View {
        RoundedRectangle(cornerRadius: 18, style: .continuous)
            .stroke(Color.white.opacity(0.85), lineWidth: 2)
            .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(Color.white.opacity(0.08)))
            .frame(width: 72, height: 120)
            .overlay {
                VStack(spacing: 8) {
                    RoundedRectangle(cornerRadius: 2, style: .continuous)
                        .fill(Color.white.opacity(0.7))
                        .frame(width: 28, height: 4)
                    Image(systemName: "play.fill")
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(.white)
                    Spacer(minLength: 0)
                }
                .padding(.top, 14)
                .padding(.bottom, 12)
            }
            .accessibilityHidden(true)
    }
}


struct CreativeImage: View {
    @EnvironmentObject private var model: AppModel
    let id: String
    var name: String = ""
    @State private var image: UIImage?
    @State private var shareFile: URL?
    @State private var failed = false

    var body: some View {
        Group {
            if let image {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
                    .clipShape(RoundedRectangle(cornerRadius: AppRadius.card, style: .continuous))
                    .overlay(alignment: .topLeading) {
                        AdNamePlate(name: name)
                            .padding(AppSpacing.sm)
                    }
                if let file = shareFile {
                    ShareLink(item: file) {
                        Text(Copy.text("Share", "مشاركة", language: model.language))
                            .font(AppFont.button)
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .accessibilityLabel(Copy.text("Share", "مشاركة", language: model.language))
                }
            } else if failed {
                Text(Copy.text("Image could not be loaded", "تعذر تحميل الصورة", language: model.language))
                    .font(AppFont.secondary)
                    .foregroundStyle(AppColor.destructive)
            } else {
                AppSkeleton(rows: 1)
            }
        }
        .task(id: id) {
            do {
                let data = try await model.creativeData(id)
                image = UIImage(data: data)
                failed = image == nil
                if image != nil {
                    let url = FileManager.default.temporaryDirectory.appendingPathComponent("adpilot-\(id).jpg")
                    try? data.write(to: url)
                    shareFile = url
                }
            } catch {
                failed = true
            }
        }
    }
}

struct CreativeVideo: View {
    @EnvironmentObject private var model: AppModel
    let id: String
    var name: String = ""
    @State private var player: AVPlayer?
    @State private var shareFile: URL?
    @State private var failed = false

    var body: some View {
        Group {
            if let player {
                VideoPlayer(player: player)
                    .frame(minHeight: 220)
                    .clipShape(RoundedRectangle(cornerRadius: AppRadius.card, style: .continuous))
                    .overlay(alignment: .topLeading) {
                        AdNamePlate(name: name)
                            .padding(AppSpacing.sm)
                    }
                if let file = shareFile {
                    ShareLink(item: file) {
                        Text(Copy.text("Share video", "شارك الفيديو", language: model.language))
                            .font(AppFont.button)
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }
                }
            } else if failed {
                Text(Copy.text("Video could not be loaded", "تعذر تحميل الفيديو", language: model.language))
                    .font(AppFont.secondary)
                    .foregroundStyle(AppColor.destructive)
            } else {
                AppSkeleton(rows: 1)
            }
        }
        .task(id: id) {
            do {
                let data = try await model.creativeData(id)
                let url = FileManager.default.temporaryDirectory.appendingPathComponent("adpilot-\(id).mp4")
                try data.write(to: url, options: .atomic)
                shareFile = url
                player = AVPlayer(url: url)
            } catch {
                failed = true
            }
        }
    }
}

struct ReelsView: View {
    @EnvironmentObject private var model: AppModel
    @State private var ads: [PublishedReel] = []
    @State private var isLoading = true
    @State private var currentID: String?
    @State private var next: String?
    @State private var error: String?
    @State private var openSheet: FeedSheet?
    @State private var savingLikes: Set<String> = []

    private enum FeedSheet: Identifiable {
        case advertiser(PublishedReel), comments(PublishedReel)

        var id: String {
            switch self {
            case .advertiser(let reel): return "advertiser-\(reel.id)"
            case .comments(let reel): return "comments-\(reel.id)"
            }
        }
    }

    var body: some View {
        NavigationStack {
            Group {
                if isLoading && ads.isEmpty {
                    AppSkeleton()
                        .padding(AppSpacing.lg)
                } else if let error, ads.isEmpty {
                    AppEmptyState(systemImage: "exclamationmark.circle", message: error,
                                  actionTitle: Copy.text("Retry", "أعد المحاولة", language: model.language)) {
                        Task { await load() }
                    }
                } else if ads.isEmpty {
                    AppEmptyState(
                        systemImage: "play.rectangle.on.rectangle",
                        message: Copy.text(
                            "Ads appear here once the agency publishes them.",
                            "تظهر الإعلانات هنا بعد نشرها من الوكالة.",
                            language: model.language
                        ),
                        actionTitle: Copy.text("Start from Home", "ابدأ من الرئيسية", language: model.language)
                    ) {
                        model.tab = 0
                    }
                } else {
                    ScrollView(.vertical) {
                        LazyVStack(spacing: 0) {
                            ForEach(ads) { reel in
                                ReelPage(
                                    reel: reel,
                                    playing: model.tab == 2 && currentID == reel.id && openSheet == nil,
                                    savingLike: savingLikes.contains(reel.id),
                                    toggleLike: { Task { await like(reel.id) } },
                                    openComments: { openSheet = .comments(reel) },
                                    openAdvertiser: { openSheet = .advertiser(reel) }
                                )
                                .containerRelativeFrame(.vertical)
                                .id(reel.id)
                            }
                        }
                        .scrollTargetLayout()
                    }
                    .scrollTargetBehavior(.paging)
                    .scrollPosition(id: $currentID)
                    .scrollIndicators(.hidden)
                    .refreshable { await load() }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(ads.isEmpty ? AppColor.background : Color.black)
            .navigationTitle(Copy.text("Reels", "ريلز", language: model.language))
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(AppColor.background, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            .task(id: model.tab) {
                guard model.tab == 2 else { return }
                await load()
            }
            .onChange(of: currentID) { _, id in
                if id == ads.last?.id, let next { Task { await load(before: next) } }
            }
            .sheet(item: $openSheet) { sheet in
                switch sheet {
                case .advertiser(let reel):
                    AdvertiserPage(reel: reel)
                case .comments(let reel):
                    ReelCommentsView(reel: reel) { count in
                        if let index = ads.firstIndex(where: { $0.id == reel.id }) { ads[index].commentCount = count }
                    }
                    .presentationDetents([.medium, .large])
                }
            }
        }
    }

    private func like(_ id: String) async {
        guard !savingLikes.contains(id), let reel = ads.first(where: { $0.id == id }) else { return }
        savingLikes.insert(id)
        defer { savingLikes.remove(id) }
        do {
            let state = try await model.setReelLike(id, liked: reel.liked != true)
            if let index = ads.firstIndex(where: { $0.id == id }) {
                ads[index].liked = state.liked
                ads[index].likeCount = state.likeCount
            }
            AppHaptic.notify(success: true)
        } catch {
            model.errorMessage = error.localizedDescription
        }
    }

    private func load(before: String? = nil) async {
        isLoading = true
        defer { isLoading = false }
        do {
            let page = try await model.publishedReels(before: before)
            guard !Task.isCancelled else { return }
            guard before == nil || before == next else { return }
            if before == nil { ads = page.reels }
            else {
                let existing = Set(ads.map(\.id))
                ads.append(contentsOf: page.reels.filter { !existing.contains($0.id) })
            }
            next = page.next
            if !ads.contains(where: { $0.id == currentID }) { currentID = ads.first?.id }
            error = nil
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription }
        }
    }
}

private struct ReelPage: View {
    @EnvironmentObject private var model: AppModel
    let reel: PublishedReel
    let playing: Bool
    let savingLike: Bool
    let toggleLike: () -> Void
    let openComments: () -> Void
    let openAdvertiser: () -> Void

    var body: some View {
        ZStack(alignment: .bottomLeading) {
            Color.black
            GeometryReader { geometry in
                Group {
                    if reel.kind == "video" { ReelVideo(id: reel.id, playing: playing) }
                    else { ReelStill(id: reel.id) }
                }
                .frame(width: geometry.size.width, height: geometry.size.height)
                .clipped()
            }
            LinearGradient(stops: [.init(color: .clear, location: 0.35), .init(color: .black.opacity(0.88), location: 1)],
                           startPoint: .top, endPoint: .bottom)
                .allowsHitTesting(false)
            HStack(alignment: .bottom, spacing: AppSpacing.md) {
                caption
                Spacer(minLength: 0)
                actions
            }
            .padding(.horizontal, AppSpacing.lg)
            .padding(.bottom, AppSpacing.xl + AppSpacing.lg)
        }
        .clipped()
        .accessibilityElement(children: .contain)
    }

    private var caption: some View {
        VStack(alignment: .leading, spacing: AppSpacing.sm) {
            Button(action: openAdvertiser) {
                HStack(spacing: 5) {
                    Text(reel.advertiserName).font(AppFont.section).lineLimit(2)
                    Image(systemName: "chevron.right").font(.caption2.bold())
                }
                .foregroundStyle(.white)
                .frame(minHeight: 44, alignment: .leading)
            }
            .buttonStyle(.plain)
            if !reel.caption.isEmpty {
                Text(reel.caption).font(AppFont.secondary).foregroundStyle(.white.opacity(0.9)).lineLimit(3)
            }
            if let url = reel.orderUrl {
                Link(destination: url) {
                    Label(Copy.text("Shop", "تسوّق", language: model.language), systemImage: "arrow.up.right")
                        .font(.subheadline.weight(.semibold))
                        .padding(.horizontal, 15)
                        .frame(minHeight: 44)
                        .foregroundStyle(.white)
                        .background(.white.opacity(0.17), in: Capsule())
                }
            }
        }
        .multilineTextAlignment(.leading)
    }

    private var actions: some View {
        VStack(spacing: 13) {
            Button(action: openAdvertiser) { ReelAvatar(name: reel.advertiserName, size: 48) }
                .buttonStyle(.plain)
                .accessibilityLabel(Copy.text("Open \(reel.advertiserName)’s profile", "افتح ملف \(reel.advertiserName)", language: model.language))
            Button(action: toggleLike) {
                ReelAction(icon: reel.liked == true ? "heart.fill" : "heart", count: reel.likeCount ?? 0, active: reel.liked == true)
            }
            .buttonStyle(.plain)
            .disabled(savingLike)
            .accessibilityLabel(reel.liked == true ? Copy.text("Unlike", "إلغاء الإعجاب", language: model.language) : Copy.text("Like", "إعجاب", language: model.language))
            .accessibilityValue((reel.likeCount ?? 0).formatted())
            Button(action: openComments) { ReelAction(icon: "bubble", count: reel.commentCount ?? 0) }
                .buttonStyle(.plain)
                .accessibilityLabel(Copy.text("Comments", "التعليقات", language: model.language))
                .accessibilityValue((reel.commentCount ?? 0).formatted())
            ShareLink(item: reel.shareURL) { ReelAction(icon: "square.and.arrow.up") }
                .buttonStyle(.plain)
                .accessibilityLabel(Copy.text("Share ad", "مشاركة الإعلان", language: model.language))
        }
    }
}

private struct ReelAvatar: View {
    let name: String
    let size: CGFloat

    var body: some View {
        Text(String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(1)).uppercased())
            .font(.system(size: size * 0.4, weight: .heavy, design: .rounded))
            .foregroundStyle(.white)
            .frame(width: size, height: size)
            .background {
                Circle().fill(LinearGradient(colors: [Color(red: 0.66, green: 0.36, blue: 0.99), Color(red: 0.35, green: 0.18, blue: 0.78)],
                                             startPoint: .topLeading, endPoint: .bottomTrailing))
            }
            .overlay { Circle().strokeBorder(.white.opacity(0.65), lineWidth: 2) }
            .accessibilityHidden(true)
    }
}

private struct ReelAction: View {
    let icon: String
    var count: Int? = nil
    var active = false

    var body: some View {
        VStack(spacing: 3) {
            Image(systemName: icon)
                .font(.system(size: 21, weight: .semibold))
                .foregroundStyle(active ? Color(red: 1, green: 0.40, blue: 0.57) : .white)
                .frame(width: 46, height: 46)
                .background(.black.opacity(0.38), in: Circle())
                .overlay { Circle().strokeBorder(.white.opacity(0.2), lineWidth: 1) }
            if let count {
                Text(count.formatted(.number.notation(.compactName)))
                    .font(.caption2.weight(.semibold)).foregroundStyle(.white)
                    .shadow(color: .black, radius: 2)
            }
        }
        .accessibilityHidden(true)
    }
}

private struct ReelCommentsView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    let reel: PublishedReel
    let onCountChange: (Int) -> Void
    @State private var comments: [ReelComment] = []
    @State private var next: String?
    @State private var text = ""
    @State private var commentID = UUID()
    @State private var busy = false
    @State private var loaded = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: AppSpacing.md) {
                    if let error {
                        Text(error).font(AppFont.caption).foregroundStyle(AppColor.destructive)
                        if !loaded {
                            Button(local("Retry", "أعد المحاولة")) { Task { await load() } }.disabled(busy)
                        }
                    }
                    if !loaded && busy { ProgressView().frame(maxWidth: .infinity) }
                    if loaded && comments.isEmpty {
                        AppEmptyState(systemImage: "bubble", message: local("Be the first to comment.", "كن أول من يعلّق."))
                    }
                    ForEach(comments) { comment in
                        HStack(alignment: .top, spacing: AppSpacing.sm) {
                            ReelAvatar(name: comment.author, size: 32)
                            VStack(alignment: .leading, spacing: 4) {
                                HStack(spacing: 8) {
                                    Text(comment.author).font(.subheadline.weight(.semibold))
                                    if let date = try? Date(comment.createdAt, strategy: .iso8601.year().month().day().time(includingFractionalSeconds: true).timeZone(separator: .colon)) {
                                        Text(date, style: .relative).font(.caption2).foregroundStyle(AppColor.mutedForeground)
                                    }
                                }
                                Text(comment.body).font(.subheadline).textSelection(.enabled)
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(.vertical, 4)
                    }
                    if let next {
                        Button(local("Earlier comments", "تعليقات أقدم")) { Task { await load(before: next) } }.disabled(busy)
                    }
                }
                .padding(AppSpacing.lg)
            }
            .safeAreaInset(edge: .bottom) { composer }
            .background(AppColor.background)
            .navigationTitle(local("Comments", "التعليقات"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(local("Done", "تم")) { dismiss() } } }
            .toolbarBackground(AppColor.background, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            .task { await load() }
        }
        .presentationBackground(AppColor.background)
    }

    private var composer: some View {
        HStack(alignment: .bottom, spacing: AppSpacing.sm) {
            TextField(local("Write a comment…", "اكتب تعليقاً…"), text: $text, axis: .vertical)
                .lineLimit(1...3)
                .padding(.horizontal, AppSpacing.md)
                .frame(minHeight: 44)
                .background(AppColor.card, in: RoundedRectangle(cornerRadius: 20))
                .disabled(busy)
                .onChange(of: text) { _, _ in commentID = UUID() }
            Button {
                Task { await post() }
            } label: {
                Image(systemName: "arrow.up").font(.headline.weight(.bold))
                    .foregroundStyle(.white).frame(width: 44, height: 44)
                    .background(AppColor.primary, in: Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(local("Post comment", "انشر التعليق"))
            .disabled(busy || cleanText.isEmpty || cleanText.utf16.count > 500)
            .opacity(busy || cleanText.isEmpty || cleanText.utf16.count > 500 ? 0.45 : 1)
        }
        .padding(.horizontal, AppSpacing.lg)
        .padding(.vertical, AppSpacing.sm)
        .background(AppColor.background.ignoresSafeArea())
    }

    private var cleanText: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    private func load(before: String? = nil) async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do { update(try await model.reelComments(reel.id, before: before), append: before != nil) }
        catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }

    private func post() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do {
            update(try await model.postReelComment(reel.id, commentID: commentID, text: cleanText), append: false)
            text = ""
            AppHaptic.notify(success: true)
        } catch { self.error = error.localizedDescription }
    }

    private func update(_ page: ReelCommentsPayload, append: Bool) {
        if append {
            let current = Set(comments.map(\.id))
            comments.append(contentsOf: page.comments.filter { !current.contains($0.id) })
        } else { comments = page.comments }
        next = page.next
        onCountChange(page.commentCount)
        loaded = true
        error = nil
    }

    private func local(_ en: String, _ ar: String) -> String { Copy.text(en, ar, language: model.language) }
}

private struct AdvertiserPage: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var profile: AdvertiserPayload?
    @State private var ads: [PublishedReel] = []
    @State private var next: String?
    @State private var showingCatalog = false
    @State private var loading = false
    @State private var error: String?
    let reel: PublishedReel

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: AppSpacing.lg) {
                    header
                    if let profile {
                        Picker(local("Profile section", "قسم الملف"), selection: $showingCatalog) {
                            Text(local("Ads", "الإعلانات")).tag(false)
                            Text(local("Catalog", "الكتالوج")).tag(true)
                        }
                        .pickerStyle(.segmented)
                        if showingCatalog { catalog(profile.products) }
                        else { adGrid }
                    } else if loading {
                        ProgressView().frame(maxWidth: .infinity)
                    }
                    if let error {
                        Text(error).font(AppFont.caption).foregroundStyle(AppColor.destructive)
                        Button(local("Retry", "أعد المحاولة")) {
                            Task { await load(before: profile == nil ? nil : next) }
                        }
                        .disabled(loading)
                    }
                }
                .padding(AppSpacing.lg)
            }
            .background(AppColor.background)
            .navigationTitle(local("Advertiser", "المعلن"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(local("Close", "إغلاق")) { dismiss() } } }
            .toolbarBackground(AppColor.background, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            .task { if profile == nil { await load() } }
        }
        .presentationBackground(AppColor.background)
    }

    private var header: some View {
        let name = profile?.name ?? reel.advertiserName
        let orderURL = profile == nil ? reel.orderUrl : profile?.orderUrl
        return VStack(alignment: .leading, spacing: AppSpacing.md) {
            HStack(alignment: .center, spacing: AppSpacing.md) {
                ReelAvatar(name: name, size: 68)
                VStack(alignment: .leading, spacing: 4) {
                    Text(name).font(AppFont.screenTitle)
                    if let profile {
                        Text(profile.isIndividual ? local("Creator", "منشئ محتوى") : local("Business", "شركة"))
                            .font(AppFont.caption).foregroundStyle(AppColor.mutedForeground)
                    }
                }
            }
            if let url = orderURL {
                Link(destination: url) {
                    Label(local("Visit store", "زيارة المتجر"), systemImage: "arrow.up.right")
                        .font(AppFont.button)
                        .foregroundStyle(.white)
                        .frame(maxWidth: .infinity, minHeight: 46)
                        .background(AppColor.primary, in: Capsule())
                }
            }
        }
        .padding(AppSpacing.lg)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background {
            RoundedRectangle(cornerRadius: AppRadius.card)
                .fill(LinearGradient(colors: [AppColor.primary.opacity(0.21), AppColor.card], startPoint: .topLeading, endPoint: .bottomTrailing))
        }
    }

    private var adGrid: some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            if ads.isEmpty {
                AppEmptyState(systemImage: "play.rectangle", message: local("No published ads yet.", "لا توجد إعلانات منشورة بعد."))
            }
            LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: AppSpacing.md) {
                ForEach(ads) { ad in
                    NavigationLink {
                        ReelAdDetail(reel: ad)
                    } label: {
                        adTile(ad)
                    }
                    .buttonStyle(.plain)
                }
            }
            if let next {
                AppButton(local("More ads", "المزيد من الإعلانات"), role: .outline, isLoading: loading) {
                    Task { await load(before: next) }
                }
            }
        }
    }

    private func adTile(_ ad: PublishedReel) -> some View {
        ZStack(alignment: .bottomLeading) {
            if ad.kind == "image" {
                GeometryReader { geometry in
                    ReelStill(id: ad.id).frame(width: geometry.size.width, height: geometry.size.height).clipped()
                }
            } else {
                LinearGradient(colors: [AppColor.primary.opacity(0.34), AppColor.card], startPoint: .topTrailing, endPoint: .bottomLeading)
                Image(systemName: "play.circle.fill").font(.system(size: 35)).foregroundStyle(.white.opacity(0.92))
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            LinearGradient(colors: [.clear, .black.opacity(0.86)], startPoint: .center, endPoint: .bottom)
            Text(ad.caption.isEmpty ? local(ad.kind == "video" ? "Video ad" : "Image ad", ad.kind == "video" ? "إعلان فيديو" : "إعلان مصوّر") : ad.caption)
                .font(AppFont.caption).foregroundStyle(.white).lineLimit(2)
                .multilineTextAlignment(.leading).padding(AppSpacing.sm)
        }
        .frame(height: 190)
        .clipShape(RoundedRectangle(cornerRadius: AppRadius.card))
    }

    private func catalog(_ products: [CatalogProduct]) -> some View {
        VStack(alignment: .leading, spacing: AppSpacing.sm) {
            if products.isEmpty {
                AppEmptyState(systemImage: "bag", message: local("This advertiser hasn’t added products yet.", "لم يُضف المعلن منتجات بعد."))
            }
            ForEach(products) { product in
                HStack(alignment: .top, spacing: AppSpacing.sm) {
                    Image(systemName: "bag").foregroundStyle(AppColor.primary).padding(9)
                        .background(AppColor.primary.opacity(0.13), in: RoundedRectangle(cornerRadius: 10))
                    VStack(alignment: .leading, spacing: 5) {
                        Text(product.name).font(AppFont.section)
                        if !product.description.isEmpty {
                            Text(product.description).font(AppFont.secondary).foregroundStyle(AppColor.mutedForeground)
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(AppSpacing.md)
                .background(AppColor.card, in: RoundedRectangle(cornerRadius: AppRadius.card))
            }
        }
    }

    private func load(before: String? = nil) async {
        guard !loading else { return }
        loading = true
        defer { loading = false }
        do {
            if let before {
                let page = try await model.publishedReels(advertiser: reel.advertiserId, before: before)
                let existing = Set(ads.map(\.id))
                ads.append(contentsOf: page.reels.filter { !existing.contains($0.id) })
                next = page.next
            } else {
                let loaded = try await model.advertiserProfile(reel.advertiserId)
                profile = loaded
                ads = loaded.reels
                next = loaded.next
            }
            error = nil
        } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }

    private func local(_ en: String, _ ar: String) -> String { Copy.text(en, ar, language: model.language) }
}

private struct ReelAdDetail: View {
    let reel: PublishedReel

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: AppSpacing.md) {
                GeometryReader { geometry in
                    Group {
                        if reel.kind == "video" { ReelVideo(id: reel.id, playing: true) }
                        else { ReelStill(id: reel.id) }
                    }
                    .frame(width: geometry.size.width, height: geometry.size.height)
                    .clipped()
                }
                .frame(height: 460)
                .background(.black)
                .clipShape(RoundedRectangle(cornerRadius: AppRadius.card))
                if !reel.caption.isEmpty { Text(reel.caption).font(AppFont.secondary) }
            }
            .padding(AppSpacing.lg)
        }
        .background(AppColor.background)
        .navigationTitle(reel.advertiserName)
        .toolbarBackground(AppColor.background, for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ShareLink(item: reel.shareURL) }
    }
}

struct AdNamePlate: View {
    let name: String

    var body: some View {
        if !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            Text(name)
                .font(.system(size: 17, weight: .bold))
                .foregroundStyle(Color(red: 0.1, green: 0.08, blue: 0.05))
                .lineLimit(2)
                .multilineTextAlignment(.leading)
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(Color.white.opacity(0.95), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .shadow(color: .black.opacity(0.35), radius: 8, y: 2)
                .accessibilityLabel(name)
        }
    }
}

private struct ReelStill: View {
    @EnvironmentObject private var model: AppModel
    let id: String
    @State private var image: UIImage?
    @State private var failed = false

    var body: some View {
        Group {
            if let image {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFill()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .clipped()
            } else if failed {
                Text(Copy.text("Image could not be loaded", "تعذر تحميل الصورة", language: model.language))
                    .font(AppFont.secondary)
                    .foregroundStyle(.white)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ProgressView().tint(.white)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .task(id: id) {
            do {
                let data = try await model.reelData(id)
                image = UIImage(data: data)
                failed = image == nil
            } catch {
                failed = true
            }
        }
    }
}

private struct ReelVideo: View {
    @EnvironmentObject private var model: AppModel
    let id: String
    let playing: Bool
    @State private var player: AVPlayer?
    @State private var failed = false
    @State private var file: URL?

    var body: some View {
        ZStack {
            if let player {
                ReelPlayerLayer(player: player)
            } else if failed {
                Text(Copy.text("Video could not be loaded", "تعذر تحميل الفيديو", language: model.language))
                    .font(AppFont.secondary)
                    .foregroundStyle(.white)
            } else {
                ProgressView().tint(.white)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .task(id: "\(id)-\(playing)") {
            guard playing else { return }
            if let player { player.play(); return }
            do {
                let data = try await model.reelData(id)
                try Task.checkCancellation()
                let url = FileManager.default.temporaryDirectory.appendingPathComponent("adpilot-reel-\(UUID().uuidString).mp4")
                try data.write(to: url, options: .atomic)
                file = url
                let next = AVPlayer(url: url)
                next.actionAtItemEnd = .none
                player = next
                if playing { next.play() }
            } catch {
                if !Task.isCancelled { failed = true }
            }
        }
        .onChange(of: playing) { _, isPlaying in
            if isPlaying {
                player?.play()
            } else {
                player?.pause()
            }
        }
        .onDisappear {
            player?.pause()
            player = nil
            if let file { try? FileManager.default.removeItem(at: file) }
            file = nil
        }
        .onReceive(NotificationCenter.default.publisher(for: .AVPlayerItemDidPlayToEndTime)) { note in
            guard let item = note.object as? AVPlayerItem, item == player?.currentItem else { return }
            player?.seek(to: .zero)
            if playing { player?.play() }
        }
    }
}

private struct ReelPlayerLayer: UIViewRepresentable {
    let player: AVPlayer

    func makeUIView(context: Context) -> ReelPlayerView {
        let view = ReelPlayerView()
        view.playerLayer.player = player
        view.playerLayer.videoGravity = .resizeAspectFill
        return view
    }

    func updateUIView(_ uiView: ReelPlayerView, context: Context) {
        uiView.playerLayer.player = player
    }
}

private final class ReelPlayerView: UIView {
    override static var layerClass: AnyClass { AVPlayerLayer.self }
    var playerLayer: AVPlayerLayer { layer as! AVPlayerLayer }
}

struct BusinessTab: View {
    @EnvironmentObject private var model: AppModel
    @State private var isLoading = true

    var body: some View {
        NavigationStack {
            Group {
                if isLoading && model.businesses.isEmpty {
                    AppSkeleton()
                        .padding(AppSpacing.lg)
                } else if model.businesses.isEmpty {
                    AppEmptyState(
                        systemImage: "building.2",
                        message: Copy.text("No businesses yet.", "لا أعمال بعد.", language: model.language),
                        actionTitle: Copy.text("Add", "إضافة", language: model.language)
                    ) {
                        Task { _ = await model.startBusiness() }
                    }
                } else {
                    List {
                        ForEach(model.businesses) { business in
                            NavigationLink {
                                BusinessChat(businessId: business.id)
                            } label: {
                                VStack(alignment: .leading, spacing: AppSpacing.xs) {
                                    Text(business.name.isEmpty ? Copy.text("New business", "عمل جديد", language: model.language) : business.name)
                                        .font(AppFont.body)
                                        .foregroundStyle(AppColor.foreground)
                                    if business.isActive {
                                        AppBadge(
                                            title: Copy.text("Active", "نشط", language: model.language),
                                            tone: .accent
                                        )
                                    }
                                }
                                .frame(minHeight: 44, alignment: .leading)
                            }
                            .listRowBackground(AppColor.card)
                        }
                    }
                    .scrollContentBackground(.hidden)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(AppColor.background)
            .navigationTitle(Copy.text("My Business", "أعمالي", language: model.language))
            .toolbarBackground(AppColor.background, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            .toolbar {
                Button(Copy.text("Add", "إضافة", language: model.language)) {
                    Task { _ = await model.startBusiness() }
                }
                .frame(minWidth: 44, minHeight: 44)
            }
            .task {
                isLoading = true
                await model.refreshLists()
                isLoading = false
            }
        }
    }
}

struct BusinessChat: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.scenePhase) private var scenePhase
    let businessId: String
    @State private var business: Business?
    @State private var draft = ""

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: AppSpacing.md) {
                if let business {
                    Text(business.name.isEmpty ? Copy.text("New business", "عمل جديد", language: model.language) : business.name)
                        .font(AppFont.screenTitle)
                        .foregroundStyle(AppColor.foreground)
                    if !business.isActive {
                        AppButton(Copy.text("Use for ads", "استخدمه للإعلانات", language: model.language)) {
                            Task {
                                model.errorMessage = nil
                                await model.activateBusiness(business.id)
                                await reload()
                                AppHaptic.notify(success: model.errorMessage == nil)
                            }
                        }
                    }
                    customerInstagramSection
                    Text(Copy.text("Your business assistant", "مساعد أعمالك", language: model.language))
                        .font(AppFont.section)
                        .foregroundStyle(AppColor.foreground)
                    ForEach(business.onboardingState.messages) { message in
                        ChatBubble(text: message.text, isUser: message.role == "customer")
                    }
                    ChatComposer(
                        text: $draft,
                        placeholder: Copy.text("Describe your business or ask for advice", "صف عملك أو اطلب نصيحة", language: model.language),
                        sendTitle: Copy.text("Send", "إرسال", language: model.language),
                        onSend: {
                            Keyboard.dismiss()
                            let text = draft
                            draft = ""
                            Task {
                                model.errorMessage = nil
                                await send(text: text)
                                AppHaptic.notify(success: model.errorMessage == nil)
                            }
                        }
                    )
                } else {
                    AppSkeleton(rows: 4)
                }
            }
            .padding(AppSpacing.lg)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(AppColor.background)
        .toolbarBackground(AppColor.background, for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        .task { await reload() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active {
                Task { await reload() }
            }
        }
    }

    @ViewBuilder
    private var customerInstagramSection: some View {
        VStack(alignment: .leading, spacing: AppSpacing.sm) {
            Text(Copy.text("Your Instagram", "إنستغرامك", language: model.language))
                .font(AppFont.section)
                .foregroundStyle(AppColor.foreground)
            Text(Copy.text(
                "Connect your own Instagram for analysis. Facebook will ask you to sign in. Do not choose @adpilot.ae. That account is only for the agency.",
                "اربط إنستغرامك للتحليل. سيطلب فيسبوك تسجيل الدخول. لا تختر @adpilot.ae. ذلك الحساب للوكالة فقط.",
                language: model.language
            ))
            .font(AppFont.caption)
            .foregroundStyle(AppColor.mutedForeground)
            Text(Copy.text(
                "AdPilot never posts from your Instagram. Only an administrator connects the publishing account from the Queue tab.",
                "أدبايلوت لا ينشر من إنستغرام الخاص بك. المسؤول وحده يربط حساب النشر من تبويب قائمة الانتظار.",
                language: model.language
            ))
            .font(AppFont.caption)
            .foregroundStyle(AppColor.mutedForeground)
            if let note = model.customerInstagram?.appReviewNote, !note.isEmpty {
                Text(note)
                    .font(AppFont.caption)
                    .foregroundStyle(AppColor.mutedForeground)
            }
            if let ig = model.customerInstagram, ig.status == "connected" {
                Text(Copy.text("Connected as", "متصل باسم", language: model.language) + " @" + (ig.username ?? ""))
                    .font(AppFont.secondary)
                    .foregroundStyle(AppColor.primary)
            } else {
                Text(Copy.text("Not connected", "غير متصل", language: model.language))
                    .font(AppFont.secondary)
                    .foregroundStyle(AppColor.mutedForeground)
            }
            if let error = model.customerInstagram?.lastError, !error.isEmpty {
                Text(error)
                    .font(AppFont.caption)
                    .foregroundStyle(AppColor.destructive)
            }
            AppButton(
                Copy.text("Connect Instagram", "ربط إنستغرام", language: model.language),
                isEnabled: !model.busy
            ) {
                Task {
                    await model.connectCustomerInstagram(businessId)
                    AppHaptic.notify(success: model.errorMessage == nil)
                }
            }
            AppButton(
                Copy.text("Disconnect Instagram", "فصل إنستغرام", language: model.language),
                role: .destructive,
                isEnabled: !model.busy && model.customerInstagram?.status == "connected"
            ) {
                Task { await model.disconnectCustomerInstagram(businessId) }
            }
        }
        .padding(AppSpacing.md)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(AppColor.card)
        .clipShape(RoundedRectangle(cornerRadius: AppRadius.card, style: .continuous))
    }

    private func reload() async {
        business = model.businesses.first { $0.id == businessId }
        if business == nil { await model.refreshLists() }
        business = model.businesses.first { $0.id == businessId }
        await model.loadCustomerInstagram(businessId)
    }

    private func send(text: String? = nil, skipRemaining: Bool = false) async {
        business = await model.sendBusiness(businessId, text: text, skipRemaining: skipRemaining) ?? business
    }
}

private struct ProfileEdit {
    var key: String
    var value: String
    var label: String

    static func parse(_ text: String, language: String) -> ProfileEdit? {
        let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: ".!?"))
        guard !value.isEmpty else { return nil }
        if let place = capture(value, pattern: #"(?i)^(?:we(?:\s+are|'re)|i(?:\s+am|'m))\s+(?:based\s+)?in\s+(.+)$"#), !place.isEmpty {
            return ProfileEdit(key: "location", value: place, label: language == "ar" ? "الموقع" : "location")
        }
        if value.lowercased().hasPrefix("http://") || value.lowercased().hasPrefix("https://") {
            return ProfileEdit(key: "website", value: value, label: language == "ar" ? "الموقع الإلكتروني" : "website")
        }
        let pattern = #"(?i)^(?:please\s+)?(?:change|update|set|edit|make|rename)?\s*(?:the\s+|our\s+)?(.+?)\s+(?:to|into|is|are|as|:)\s+(.+)$"#
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return nil }
        let ns = value as NSString
        let found = regex.firstMatch(in: value, range: NSRange(location: 0, length: ns.length))
        guard let found, found.numberOfRanges >= 3 else { return nil }
        let label = ns.substring(with: found.range(at: 1)).trimmingCharacters(in: .whitespaces)
        let nextValue = ns.substring(with: found.range(at: 2)).trimmingCharacters(in: .whitespaces)
        guard !nextValue.isEmpty else { return nil }
        let fields: [(String, String, String)] = [
            ("productsServices", "products and services", "المنتجات والخدمات"),
            ("targetCustomers", "customers", "العملاء"),
            ("brandPersonality", "brand personality", "شخصية العلامة"),
            ("marketingGoals", "marketing goals", "الأهداف التسويقية"),
            ("publicContact", "contact", "التواصل"),
            ("description", "description", "الوصف"),
            ("category", "category", "الفئة"),
            ("website", "website", "الموقع الإلكتروني"),
            ("location", "location", "الموقع"),
            ("name", "name", "الاسم"),
        ]
        let aliases: [String: [String]] = [
            "productsServices": ["products", "product", "services", "service", "products and services"],
            "targetCustomers": ["customers", "customer", "audience", "target customers", "target customer"],
            "brandPersonality": ["brand personality", "personality", "tone"],
            "marketingGoals": ["marketing goals", "marketing goal", "goals", "goal"],
            "publicContact": ["public contact", "contact", "phone", "whatsapp", "email"],
            "description": ["description", "about", "about us"],
            "category": ["category", "type", "type of business"],
            "website": ["website", "web site", "site", "url", "link"],
            "location": ["location", "city", "address"],
            "name": ["business name", "name"],
        ]
        let normalized = label.lowercased()
        guard let key = aliases.first(where: { $0.value.contains(normalized) })?.key,
              let field = fields.first(where: { $0.0 == key }) else { return nil }
        return ProfileEdit(key: key, value: nextValue, label: language == "ar" ? field.2 : field.1)
    }

    private static func capture(_ text: String, pattern: String) -> String? {
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return nil }
        let ns = text as NSString
        guard let found = regex.firstMatch(in: text, range: NSRange(location: 0, length: ns.length)),
              found.numberOfRanges >= 2 else { return nil }
        return ns.substring(with: found.range(at: 1)).trimmingCharacters(in: .whitespaces)
    }
}

private struct AdIdea: Identifiable {
    let id: String
    let title: String
    let hook: String
    let prompt: String
}

private struct MarketingAgentCard: View {
    @EnvironmentObject private var model: AppModel
    let business: Business
    let history: [Campaign]
    let instagram: InferredInsights?
    let ask: String
    let savedEdit: ProfileEdit?
    let onConfirm: (AdIdea) -> Void

    private var ideas: [AdIdea] {
        let subject = briefSubject
        let audience = firstText(business.targetCustomers, instagram?.audience ?? "", "people who would buy from this business")
        let place = business.location.trimmingCharacters(in: .whitespacesAndNewlines)
        let whereText = place.isEmpty ? "" : " in \(place)"
        let style = instagram?.visualIdentity.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let themes = instagram?.contentThemes.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let igProducts = instagram?.productsServices.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let direction = [
            style.isEmpty ? "" : "Follow the saved Instagram visual style: \(style).",
            themes.isEmpty ? "" : "Follow the saved Instagram theme: \(themes).",
            igProducts.isEmpty ? "" : "Instagram product notes: \(igProducts).",
            "The product in this brief is \(subject). Do not copy a product from an older campaign.",
            "Do not invent followers, likes, reach, or sales.",
        ].filter { !$0.isEmpty }.joined(separator: " ")
        return [
            AdIdea(
                id: "work",
                title: Copy.text("Show the work", "أظهر العمل", language: model.language),
                hook: Copy.text("Let people see \(subject) before they decide.", "دع الناس يرون \(subject) قبل أن يقرروا.", language: model.language),
                prompt: "Promote \(subject) for \(business.name). Show the real product or service\(whereText). Audience: \(audience). \(direction)"
            ),
            AdIdea(
                id: "moment",
                title: Copy.text("The customer's moment", "لحظة العميل", language: model.language),
                hook: Copy.text("\(audience) should recognize the moment they need \(subject).", "ينبغي أن يتعرف \(audience) على اللحظة التي يحتاجون فيها إلى \(subject).", language: model.language),
                prompt: "Promote \(subject) for \(business.name) by showing one customer moment for \(audience)\(whereText). \(direction)"
            ),
            AdIdea(
                id: "step",
                title: Copy.text("The next step", "الخطوة التالية", language: model.language),
                hook: Copy.text("One clear next step. No invented discount.", "خطوة تالية واضحة. دون خصم مختلق.", language: model.language),
                prompt: "Promote \(subject) for \(business.name) with one next step for \(audience)\(whereText). No discount unless it is already in this message: \(ask). \(direction)"
            ),
        ]
    }

    var body: some View {
        VStack(alignment: .leading, spacing: AppSpacing.sm) {
            Text(Copy.text("Marketing agent", "وكيل التسويق", language: model.language))
                .font(AppFont.caption)
                .foregroundStyle(AppColor.accent)
            Text(spoken)
                .font(AppFont.secondary)
                .foregroundStyle(AppColor.foreground)
            ForEach(ideas) { idea in
                VStack(alignment: .leading, spacing: 6) {
                    Text(idea.title)
                        .font(AppFont.body)
                        .foregroundStyle(AppColor.foreground)
                    Text(idea.hook)
                        .font(AppFont.caption)
                        .foregroundStyle(AppColor.mutedForeground)
                    Button(Copy.text("Use this idea", "استخدم هذه الفكرة", language: model.language)) {
                        onConfirm(idea)
                    }
                    .font(AppFont.button)
                    .frame(minHeight: 44)
                    .accessibilityHint(Copy.text(
                        "Starts a draft only. It does not buy media or publish.",
                        "يبدأ مسودة فقط. لا يشتري وسائط ولا ينشر.",
                        language: model.language
                    ))
                }
                .padding(AppSpacing.sm)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(AppColor.background)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
        }
        .padding(AppSpacing.md)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(AppColor.card)
        .clipShape(RoundedRectangle(cornerRadius: AppRadius.card, style: .continuous))
    }

    private var spoken: String {
        let name = business.name.isEmpty ? Copy.text("this business", "هذا العمل", language: model.language) : business.name
        let historyLine = history.isEmpty
            ? Copy.text("No earlier campaign is saved.", "لا توجد حملة سابقة محفوظة.", language: model.language)
            : Copy.text("Earlier campaigns: \(history.prefix(3).map(\.title).joined(separator: ", ")).", "حملات سابقة: \(history.prefix(3).map(\.title).joined(separator: "، ")).", language: model.language)
        let style = instagram?.visualIdentity.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let themes = instagram?.contentThemes.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let igProducts = instagram?.productsServices.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let instagramLine = [style, themes, igProducts].allSatisfy(\.isEmpty)
            ? Copy.text("No Instagram theme, style, or product notes are saved yet.", "لا توجد ملاحظات إنستغرام عن الأسلوب أو المنتجات بعد.", language: model.language)
            : Copy.text(
                "Saved Instagram notes — style: \(style.isEmpty ? "none" : style). Theme: \(themes.isEmpty ? "none" : themes). Products: \(igProducts.isEmpty ? "none" : igProducts). No metrics were invented.",
                "ملاحظات إنستغرام المحفوظة — الأسلوب: \(style.isEmpty ? "لا يوجد" : style). الموضوع: \(themes.isEmpty ? "لا يوجد" : themes). المنتجات: \(igProducts.isEmpty ? "لا يوجد" : igProducts). لم أخترع أرقاماً.",
                language: model.language
            )
        let editLine = savedEdit.map {
            Copy.text("I updated the \($0.label) to \($0.value).", "حدّثت \($0.label) إلى \($0.value).", language: model.language)
        }
        let hold = Copy.text(
            "I will not buy an image or video, and I will not publish, until you confirm.",
            "لن أشتري صورة أو فيديو، ولن أنشر، قبل أن تؤكد.",
            language: model.language
        )
        return [
            Copy.text("I'm the marketing agent for \(name). I read the saved profile, campaign history, and Instagram notes.", "أنا وكيل التسويق لـ \(name). قرأت الملف المحفوظ وسجل الحملات وملاحظات إنستغرام.", language: model.language),
            historyLine,
            instagramLine,
            editLine,
            hold,
        ].compactMap { $0 }.joined(separator: " ")
    }

    private var briefSubject: String {
        let spoken = ask.trimmingCharacters(in: .whitespacesAndNewlines)
        if !spoken.isEmpty {
            return spoken.count > 80 ? String(spoken.prefix(80)) + "…" : spoken
        }
        return firstText(business.productsServices, business.category, business.name, "this business")
    }

    private func firstText(_ values: String...) -> String {
        values.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.first { !$0.isEmpty } ?? ""
    }
}

private enum NewAdSource {
    case photo
    case generated
}

private enum NewAdFormat: String {
    case image
    case video
    case both
}

struct NewAdFlow: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var step = 1
    @State private var source: NewAdSource = .generated
    @State private var format: NewAdFormat = .image
    @State private var title = ""
    @State private var brief = ""
    @State private var callToAction = ""
    @State private var overlayText = ""
    @State private var photoItem: PhotosPickerItem?
    @State private var logoItem: PhotosPickerItem?
    @State private var logoData: Data?
    @State private var photoData: Data?
    @State private var photoName = ""
    @State private var photoAssetID: String?
    @State private var sending = false
    @State private var localError = ""
    @State private var showingCampaign = false
    @State private var personalWorkspaceReady = false
    @State private var personalWorkspaceID: String?
    @State private var personalWorkspaceRejected = false

    var body: some View {
        Group {
            if showingCampaign {
                CampaignDetailView()
            } else {
                requestForm
            }
        }
        .interactiveDismissDisabled(sending || model.busy)
    }

    private var requestForm: some View {
        NavigationStack {
            VStack(spacing: 0) {
                stepHeader
                ScrollView {
                    VStack(alignment: .leading, spacing: AppSpacing.lg) {
                        if step == 1 { setup } else if step == 2 { details } else { review }
                    }
                    .padding(AppSpacing.lg)
                }
                footer
            }
            .background(AppColor.background.ignoresSafeArea())
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(AppColor.background, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(Copy.text("Close", "إغلاق", language: model.language)) { dismiss() }
                        .disabled(sending)
                }
            }
        }
        .task {
            if let id = model.activeBusiness?.id {
                await model.loadCustomerInstagram(id)
            }
        }
        .onChange(of: photoItem) { _, item in
            guard let item else { return }
            photoData = nil
            photoAssetID = nil
            Task {
                if let data = try? await item.loadTransferable(type: Data.self) {
                    photoData = data
                    photoName = "product-photo.jpg"
                }
            }
        }
        .onChange(of: logoItem) { _, item in
            guard let item else { return }
            Task {
                do { logoData = try await item.loadTransferable(type: Data.self) }
                catch { localError = error.localizedDescription }
            }
        }
        .onChange(of: step) { _, newStep in
            guard newStep == 3 else { return }
            Task { await preparePersonalWorkspace() }
        }
    }

    private var stepHeader: some View {
        HStack(spacing: 8) {
            stepChip(1, Copy.text("01 Setup", "٠١ الإعداد", language: model.language))
            stepChip(2, Copy.text("02 Ad details", "٠٢ تفاصيل الإعلان", language: model.language))
            stepChip(3, Copy.text("03 Review", "٠٣ المراجعة", language: model.language))
        }
        .padding(.horizontal, AppSpacing.lg)
        .padding(.vertical, AppSpacing.sm)
    }

    private func stepChip(_ index: Int, _ title: String) -> some View {
        Text(title)
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(step == index ? AppColor.primaryForeground : AppColor.mutedForeground)
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(Capsule().fill(step == index ? AppColor.primary : AppColor.card))
            .overlay(Capsule().stroke(step == index ? Color.clear : AppColor.border, lineWidth: 1))
    }

    private var setup: some View {
        let language = model.language
        return VStack(alignment: .leading, spacing: AppSpacing.md) {
            Text(Copy.text("Choose your creative.", "اختر المادة الإبداعية.", language: language))
                .font(.system(size: 28, weight: .bold))
                .foregroundStyle(AppColor.foreground)
            Text(Copy.text(
                "Use your own photo or let us create the ad.",
                "استخدم صورتك أو دعنا ننشئ الإعلان.",
                language: language
            ))
            .font(AppFont.secondary)
            .foregroundStyle(AppColor.mutedForeground)
            choiceCard(
                selected: source == .photo,
                title: Copy.text("Use my photo", "استخدم صورتي", language: language),
                subtitle: Copy.text("Upload a photo from your device.", "ارفع صورة من جهازك.", language: language),
                systemImage: "photo"
            ) { source = .photo }
            if source == .photo {
                PhotosPicker(selection: $photoItem, matching: .images) {
                    Text(photoData == nil
                         ? Copy.text("Choose photo", "اختر صورة", language: language)
                         : Copy.text("Photo selected", "تم اختيار الصورة", language: language))
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(AppColor.primary)
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
            }
            choiceCard(
                selected: source == .generated,
                title: Copy.text("Create it for me", "أنشئه لي", language: language),
                subtitle: Copy.text("We’ll generate the creative for your ad.", "سنولّد المادة الإبداعية لإعلانك.", language: language),
                systemImage: "sparkles"
            ) { source = .generated }
            if source == .generated {
                HStack(spacing: 8) {
                    formatChip(.image, Copy.text("Image", "صورة", language: language))
                    formatChip(.video, Copy.text("Video", "فيديو", language: language))
                    formatChip(.both, Copy.text("Both", "كلاهما", language: language))
                }
            }
            PhotosPicker(selection: $logoItem, matching: .images) {
                Text(logoData == nil
                     ? Copy.text("Choose a brand logo (optional)", "اختر شعار العلامة (اختياري)", language: language)
                     : Copy.text("Brand logo selected", "تم اختيار الشعار", language: language))
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(AppColor.primary)
                    .frame(maxWidth: .infinity, minHeight: 44)
            }
            VStack(alignment: .leading, spacing: 6) {
                Text(Copy.text("Instagram insights", "رؤى إنستغرام", language: language))
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(AppColor.foreground)
                Text(Copy.text(
                    "If you’ve analyzed a profile, we can use those insights to tailor the content we create.",
                    "إذا حلّلت ملفاً، نستخدم تلك الملاحظات لتكييف المحتوى الذي ننشئه.",
                    language: language
                ))
                .font(AppFont.caption)
                .foregroundStyle(AppColor.mutedForeground)
                if let note = savedInsightLine {
                    Text(note)
                        .font(AppFont.caption)
                        .foregroundStyle(AppColor.foreground)
                }
            }
            .padding(AppSpacing.md)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(AppColor.card)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(AppColor.border, lineWidth: 1))
        }
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            Text(Copy.text("Tell us about your ad.", "أخبرنا عن إعلانك.", language: model.language))
                .font(.system(size: 28, weight: .bold))
                .foregroundStyle(AppColor.foreground)
            Text(formatLabel)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(AppColor.primary)
            labeledField(Copy.text("Ad title", "عنوان الإعلان", language: model.language), text: $title)
            labeledField(Copy.text("Ad brief", "ملخص الإعلان", language: model.language), text: $brief, axis: .vertical)
            labeledField(Copy.text("Text to display on the ad (optional)", "النص الظاهر في الإعلان (اختياري)", language: model.language), text: $overlayText)
            labeledField(Copy.text("Call to action (optional)", "دعوة لاتخاذ إجراء (اختياري)", language: model.language), text: $callToAction)
        }
    }

    private var review: some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            Text(Copy.text("Review your request.", "راجع طلبك.", language: model.language))
                .font(.system(size: 28, weight: .bold))
                .foregroundStyle(AppColor.foreground)
            reviewBlock(
                title: Copy.text("Ad details", "تفاصيل الإعلان", language: model.language),
                body: detailsSummary
            ) { step = 2 }
            reviewBlock(
                title: Copy.text("Format", "الصيغة", language: model.language),
                body: formatLabel
            ) { step = 1 }
            VStack(alignment: .leading, spacing: 6) {
                Text(Copy.text("What happens next?", "ماذا يحدث بعد ذلك؟", language: model.language))
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(AppColor.foreground)
                Text(Copy.text(
                    "Next, review the recommended ad and its price, then tap Generate ad. Your finished image or video will appear on that screen.",
                    "راجع الفكرة المقترحة وسعرها في الخطوة التالية، ثم اضغط إنشاء الإعلان. ستظهر الصورة أو الفيديو الجاهز في الشاشة نفسها.",
                    language: model.language
                ))
                .font(AppFont.caption)
                .foregroundStyle(AppColor.mutedForeground)
            }
            .padding(AppSpacing.md)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(AppColor.card)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(AppColor.border, lineWidth: 1))
            if showsPersonalWorkspaceNote {
                Text(personalWorkspaceNote)
                    .font(AppFont.caption)
                    .foregroundStyle(AppColor.mutedForeground)
                    .accessibilityLabel(personalWorkspaceNote)
            }
            if !reviewError.isEmpty {
                Text(reviewError)
                    .font(AppFont.caption)
                    .foregroundStyle(AppColor.destructive)
                    .accessibilityLabel(reviewError)
            }
        }
    }

    private var footer: some View {
        VStack(spacing: AppSpacing.sm) {
            if step == 1 {
                Text(Copy.text(
                    "You’ll review your details before submitting.",
                    "ستراجع تفاصيلك قبل الإرسال.",
                    language: model.language
                ))
                .font(AppFont.caption)
                .foregroundStyle(AppColor.mutedForeground)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            Button(sending ? Copy.text("Preparing your ad…", "جارٍ تجهيز إعلانك…", language: model.language) : footerTitle) { advance() }
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(AppColor.primaryForeground)
                .frame(maxWidth: .infinity, minHeight: 52)
                .background(Capsule().fill(AppColor.primary))
                .disabled(!canAdvance || sending)
        }
        .padding(AppSpacing.lg)
        .background(AppColor.background)
    }

    private var footerTitle: String {
        switch step {
        case 1: return Copy.text("Continue", "متابعة", language: model.language)
        case 2: return Copy.text("Review request", "راجع الطلب", language: model.language)
        default: return Copy.text("Continue to generation", "متابعة لإنشاء الإعلان", language: model.language)
        }
    }

    private var canAdvance: Bool {
        if step == 1 { return source == .generated || photoData != nil }
        if step == 2 { return !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && brief.trimmingCharacters(in: .whitespacesAndNewlines).count >= 3 }
        if model.customer?.usesPersonalWorkspace == true { return !sending }
        return model.activeBusiness != nil && !sending
    }

    private var personalWorkspaceNote: String {
        Copy.text(
            personalWorkspaceNoteEnglish,
            "يستخدم هذا الحساب مساحة عمله الشخصية",
            language: model.language
        )
    }

    private var showsPersonalWorkspaceNote: Bool {
        personalWorkspaceReady && !personalWorkspaceRejected
    }

    /// A valid personal workspace is a note. The same sentence stays red when the server rejects the workspace.
    private var reviewError: String {
        let message = localError.trimmingCharacters(in: .whitespacesAndNewlines)
        if showsPersonalWorkspaceNote && message == personalWorkspaceNoteEnglish { return "" }
        return message
    }

    private var personalWorkspaceNoteEnglish: String {
        "This account uses its personal workspace"
    }

    private var formatLabel: String {
        if source == .photo { return Copy.text("Your photo", "صورتك", language: model.language) }
        switch format {
        case .image: return Copy.text("Image", "صورة", language: model.language)
        case .video: return Copy.text("Video", "فيديو", language: model.language)
        case .both: return Copy.text("Image and video", "صورة وفيديو", language: model.language)
        }
    }

    private var detailsSummary: String {
        let cta = callToAction.trimmingCharacters(in: .whitespacesAndNewlines)
        let action = cta.isEmpty
            ? Copy.text("No call to action.", "لا توجد دعوة لاتخاذ إجراء.", language: model.language)
            : cta
        return "\(title)\n\(brief)\n\(action)"
    }

    private var savedInsightLine: String? {
        guard model.customerInstagram?.status == "connected", let inferred = model.customerAnalysis?.inferred else { return nil }
        let parts = [inferred.contentThemes, inferred.visualIdentity, inferred.productsServices]
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        guard !parts.isEmpty else { return nil }
        return parts.joined(separator: " · ")
    }

    private func advance() {
        if step < 3 {
            step += 1
            return
        }
        Task { await send() }
    }

    private func preparePersonalWorkspace() async {
        guard model.customer?.usesPersonalWorkspace == true else { return }
        if personalWorkspaceReady || personalWorkspaceRejected { return }
        do {
            let id = try await model.fetchPersonalWorkspace()
            if sending || personalWorkspaceRejected { return }
            personalWorkspaceID = id
            personalWorkspaceReady = true
            if localError.trimmingCharacters(in: .whitespacesAndNewlines) == personalWorkspaceNoteEnglish {
                localError = ""
            }
        } catch {
            if sending || personalWorkspaceReady || personalWorkspaceRejected { return }
            localError = error.localizedDescription
        }
    }

    private func send() async {
        guard !sending else { return }
        sending = true
        localError = ""
        defer { sending = false }
        let businessId: String
        if model.customer?.usesPersonalWorkspace == true {
            // Listed businesses are hidden from this account. Ads belong to its personal workspace.
            do {
                let existingID = personalWorkspaceID
                if let existingID {
                    businessId = existingID
                } else {
                    businessId = try await model.ensurePersonalWorkspace()
                    personalWorkspaceID = businessId
                }
                personalWorkspaceReady = true
                personalWorkspaceRejected = false
            } catch {
                localError = error.localizedDescription
                personalWorkspaceReady = false
                return
            }
        } else if let id = model.activeBusiness?.id {
            businessId = id
        } else {
            return
        }
        if let logoData {
            do { try await model.uploadLogo(businessId: businessId, data: logoData) }
            catch { localError = error.localizedDescription; return }
        }
        if source == .photo, let photoData, photoAssetID == nil {
            do {
                photoAssetID = try await model.uploadProductPhoto(businessId: businessId, data: photoData, filename: photoName)
            } catch {
                localError = error.localizedDescription
                return
            }
        }
        let prompt = requestPrompt
        if await model.startCampaign(prompt: prompt, businessId: businessId, productPhotoAssetId: source == .photo ? photoAssetID : nil) {
            // Keep the next action inside this cover. Dismissing here and trying
            // to present a sheet on the parent can leave only a saved draft.
            showingCampaign = true
        } else {
            let message = (model.errorMessage ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            localError = message
            if message == personalWorkspaceNoteEnglish {
                personalWorkspaceReady = false
                personalWorkspaceRejected = true
                personalWorkspaceID = nil
            }
        }
    }

    private var requestPrompt: String {
        let cta = callToAction.trimmingCharacters(in: .whitespacesAndNewlines)
        let creative: String
        if source == .photo {
            creative = "Creative: use the customer's uploaded product photo. Do not buy a replacement image or video unless they later confirm a price."
        } else {
            let formatName: String
            switch format {
            case .image: formatName = "image"
            case .video: formatName = "video"
            case .both: formatName = "image and video"
            }
            creative = "Creative: create a \(formatName) for this ad. Do not start a paid generation until the customer confirms a price."
        }
        let insight: String
        if let savedInsightLine {
            insight = "Saved Instagram notes to follow, without invented metrics: \(savedInsightLine)."
        } else {
            insight = "No analyzed Instagram profile is on file. Do not invent Instagram metrics."
        }
        return [
            "Ad title: \(title.trimmingCharacters(in: .whitespacesAndNewlines))",
            "Ad brief: \(brief.trimmingCharacters(in: .whitespacesAndNewlines))",
            "Requested format: \(source == .photo ? "image" : format.rawValue)",
            overlayText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "" : "Text to display: \(overlayText.trimmingCharacters(in: .whitespacesAndNewlines))",
            cta.isEmpty ? "" : "Call to action: \(cta)",
            creative,
            insight,
            "This is a new ad request. Do not copy a product from an older campaign. Do not publish to Instagram.",
        ].filter { !$0.isEmpty }.joined(separator: "\n")
    }

    private func choiceCard(selected: Bool, title: String, subtitle: String, systemImage: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(alignment: .top, spacing: AppSpacing.sm) {
                Image(systemName: systemImage)
                    .foregroundStyle(selected ? AppColor.primary : AppColor.mutedForeground)
                    .frame(width: 28)
                VStack(alignment: .leading, spacing: 4) {
                    Text(title)
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(AppColor.foreground)
                    Text(subtitle)
                        .font(AppFont.caption)
                        .foregroundStyle(AppColor.mutedForeground)
                        .multilineTextAlignment(.leading)
                }
                Spacer(minLength: 0)
            }
            .padding(AppSpacing.md)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(AppColor.card)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .stroke(selected ? AppColor.primary : AppColor.border, lineWidth: selected ? 2 : 1)
            )
        }
        .buttonStyle(.plain)
    }

    private func formatChip(_ value: NewAdFormat, _ title: String) -> some View {
        Button { format = value } label: {
            Text(title)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(format == value ? AppColor.primaryForeground : AppColor.foreground)
                .padding(.horizontal, 14)
                .frame(minHeight: 36)
                .background(Capsule().fill(format == value ? AppColor.primary : AppColor.card))
                .overlay(Capsule().stroke(format == value ? Color.clear : AppColor.border, lineWidth: 1))
        }
        .buttonStyle(.plain)
    }

    private func labeledField(_ label: String, text: Binding<String>, axis: Axis = .horizontal) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(AppColor.foreground)
            TextField("", text: text, axis: axis)
                .foregroundStyle(AppColor.foreground)
                .lineLimit(axis == .vertical ? 3...6 : 1...1)
                .padding(AppSpacing.md)
                .background(AppColor.input)
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(AppColor.border, lineWidth: 1))
        }
    }

    private func reviewBlock(title: String, body: String, edit: @escaping () -> Void) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(title)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(AppColor.foreground)
                Spacer()
                Button(Copy.text("Edit", "تعديل", language: model.language), action: edit)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(AppColor.primary)
            }
            Text(body)
                .font(AppFont.secondary)
                .foregroundStyle(AppColor.mutedForeground)
        }
        .padding(AppSpacing.md)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(AppColor.card)
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(AppColor.border, lineWidth: 1))
    }
}

struct AccountView: View {
    @EnvironmentObject private var model: AppModel
    @State private var editing = false
    @State private var profiles: [ProfileInstagram] = []
    @State private var name = ""
    @State private var loadedName = ""
    @State private var savingName = false
    @State private var nameError = ""
    @AppStorage(AppearanceChoice.storageKey) private var appearanceRaw = AppearanceChoice.system.rawValue

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: AppSpacing.lg) {
                    Text(Copy.text("Settings", "الإعدادات", language: model.language))
                        .font(.system(size: 34, weight: .bold))
                        .foregroundStyle(AppColor.foreground)
                    personCard
                    appearanceCard
                    VStack(alignment: .leading, spacing: AppSpacing.sm) {
                        Text(Copy.text("Instagram profiles", "ملفات إنستغرام", language: model.language))
                            .font(.system(size: 22, weight: .bold))
                            .foregroundStyle(AppColor.foreground)
                        Text(Copy.text(
                            "We analyze your posts to help tailor your ads.",
                            "نحلّل منشوراتك لنكيّف إعلاناتك.",
                            language: model.language
                        ))
                        .font(AppFont.caption)
                        .foregroundStyle(AppColor.mutedForeground)
                        Button {
                            guard let id = model.activeBusiness?.id ?? model.businesses.first?.id else {
                                model.tab = 3
                                return
                            }
                            Task { await model.connectCustomerInstagram(id) }
                        } label: {
                            Text(Copy.text("+ Add Instagram profile", "+ أضف ملف إنستغرام", language: model.language))
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(.white)
                                .padding(.horizontal, 16)
                                .frame(minHeight: 40)
                                .background(Capsule().fill(AppColor.primary))
                        }
                        if profiles.isEmpty {
                            Text(Copy.text(
                                "No connected Instagram profile yet.",
                                "لا يوجد ملف إنستغرام متصل بعد.",
                                language: model.language
                            ))
                            .font(AppFont.caption)
                            .foregroundStyle(AppColor.mutedForeground)
                        } else {
                            ForEach(profiles) { profile in
                                VStack(alignment: .leading, spacing: 8) {
                                    Text(profile.handle)
                                        .font(.system(size: 16, weight: .semibold))
                                        .foregroundStyle(AppColor.foreground)
                                    Text(profile.businessName)
                                        .font(AppFont.caption)
                                        .foregroundStyle(AppColor.mutedForeground)
                                    Button(Copy.text("Analyze profile", "حلّل الملف", language: model.language)) {
                                        Task {
                                            await model.analyzeCustomerInstagram(profile.businessId)
                                            await reloadProfiles()
                                        }
                                    }
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundStyle(AppColor.primary)
                                }
                                .padding(AppSpacing.md)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(AppColor.card)
                                .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                                .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(AppColor.border, lineWidth: 1))
                            }
                        }
                    }
                    VStack(alignment: .leading, spacing: 6) {
                        Text(Copy.text("What we look at", "ما ننظر إليه", language: model.language))
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(AppColor.foreground)
                        Text(Copy.text(
                            "We look at your post topics and visual style to guide the ads we create for you.",
                            "ننظر إلى مواضيع منشوراتك وأسلوبها البصري لنوجّه الإعلانات التي ننشئها لك.",
                            language: model.language
                        ))
                        .font(AppFont.caption)
                        .foregroundStyle(AppColor.mutedForeground)
                    }
                    .padding(AppSpacing.md)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(AppColor.card)
                    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(AppColor.border, lineWidth: 1))
                    Button { editing = true } label: {
                        profileRow(
                            title: Copy.text("Your account", "حسابك", language: model.language),
                            subtitle: Copy.text("Edit your account details.", "عدّل تفاصيل حسابك.", language: model.language)
                        )
                    }
                    .buttonStyle(.plain)
                }
                .padding(AppSpacing.lg)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(AppColor.background.ignoresSafeArea())
            .toolbar(.hidden, for: .navigationBar)
            .sheet(isPresented: $editing) { AccountEditor() }
            .onAppear { adoptSavedName() }
            .onChange(of: model.customer?.name) { _, _ in
                if name == loadedName { adoptSavedName() }
            }
            .task { await reloadProfiles() }
            .onChange(of: model.customerInstagram?.status) { _, _ in
                Task { await reloadProfiles() }
            }
        }
    }

    private var savedName: String {
        (model.customer?.name ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var trimmedName: String {
        name.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var nameCanSave: Bool {
        let next = trimmedName
        return !savingName && next.count >= 2 && next.count <= 80 && next != savedName
    }

    private var personCard: some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            HStack(spacing: AppSpacing.md) {
                personMark
                if !savedName.isEmpty {
                    Text(savedName)
                        .font(.system(size: 22, weight: .bold))
                        .foregroundStyle(AppColor.foreground)
                        .lineLimit(2)
                }
            }
            .accessibilityElement(children: .combine)
            AppTextField(
                label: Copy.text("Your name", "اسمك", language: model.language),
                text: $name,
                error: nameError.isEmpty ? nil : nameError
            )
            VStack(alignment: .leading, spacing: 4) {
                Text(Copy.text("Email", "البريد", language: model.language))
                    .font(AppFont.fieldLabel)
                    .foregroundStyle(AppColor.foreground)
                Text(accountEmail)
                    .font(AppFont.body)
                    .foregroundStyle(AppColor.foreground)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .textSelection(.enabled)
            }
            .accessibilityElement(children: .combine)
            .accessibilityLabel(Copy.text("Email", "البريد", language: model.language))
            .accessibilityValue(accountEmail)
            AppButton(
                Copy.text("Save name", "احفظ الاسم", language: model.language),
                isLoading: savingName,
                isEnabled: nameCanSave
            ) {
                Keyboard.dismiss()
                Task { await saveName() }
            }
        }
        .padding(AppSpacing.md)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(AppColor.card)
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(AppColor.border, lineWidth: 1))
    }

    private var accountEmail: String {
        (model.customer?.email ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var personMark: some View {
        let initial = savedName.first.map { String($0).uppercased() } ?? ""
        return ZStack {
            Circle().fill(AppColor.primary)
            if initial.isEmpty {
                Image(systemName: "person.fill")
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(AppColor.primaryForeground)
            } else {
                Text(initial)
                    .font(.system(size: 20, weight: .bold))
                    .foregroundStyle(AppColor.primaryForeground)
            }
        }
        .frame(width: 52, height: 52)
        .accessibilityHidden(true)
    }

    private func adoptSavedName() {
        let incoming = model.customer?.name ?? ""
        loadedName = incoming
        name = incoming
    }

    private func saveName() async {
        let next = trimmedName
        guard next.count >= 2, next.count <= 80, next != savedName else { return }
        savingName = true
        nameError = ""
        model.errorMessage = nil
        await model.saveProfile(name: next)
        savingName = false
        if let error = model.errorMessage, !error.isEmpty {
            nameError = error
            model.errorMessage = nil
            AppHaptic.notify(success: false)
        } else {
            adoptSavedName()
            AppHaptic.notify(success: true)
        }
    }

    private var appearanceSelection: Binding<AppearanceChoice> {
        Binding(
            get: { AppearanceChoice.stored(appearanceRaw) },
            set: { appearanceRaw = $0.rawValue }
        )
    }

    private var appearanceCard: some View {
        VStack(alignment: .leading, spacing: AppSpacing.sm) {
            Text(Copy.text("Appearance", "المظهر", language: model.language))
                .font(.system(size: 22, weight: .bold))
                .foregroundStyle(AppColor.foreground)
            Text(Copy.text(
                "System follows your iPhone setting.",
                "النظام يتبع إعداد الآيفون.",
                language: model.language
            ))
            .font(AppFont.caption)
            .foregroundStyle(AppColor.mutedForeground)
            Picker(Copy.text("Appearance", "المظهر", language: model.language), selection: appearanceSelection) {
                Text(Copy.text("Light", "فاتح", language: model.language)).tag(AppearanceChoice.light)
                Text(Copy.text("Dark", "داكن", language: model.language)).tag(AppearanceChoice.dark)
                Text(Copy.text("System", "النظام", language: model.language)).tag(AppearanceChoice.system)
            }
            .pickerStyle(.segmented)
        }
        .padding(AppSpacing.md)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(AppColor.card)
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(AppColor.border, lineWidth: 1))
    }

    private func profileRow(title: String, subtitle: String) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 4) {
                Text(title)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(AppColor.foreground)
                Text(subtitle)
                    .font(AppFont.caption)
                    .foregroundStyle(AppColor.mutedForeground)
            }
            Spacer()
            Image(systemName: "chevron.right")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(AppColor.mutedForeground)
        }
        .padding(AppSpacing.md)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(AppColor.card)
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(AppColor.border, lineWidth: 1))
    }

    private func reloadProfiles() async {
        var rows: [ProfileInstagram] = []
        for business in model.businesses {
            guard let payload = await model.customerInstagramProfile(business.id),
                  payload.instagram.status == "connected" else { continue }
            let raw = (payload.instagram.username ?? payload.instagram.name ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !raw.isEmpty else { continue }
            let handle = raw.hasPrefix("@") ? raw : "@\(raw)"
            let businessName = business.name.isEmpty
                ? Copy.text("Business", "العمل", language: model.language)
                : business.name
            rows.append(ProfileInstagram(businessId: business.id, businessName: businessName, handle: handle))
        }
        profiles = rows
    }
}

private struct ProfileInstagram: Identifiable {
    var businessId: String
    var businessName: String
    var handle: String
    var id: String { businessId }
}

private struct AccountEditor: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var currentPassword = ""
    @State private var newPassword = ""

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: AppSpacing.md) {
                    Text(model.customer?.email ?? "")
                        .font(AppFont.secondary)
                        .foregroundStyle(AppColor.mutedForeground)
                    AppTextField(label: Copy.text("Your name", "اسمك", language: model.language), text: $name)
                    AppButton(Copy.text("Save name", "احفظ الاسم", language: model.language)) {
                        Task {
                            model.errorMessage = nil
                            await model.saveProfile(name: name)
                            AppHaptic.notify(success: model.errorMessage == nil)
                        }
                    }
                    Picker(Copy.text("Language", "اللغة", language: model.language), selection: language) {
                        Text("English").tag("en")
                        Text("العربية").tag("ar")
                    }
                    AppTextField(label: Copy.text("Current password", "كلمة المرور الحالية", language: model.language), text: $currentPassword, isSecure: true)
                    AppTextField(label: Copy.text("New password", "كلمة المرور الجديدة", language: model.language), text: $newPassword, isSecure: true)
                    AppButton(Copy.text("Change password", "غيّر كلمة المرور", language: model.language), isEnabled: newPassword.count >= 8) {
                        Task {
                            model.errorMessage = nil
                            await model.changePassword(current: currentPassword, new: newPassword)
                            if model.errorMessage == nil {
                                currentPassword = ""
                                newPassword = ""
                                AppHaptic.notify(success: true)
                            } else {
                                AppHaptic.notify(success: false)
                            }
                        }
                    }
                    AppButton(Copy.text("Sign out", "تسجيل الخروج", language: model.language), role: .ghost) {
                        Task { await model.logout() }
                    }
                    if model.customer?.isAdmin == true {
                        AppButton(Copy.text("Open agency queue", "افتح قائمة الوكالة", language: model.language), role: .ghost) {
                            dismiss()
                            model.tab = 5
                        }
                    }
                }
                .padding(AppSpacing.lg)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(AppColor.background)
            .navigationTitle(Copy.text("Your account", "حسابك", language: model.language))
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(AppColor.background, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            .onAppear { name = model.customer?.name ?? "" }
        }
        .presentationBackground(AppColor.background)
    }

    private var language: Binding<String> {
        Binding(
            get: { model.language },
            set: { value in
                Task {
                    model.errorMessage = nil
                    await model.saveLanguage(value)
                    AppHaptic.notify(success: model.errorMessage == nil)
                }
            }
        )
    }
}

struct AgencyQueueView: View {
    @EnvironmentObject private var model: AppModel

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: AppSpacing.lg) {
                    connectionCard
                    linkingButtons
                    if model.queue.isEmpty {
                        AppEmptyState(
                            systemImage: "tray",
                            message: Copy.text(
                                "No advertisements waiting. Create a still in this app, then Approve. Publish stays off until you confirm.",
                                "لا إعلانات في الانتظار. أنشئ صورة ثابتة في هذا التطبيق ثم وافق. النشر يبقى متوقفاً حتى تؤكد.",
                                language: model.language
                            )
                        )
                    } else {
                        ForEach(model.queue) { item in
                            queueCard(item)
                        }
                    }
                }
                .padding(AppSpacing.lg)
            }
            .background(AppColor.background)
            .navigationTitle(Copy.text("Agency Instagram", "إنستغرام الوكالة", language: model.language))
            .toolbarBackground(AppColor.background, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            .task { await model.loadAgencyQueue() }
            .refreshable { await model.loadAgencyQueue() }
        }
    }

    private var destinationHandle: String {
        if let name = model.queueDestination?.username, !name.isEmpty {
            return name.hasPrefix("@") ? name : "@\(name)"
        }
        return model.agencyInstagram?.handle ?? "@adpilot.ae"
    }

    private var connectionCard: some View {
        let ig = model.agencyInstagram
        let connected = ig?.status == "connected"
        let exact = (ig?.username ?? "").replacingOccurrences(of: "@", with: "").lowercased() == "adpilot.ae"
        let canPublish = ig?.canPublish == true
        return VStack(alignment: .leading, spacing: AppSpacing.sm) {
            Text(Copy.text("Instagram destination", "وجهة إنستغرام", language: model.language))
                .font(AppFont.caption)
                .foregroundStyle(AppColor.mutedForeground)
            Text(destinationHandle)
                .font(AppFont.screenTitle)
                .foregroundStyle(AppColor.foreground)
            Text(
                connected && exact
                    ? Copy.text("Connected to @adpilot.ae", "متصل بـ @adpilot.ae", language: model.language)
                    : Copy.text("Not connected to @adpilot.ae", "غير متصل بـ @adpilot.ae", language: model.language)
            )
            .font(AppFont.secondary)
            .foregroundStyle(connected && exact ? AppColor.primary : AppColor.destructive)
            Text(Copy.text(
                "Only an administrator connects the publishing account @adpilot.ae here, with Facebook Login for Business. Customers connect their own Instagram for analysis and cannot publish through this account.",
                "المسؤول وحده يربط حساب النشر @adpilot.ae من هنا عبر Facebook Login for Business. يربط العميل إنستغرام الخاص به للتحليل ولا يستطيع النشر عبر هذا الحساب.",
                language: model.language
            ))
            .font(AppFont.caption)
            .foregroundStyle(AppColor.mutedForeground)
            Text(
                canPublish
                    ? Copy.text(
                        "Content publishing permission is granted. Approve and publish ads from this screen.",
                        "صلاحية نشر المحتوى ممنوحة. وافق على الإعلانات وانشرها من هذه الشاشة.",
                        language: model.language
                    )
                    : Copy.text(
                        "Content publishing permission is missing. Connect the publishing account @adpilot.ae on this Queue screen.",
                        "صلاحية نشر المحتوى غير موجودة. اربط حساب النشر @adpilot.ae من شاشة القائمة هذه.",
                        language: model.language
                    )
            )
            .font(AppFont.caption)
            .foregroundStyle(AppColor.mutedForeground)
            if let id = ig?.igUserId, !id.isEmpty {
                Text(Copy.text("Account id", "معرّف الحساب", language: model.language) + " · " + id)
                    .font(AppFont.caption)
                    .foregroundStyle(AppColor.mutedForeground)
            }
            if let error = ig?.lastError, !error.isEmpty {
                Text(error)
                    .font(AppFont.caption)
                    .foregroundStyle(AppColor.destructive)
            }
        }
        .padding(AppSpacing.md)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(AppColor.card)
        .clipShape(RoundedRectangle(cornerRadius: AppRadius.card, style: .continuous))
    }

    private var linkingButtons: some View {
        VStack(spacing: AppSpacing.sm) {
            AppButton(
                Copy.text("Connect publishing account", "ربط حساب النشر", language: model.language),
                isEnabled: !model.busy
            ) {
                Task {
                    await model.connectInstagram()
                    AppHaptic.notify(success: model.errorMessage == nil)
                }
            }
            AppButton(
                Copy.text("Refresh account", "تحديث الحساب", language: model.language),
                role: .outline,
                isEnabled: !model.busy
            ) {
                Task { await model.refreshInstagram() }
            }
            AppButton(
                Copy.text("Disconnect Instagram", "فصل إنستغرام", language: model.language),
                role: .destructive,
                isEnabled: !model.busy && model.agencyInstagram?.status == "connected"
            ) {
                Task { await model.disconnectInstagram() }
            }
        }
    }

    private func queueCard(_ item: QueueItem) -> some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            HStack {
                Text(item.productName?.isEmpty == false ? item.productName! : item.businessName)
                    .font(AppFont.section)
                    .foregroundStyle(AppColor.foreground)
                Spacer()
                AppBadge(title: queueStatus(item.status), tone: item.adminAuthorized ? .accent : .neutral)
            }
            Text("\(item.businessName) · \(item.customerName)")
                .font(AppFont.caption)
                .foregroundStyle(AppColor.mutedForeground)
            Text(Copy.text("Instagram destination", "وجهة إنستغرام", language: model.language) + " · " + destinationHandle)
                .font(AppFont.caption)
                .foregroundStyle(AppColor.mutedForeground)
            if item.kind == "image" {
                CreativeImage(
                    id: item.creativeId,
                    name: item.productName?.isEmpty == false ? (item.productName ?? item.businessName) : item.businessName
                )
            }
            Text(Copy.text("Caption", "التعليق", language: model.language))
                .font(AppFont.caption)
                .foregroundStyle(AppColor.mutedForeground)
            Text(item.caption.isEmpty ? "—" : item.caption)
                .font(AppFont.secondary)
                .foregroundStyle(AppColor.foreground)
            HStack {
                Text(
                    Copy.text("Customer approval", "موافقة العميل", language: model.language)
                        + ": "
                        + (item.customerApprovedAt == nil
                            ? Copy.text("No", "لا", language: model.language)
                            : Copy.text("Yes", "نعم", language: model.language))
                )
                Spacer()
                Text(
                    Copy.text("Agency authorization", "تفويض الوكالة", language: model.language)
                        + ": "
                        + (item.adminAuthorized
                            ? Copy.text("Yes", "نعم", language: model.language)
                            : Copy.text("No", "لا", language: model.language))
                )
            }
            .font(AppFont.caption)
            .foregroundStyle(AppColor.mutedForeground)
            if !item.lastError.isEmpty {
                Text(item.lastError)
                    .font(AppFont.caption)
                    .foregroundStyle(AppColor.destructive)
            }
            if item.customerApprovedAt != nil, ["pending_admin", "authorized", "failed", "declined"].contains(item.status) {
                AppButton(
                    Copy.text("Approve and publish", "الموافقة والنشر", language: model.language),
                    isEnabled: !model.busy && model.agencyInstagram?.canPublish == true
                ) {
                    Task {
                        await model.authorizeQueueItem(item.id, caption: item.caption)
                        AppHaptic.notify(success: model.errorMessage == nil)
                    }
                }
            }
            Text(Copy.text(
                "Approve and publish sends this ad to the agency Instagram account.",
                "الموافقة والنشر يرسل هذا الإعلان إلى حساب إنستغرام الخاص بالوكالة.",
                language: model.language
            ))
            .font(AppFont.caption)
            .foregroundStyle(AppColor.mutedForeground)
        }
        .padding(AppSpacing.md)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(AppColor.card)
        .clipShape(RoundedRectangle(cornerRadius: AppRadius.card, style: .continuous))
    }

    private func queueStatus(_ status: String) -> String {
        switch status {
        case "pending_admin": return Copy.text("In queue", "في القائمة", language: model.language)
        case "authorized": return Copy.text("Authorized", "مفوّض", language: model.language)
        case "publishing": return Copy.text("Publishing or awaiting confirmation", "جارٍ النشر أو انتظار التأكيد", language: model.language)
        case "failed": return Copy.text("Publishing failed", "فشل النشر", language: model.language)
        case "published": return Copy.text("Published", "منشور", language: model.language)
        default: return status
        }
    }
}
