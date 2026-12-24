import AVKit
import PhotosUI
import SwiftUI
import UIKit
import UniformTypeIdentifiers

struct AuthView: View {
    @EnvironmentObject private var model: AppModel
    @State private var registering = false
    @State private var name = ""
    @State private var email = ""
    @State private var password = ""
    @State private var language = Copy.deviceLanguage
    @State private var accountType = ""
    @State private var phone = ""
    @State private var licenseNumber = ""
    @State private var license: Data?
    @State private var importing = false
    @State private var photo: PhotosPickerItem?
    @State private var loadingPhoto = false
    @State private var fileError = false
    private let maxBytes = 5 * 1024 * 1024
    private var company: Bool { accountType == "company" }
    private var fileHint: String {
        copy("Choose a PDF, JPG or PNG up to 5 MB", "اختر ملف PDF أو JPG أو PNG حتى ٥ ميغابايت")
    }

    private func clearCompany() {
        phone = ""
        licenseNumber = ""
        license = nil
        photo = nil
        fileError = false
        model.errorMessage = nil
    }

    private var companyFields: some View {
        VStack(alignment: .leading, spacing: AppSpacing.sm) {
            AppTextField(label: copy("Phone number", "رقم الهاتف"), text: $phone,
                         contentType: .telephoneNumber, keyboardType: .phonePad)
            AppTextField(label: copy("License number", "رقم الرخصة"), text: $licenseNumber,
                         textInputAutocapitalization: .never)
            Text(copy("Upload license", "رفع الرخصة")).appFont(.fieldLabel)
            Text(fileHint).appFont(.caption).foregroundStyle(fileError ? AppColor.destructive : AppColor.mutedForeground)
            HStack {
                Button { importing = true } label: {
                    Label(copy("Files", "الملفات"), systemImage: "doc")
                }
                Spacer()
                PhotosPicker(selection: $photo, matching: .images) {
                    Label(copy("Photos", "الصور"), systemImage: "photo")
                }
            }
            .appFont(.fieldLabel).tint(AppColor.primary).frame(minHeight: 44)
            .disabled(loadingPhoto)
            if loadingPhoto { ProgressView() }
            if license != nil {
                Button { license = nil; photo = nil } label: {
                    Label(copy("License attached · Remove", "تم إرفاق الرخصة · إزالة"), systemImage: "checkmark.circle")
                }.frame(minHeight: 44)
            }
            Text(copy("Your license is encrypted and kept separate from ad materials.",
                      "نحفظ الرخصة مشفّرة ومنفصلة عن مواد الإعلانات.")).appFont(.caption).foregroundStyle(AppColor.mutedForeground)
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.pdf, .png, .jpeg]) { result in
            guard case .success(let url) = result else { return }
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            license = nil
            if let handle = try? FileHandle(forReadingFrom: url) {
                defer { try? handle.close() }
                if let data = try? handle.read(upToCount: maxBytes + 1), !data.isEmpty, data.count <= maxBytes {
                    license = data
                }
            }
            fileError = license == nil
        }
        .task(id: photo) {
            guard let item = photo else { return }
            loadingPhoto = true
            defer { loadingPhoto = false }
            let data = try? await item.loadTransferable(type: Data.self)
            guard !Task.isCancelled, item == photo else { return }
            license = nil
            if let data, data.count <= maxBytes {
                if data.starts(with: [0xff, 0xd8]) || data.starts(with: [0x89, 0x50, 0x4e, 0x47]) {
                    license = data
                } else if let jpg = UIImage(data: data)?.jpegData(compressionQuality: 0.9), jpg.count <= maxBytes {
                    license = jpg
                }
            }
            fileError = license == nil
            photo = nil
        }
    }

    private func copy(_ en: String, _ ar: String) -> String { Copy.text(en, ar, language: language) }

    var body: some View {
        let cleanName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanEmail = email.trimmingCharacters(in: .whitespacesAndNewlines)
        let canSubmit = !model.busy && model.backendError == nil && cleanEmail.contains("@") && !password.isEmpty
            && (!registering || (!accountType.isEmpty && password.count >= 8 && cleanName.count >= 2
                && (!company || (license != nil && !loadingPhoto && !licenseNumber.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                    && (7...15).contains(phone.filter(\.isNumber).count)))))
        ScrollView {
            VStack(alignment: .leading, spacing: AppSpacing.xl) {
                HStack(alignment: .top) {
                    BrandLockup(language: language)
                    Spacer(minLength: AppSpacing.sm)
                    Menu {
                        ForEach(Copy.languages, id: \.self) { code in
                            Button(Copy.names[code] ?? code) { language = code }
                        }
                    } label: {
                        Image(systemName: "globe")
                            .font(.body.weight(.medium))
                            .foregroundStyle(AppColor.foreground)
                            .frame(width: 44, height: 44)
                    }
                    .accessibilityLabel(copy("Language", "اللغة"))
                }
                StudioRule()
                VStack(alignment: .leading, spacing: AppSpacing.xs) {
                    Text(registering ? copy("Create an account", "أنشئ حسابك") : copy("Sign in", "تسجيل الدخول"))
                        .appFont(.largeTitle).accessibilityAddTraits(.isHeader)
                    Text(registering ? copy("Set up your advertising workspace.", "جهّز مساحة عملك الإعلانية.")
                         : copy("Your campaigns and creative work, in one place.", "حملاتك وأعمالك الإبداعية في مكان واحد."))
                        .appFont(.secondary).foregroundStyle(AppColor.mutedForeground)
                }
                VStack(alignment: .leading, spacing: AppSpacing.md) {
                    if registering {
                        Text(copy("Account type", "نوع الحساب")).appFont(.fieldLabel)
                        ForEach(["individual", "company"], id: \.self) { type in
                            Button {
                                if accountType != type {
                                    accountType = type
                                    name = ""
                                    clearCompany()
                                }
                            } label: {
                                HStack {
                                    Image(systemName: type == "company" ? "building.2" : "person")
                                    Text(type == "company" ? copy("Company or organization", "شركة أو مؤسسة") : copy("Individual", "فرد"))
                                        .appFont(.fieldLabel)
                                    Spacer()
                                    Image(systemName: type == accountType ? "checkmark.circle.fill" : "circle").foregroundStyle(AppColor.primary)
                                }
                                .padding(AppSpacing.md)
                                .background(AppColor.card, in: RoundedRectangle(cornerRadius: AppRadius.card))
                                .overlay(RoundedRectangle(cornerRadius: AppRadius.card).stroke(type == accountType ? AppColor.primary : AppColor.border))
                            }
                            .buttonStyle(.plain).accessibilityAddTraits(type == accountType ? .isSelected : [])
                        }
                    }
                    if !registering || !accountType.isEmpty {
                    if registering {
                        AppTextField(label: company ? copy("Company name", "اسم الشركة أو المؤسسة") : copy("Your name", "اسمك"),
                                     text: $name, contentType: company ? .organizationName : .name)
                    }
                    AppTextField(label: copy("Email", "البريد الإلكتروني"), text: $email,
                                 contentType: .emailAddress, keyboardType: .emailAddress, textInputAutocapitalization: .never)
                    if registering && company { companyFields }
                    AppTextField(label: copy("Password", "كلمة المرور"), text: $password, isSecure: true,
                                 hint: registering ? copy("At least 8 characters", "ثمانية أحرف على الأقل") : nil,
                                 contentType: registering ? .newPassword : .password)
                    if let error = model.errorMessage, !error.isEmpty {
                        Text(Copy.error(error, language: language)).appFont(.caption).foregroundStyle(AppColor.destructive)
                    }
                    AppButton(registering ? copy("Create account", "إنشاء الحساب") : copy("Sign in", "تسجيل الدخول"),
                              isLoading: model.busy, isEnabled: canSubmit, systemImage: "arrow.forward", imageEdge: .trailing) {
                        Keyboard.dismiss()
                        model.errorMessage = nil
                        Task {
                            if registering { await model.register(name: cleanName, email: cleanEmail, password: password, language: language, accountType: accountType, phone: phone, licenseNumber: licenseNumber, license: license) }
                            else { await model.login(email: cleanEmail, password: password) }
                        }
                    }
                    }
                }.disabled(model.busy)
                Button(registering ? copy("Already have an account? Sign in", "لديك حساب؟ سجّل الدخول")
                       : copy("New to AD Pilot? Create an account", "جديد في أدبايلوت؟ أنشئ حساباً")) {
                    Keyboard.dismiss()
                    model.errorMessage = nil
                    password = ""
                    accountType = ""
                    clearCompany()
                    registering.toggle()
                }
                .appFont(.fieldLabel)
                .disabled(model.busy)
                .frame(minHeight: 44, alignment: .leading)
                Text(copy("When you use the Assistant, AdPilot may send your brief text to OpenAI to prepare campaign recommendations.",
                          "عند استخدام المساعد، قد يرسل أدبايلوت نص الموجز إلى OpenAI لإعداد توصيات الحملة."))
                    .appFont(.caption).foregroundStyle(AppColor.mutedForeground)
                if let error = model.backendError {
                    VStack(alignment: .leading, spacing: AppSpacing.xs) {
                        Text(error).appFont(.secondary).foregroundStyle(AppColor.mutedForeground)
                        Button(copy("Retry connection", "أعد الاتصال")) { Task { await model.restore() } }
                            .appFont(.fieldLabel).frame(minHeight: 44, alignment: .leading)
                    }
                } else if let label = model.localTestLabel {
                    StudioStatus(title: label)
                }
            }
            .padding(AppSpacing.xl)
            .padding(.top, AppSpacing.lg)
            .frame(maxWidth: 540)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .foregroundStyle(AppColor.foreground)
        .background(AppColor.background)
        .environment(\.locale, Locale(identifier: language))
        .environment(\.layoutDirection, Copy.rtl(language) ? .rightToLeft : .leftToRight)
    }
}

struct HomeView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var showManualBrief = false

    private var ads: [Campaign] { Array(model.campaigns.filter { !$0.creatives.isEmpty && $0.generationStatus != "generating" }.prefix(5)) }
    private var active: [Campaign] {
        Array(model.campaigns.filter { $0.isStudioDraft || $0.generationStatus == "generating" }.prefix(4))
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: AppSpacing.xl) {
                    greeting
                    quickActions
                    NavigationLink {
                        MonthlyPlanView()
                    } label: {
                        Label(copy("Monthly plan", "خطة الشهر"), systemImage: "calendar.badge.clock")
                            .font(.headline)
                            .frame(maxWidth: .infinity, minHeight: 48)
                            .background(AppColor.card, in: RoundedRectangle(cornerRadius: AppRadius.card))
                    }
                    .tint(AppColor.primary)
                    if !active.isEmpty { activeCampaigns }
                    if !ads.isEmpty { recentWork }
                }
                .padding(.horizontal, AppSpacing.xl)
                .padding(.vertical, AppSpacing.lg)
                .frame(maxWidth: 760)
                .frame(maxWidth: .infinity)
            }
            .background(AppColor.background)
            .foregroundStyle(AppColor.foreground)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if model.customer?.isAdmin == true {
                    ToolbarItem(placement: .topBarLeading) {
                        Button { model.showAdmin = true } label: { Image(systemName: "checkmark.shield") }
                            .accessibilityLabel(copy("Admin dashboard", "لوحة الإدارة"))
                    }
                }
                ToolbarItem(placement: .principal) {
                    Text("AD Pilot").font(AppFont.section.font(arabic: false))
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Button(copy("Open Assistant", "فتح المساعد"), systemImage: "bubble.left") { model.tab = 3 }
                        Button(copy("Manage workspace", "إدارة مساحة العمل"), systemImage: "person.crop.circle") { model.tab = 4 }
                        Button(copy("Open manual brief", "فتح الموجز اليدوي"), systemImage: "doc.text") { showManualBrief = true }
                    } label: { Image(systemName: "ellipsis.circle") }
                    .accessibilityLabel(copy("Ad creation options", "خيارات إنشاء الإعلان"))
                }
            }
            .fullScreenCover(isPresented: $showManualBrief) { NewAdFlow() }
            .refreshable { await model.refreshLists() }
            .task(id: model.tab) {
                if model.tab == 0 { await model.refreshLists() }
            }
        }
    }

    private var greeting: some View {
        VStack(alignment: .leading, spacing: AppSpacing.sm) {
            Label(workspaceTitle, systemImage: model.customer?.usesPersonalWorkspace == true ? "person" : "building.2")
                .appFont(.fieldLabel)
                .foregroundStyle(AppColor.mutedForeground)
            let name = model.customer?.name.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            Text(name.isEmpty ? copy("Welcome", "أهلاً") : String(format: copy("Hello, %@", "أهلاً، %@"), name))
                .appFont(.largeTitle).accessibilityAddTraits(.isHeader)
            Text(copy("What would you like to advertise today?", "ماذا تريد أن تعلن اليوم؟"))
                .appFont(.secondary).foregroundStyle(AppColor.mutedForeground)
        }
    }

    private var workspaceTitle: String {
        if model.customer?.usesPersonalWorkspace == true { return copy("Personal workspace", "مساحة العمل الشخصية") }
        let name = model.activeBusiness?.name ?? ""
        return name.isEmpty ? copy("Business workspace", "مساحة عمل النشاط التجاري") : name
    }

    private var quickActions: some View {
        VStack(spacing: AppSpacing.sm) {
            Button {
                model.startAssistant(with: copy("I’d like to create an advertisement.", "أريد إنشاء إعلان."))
            } label: {
                HStack(spacing: AppSpacing.md) {
                    VStack(alignment: .leading, spacing: AppSpacing.xs) {
                        Text(copy("Create an ad", "أنشئ إعلانًا")).appFont(.section)
                        Text(copy("Tell the assistant about your product or share a photo.",
                                  "احكِ للمساعد عن منتجك أو أرفق صورته."))
                            .appFont(.secondary).foregroundStyle(AppColor.mutedForeground)
                            .fixedSize(horizontal: false, vertical: true)
                        HStack {
                            Text(copy("Start a chat", "ابدأ المحادثة")).appFont(.fieldLabel, weight: .semibold)
                            Image(systemName: "arrow.forward").font(.footnote.weight(.semibold))
                        }
                        .foregroundStyle(AppColor.primary).frame(minHeight: 40)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    if !typeSize.isAccessibilitySize {
                        ZStack {
                            RoundedRectangle(cornerRadius: 14)
                                .fill(AppColor.primary.opacity(0.26))
                                .rotationEffect(.degrees(-13)).offset(x: -7, y: -5)
                            RoundedRectangle(cornerRadius: 14)
                                .fill(LinearGradient(colors: [Color(red: 0.62, green: 0.49, blue: 1),
                                                              Color(red: 0.34, green: 0.19, blue: 0.77)],
                                                     startPoint: .topLeading, endPoint: .bottomTrailing))
                                .overlay(Image(systemName: "photo.fill").font(.system(size: 35)).foregroundStyle(.white))
                                .rotationEffect(.degrees(9))
                            Image(systemName: "sparkles").font(.title2.bold())
                                .foregroundStyle(AppColor.primary).offset(x: 33, y: -46)
                        }
                        .frame(width: 70, height: 84).padding(.horizontal, 12)
                        .accessibilityHidden(true)
                    }
                }
                .multilineTextAlignment(.leading)
                .padding(AppSpacing.lg)
                .background(LinearGradient(colors: [AppColor.primary.opacity(0.04), AppColor.primary.opacity(0.19)],
                                           startPoint: .leading, endPoint: .trailing))
                .background(AppColor.card)
                .overlay(RoundedRectangle(cornerRadius: AppRadius.card).strokeBorder(AppColor.primary.opacity(0.32)))
                .clipShape(RoundedRectangle(cornerRadius: AppRadius.card))
            }
            .buttonStyle(.plain)

            let layout = typeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(spacing: AppSpacing.sm))
                : AnyLayout(HStackLayout(spacing: AppSpacing.sm))
            layout {
                VideoAction(home: true)
                Button {
                    model.startAssistant(with: copy("Help me plan a campaign.", "ساعدني في تخطيط حملة."))
                } label: {
                    StudioShortcut(icon: "calendar", title: copy("Plan a campaign", "خطّط لحملة"),
                                   detail: copy("Ideas and schedule", "أفكار وجدول نشر"), tint: Color.teal)
                }
                .buttonStyle(.plain)
            }
            .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var recentWork: some View {
        VStack(alignment: .leading, spacing: AppSpacing.sm) {
            StudioSectionHeading(title: copy("Recent work", "أحدث الأعمال")) {
                Button {
                    model.tab = 1
                } label: {
                    Label(copy("My Ads", "إعلاناتي"), systemImage: "chevron.forward")
                        .labelStyle(.titleAndIcon)
                        .appFont(.caption, weight: .semibold)
                        .padding(.leading, AppSpacing.xs)
                        .frame(minHeight: 44)
                }
                .buttonStyle(.plain)
                .foregroundStyle(AppColor.mutedForeground)
            }
            if ads.isEmpty {
                Text(copy("Your finished ads will appear here.", "ستظهر إعلاناتك الجاهزة هنا."))
                    .appFont(.secondary).foregroundStyle(AppColor.mutedForeground)
            } else {
                ScrollView(.horizontal) {
                    LazyHStack(alignment: .top, spacing: AppSpacing.sm) {
                        ForEach(ads) { campaign in
                            Button { Task { await model.openCampaign(campaign.id) } } label: {
                                CampaignTile(campaign: campaign)
                                    .containerRelativeFrame(.horizontal, count: 9, span: 4, spacing: AppSpacing.sm)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                .scrollIndicators(.hidden)
            }
        }
    }

    private var activeCampaigns: some View {
        VStack(alignment: .leading, spacing: AppSpacing.xs) {
            StudioSectionHeading(copy("Continue working", "أكمل من حيث توقفت"))
            if active.isEmpty {
                Text(copy("There are no campaigns in progress.", "لا توجد حملات قيد العمل حالياً."))
                    .appFont(.secondary).foregroundStyle(AppColor.mutedForeground)
            } else {
                ForEach(active) { campaign in
                    Button { Task { await model.openCampaign(campaign.id) } } label: {
                        WorkspaceRow(icon: "calendar", title: campaign.displayName,
                                     detail: campaign.stage(language: model.language), showsDisclosure: true)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private func copy(_ en: String, _ ar: String) -> String { Copy.text(en, ar, language: model.language) }
}

struct CreativeImage: View {
    @EnvironmentObject private var model: AppModel
    let id: String
    var name: String = ""
    var allowsSharing = true
    var maximumHeight: CGFloat? = nil
    var onLoad: ((String, Bool) -> Void)? = nil
    @State private var image: UIImage?
    @State private var shareFile: URL?
    @State private var failed = false
    @State private var retry = 0

    var body: some View {
        Group {
            if let image {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
                    .frame(maxHeight: maximumHeight)
                    .clipShape(RoundedRectangle(cornerRadius: AppRadius.card, style: .continuous))
                    .overlay(alignment: .topLeading) {
                        AdNamePlate(name: name)
                            .padding(AppSpacing.sm)
                    }
                if allowsSharing, let file = shareFile {
                    ShareLink(item: file) {
                        Text(Copy.text("Share", "مشاركة", language: model.language))
                            .appFont(.button)
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .accessibilityLabel(Copy.text("Share", "مشاركة", language: model.language))
                }
            } else if failed {
                Text(Copy.text("Image could not be loaded", "تعذر تحميل الصورة", language: model.language))
                    .appFont(.secondary)
                    .foregroundStyle(AppColor.destructive)
                Button(Copy.text("Retry image", "أعد تحميل الصورة", language: model.language)) { retry += 1 }
            } else {
                AppSkeleton(rows: 1)
            }
        }
        .task(id: "\(id)-\(retry)-\(allowsSharing)") {
            image = nil
            failed = false
            shareFile = nil
            onLoad?(id, false)
            do {
                let data = try await model.creativeData(id)
                guard !Task.isCancelled else { return }
                let decoded = UIImage(data: data)
                image = decoded?.preparingForDisplay() ?? decoded
                failed = image == nil
                onLoad?(id, !failed)
                if allowsSharing, let image, let jpeg = image.jpegData(compressionQuality: 0.98) {
                    let url = FileManager.default.temporaryDirectory.appendingPathComponent("adpilot-\(id).jpg")
                    // Keep the delivered JPEG byte-for-byte when appropriate.
                    let export = data.starts(with: [0xff, 0xd8]) ? data : jpeg
                    if (try? export.write(to: url, options: .atomic)) != nil { shareFile = url }
                }
            } catch is CancellationError {
                return
            } catch {
                guard !Task.isCancelled else { return }
                failed = true
            }
        }
    }
}

struct CreativeVideo: View {
    var directorPreview = false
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
                    SaveVideoButton(file: file)
                    ShareLink(item: file) {
                        Text(Copy.text("Share video", "شارك الفيديو", language: model.language))
                            .appFont(.button)
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }
                }
            } else if failed {
                Text(Copy.text("Video could not be loaded", "تعذر تحميل الفيديو", language: model.language))
                    .appFont(.secondary)
                    .foregroundStyle(AppColor.destructive)
            } else {
                AppSkeleton(rows: 1)
            }
        }
        .task(id: id) {
            do {
                let data: Data
                if directorPreview {
                    data = try await model.api.data("GET", "/api/video-studio/director/" + id)
                } else {
                    data = try await model.creativeData(id)
                }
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
        VStack(spacing: 0) {
            GeometryReader { geometry in
                Group {
                    if reel.kind == "video" { ReelVideo(id: reel.id, playing: playing) }
                    else { ReelStill(id: reel.id) }
                }
                .frame(width: geometry.size.width, height: geometry.size.height)
                .clipped()
            }
            VStack(alignment: .leading, spacing: 0) {
                Button(action: openAdvertiser) {
                    HStack(spacing: AppSpacing.xs) {
                        ReelAvatar(name: reel.advertiserName, size: 30)
                        Text(reel.advertiserName).appFont(.fieldLabel, weight: .semibold).lineLimit(1)
                        Image(systemName: "chevron.forward").font(.caption2.weight(.semibold))
                    }
                    .foregroundStyle(.white)
                    .frame(minHeight: 44, alignment: .leading)
                }
                .buttonStyle(.plain)
                if !reel.caption.isEmpty {
                    Text(reel.caption)
                        .appFont(.caption)
                        .foregroundStyle(.white.opacity(0.72))
                        .lineLimit(2)
                }
                actions
            }
            .padding(.horizontal, AppSpacing.lg)
            .padding(.top, AppSpacing.xxs)
            .padding(.bottom, AppSpacing.md)
        }
        .background(Color.black)
        .clipped()
        .accessibilityElement(children: .contain)
    }

    private var actions: some View {
        HStack(spacing: AppSpacing.xs) {
            Button(action: toggleLike) {
                ReelAction(icon: reel.liked == true ? "heart.fill" : "heart", count: reel.likeCount ?? 0, active: reel.liked == true)
            }
            .disabled(savingLike)
            .accessibilityLabel(reel.liked == true ? Copy.text("Unlike", "إلغاء الإعجاب", language: model.language) : Copy.text("Like", "إعجاب", language: model.language))
            .accessibilityValue((reel.likeCount ?? 0).formatted())
            Button(action: openComments) { ReelAction(icon: "bubble", count: reel.commentCount ?? 0) }
                .accessibilityLabel(Copy.text("Comments", "التعليقات", language: model.language))
                .accessibilityValue((reel.commentCount ?? 0).formatted())
            ShareLink(item: reel.shareURL) { ReelAction(icon: "square.and.arrow.up") }
                .accessibilityLabel(Copy.text("Share ad", "مشاركة الإعلان", language: model.language))
            Spacer(minLength: 0)
            if let url = reel.orderUrl {
                Link(destination: url) {
                    Image(systemName: "arrow.up.right")
                        .appFont(.button)
                        .foregroundStyle(.white)
                        .frame(width: 44, height: 44)
                }
                .accessibilityLabel(Copy.text("Shop", "تسوّق", language: model.language))
            }
        }
        .buttonStyle(.plain)
    }
}

private struct ReelAvatar: View {
    let name: String
    let size: CGFloat

    var body: some View {
        Text(String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(1)).uppercased())
            .font(.system(size: size * 0.4, weight: .semibold))
            .foregroundStyle(AppColor.midnight)
            .frame(width: size, height: size)
            .background(AppColor.lavender, in: Circle())
            .accessibilityHidden(true)
    }
}

private struct ReelAction: View {
    let icon: String
    var count: Int? = nil
    var active = false

    var body: some View {
        HStack(spacing: AppSpacing.xxs) {
            Image(systemName: icon).font(.body.weight(.medium))
            if let count, count > 0 {
                Text(count.formatted(.number.notation(.compactName))).appFont(.caption)
            }
        }
        .foregroundStyle(active ? AppColor.lavender : .white)
        .frame(minWidth: 44, minHeight: 44)
        .contentShape(Rectangle())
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
                        Text(error).appFont(.caption).foregroundStyle(AppColor.destructive)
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
            .task { await load() }
        }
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
        .background(.regularMaterial)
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
                        Text(error).appFont(.caption).foregroundStyle(AppColor.destructive)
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
            .task { if profile == nil { await load() } }
        }
    }

    private var header: some View {
        let name = profile?.name ?? reel.advertiserName
        let orderURL = profile == nil ? reel.orderUrl : profile?.orderUrl
        return VStack(alignment: .leading, spacing: AppSpacing.md) {
            HStack(alignment: .center, spacing: AppSpacing.md) {
                ReelAvatar(name: name, size: 68)
                VStack(alignment: .leading, spacing: 4) {
                    Text(name).appFont(.screenTitle)
                    if let profile {
                        Text(profile.isIndividual ? local("Creator", "منشئ محتوى") : local("Business", "شركة"))
                            .appFont(.caption).foregroundStyle(AppColor.mutedForeground)
                    }
                }
            }
            if let url = orderURL {
                Link(destination: url) {
                    Label(local("Visit store", "زيارة المتجر"), systemImage: "arrow.up.right")
                        .appFont(.button)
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
                .appFont(.caption).foregroundStyle(.white).lineLimit(2)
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
                        Text(product.name).appFont(.section)
                        if !product.description.isEmpty {
                            Text(product.description).appFont(.secondary).foregroundStyle(AppColor.mutedForeground)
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
                if !reel.caption.isEmpty { Text(reel.caption).appFont(.secondary) }
            }
            .padding(AppSpacing.lg)
        }
        .background(AppColor.background)
        .navigationTitle(reel.advertiserName)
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
                    .scaledToFit()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .clipped()
            } else if failed {
                Text(Copy.text("Image could not be loaded", "تعذر تحميل الصورة", language: model.language))
                    .appFont(.secondary)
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
                    .appFont(.secondary)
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
        view.playerLayer.videoGravity = .resizeAspect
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
                                        .appFont(.body)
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
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let businessId: String
    var showsTabBar = false
    var manageBusinesses: (() -> Void)? = nil
    @State private var business: Business?
    @Environment(\.colorScheme) private var colorScheme
    @State private var draft = ""
    @State private var loadedDraftScope: String?
    @State private var sending = false
    @State private var businessError: String?
    @State private var catalog: [CatalogProduct] = []
    @State private var currentCampaign: Campaign?
    @State private var thread: AssistantConversation?
    @State private var showConversations = false
    @State private var showCatalog = false
    @State private var switchingThread = false
    @State private var loadID = UUID()
    private var entry: AssistantEntry {
        showsTabBar ? model.assistantEntry : .resume
    }
    private var ready: Bool { business != nil && entry == .resume }
    private var threadKey: String { "adpilot.assistant.thread." + businessId }
    private var draftScope: String {
        showsTabBar ? "assistant-\(businessId)-\(thread?.id ?? "new")" : "workspace-\(businessId)"
    }
    private var workspaceMessages: [ChatMessage] {
        showsTabBar ? thread?.messages ?? [] : business?.onboardingState.messages ?? []
    }
    private var activeCampaignID: String? {
        showsTabBar ? thread?.campaignId : business?.onboardingState.marketingDraftId
    }

    @State private var pickedPhoto: PhotosPickerItem?
    @State private var attachedPhoto: Data?
    @State private var uploadedPhotoID: String?

    var body: some View {
        ScrollViewReader { scroll in
            ScrollView {
                VStack(alignment: .leading, spacing: AppSpacing.md) {
                    if ready, let business {
                        if !showsTabBar {
                            Text(business.name.isEmpty ? copy("New business", "عمل جديد") : business.name)
                                .appFont(.section).accessibilityAddTraits(.isHeader)
                        }
                        if !business.isActive || (!showsTabBar && model.localTestMode == nil) {
                            DisclosureGroup(copy("Business settings", "إعدادات العمل")) {
                                if !business.isActive {
                                    AppButton(copy("Use for ads", "استخدمه للإعلانات")) {
                                        Task {
                                            await model.activateBusiness(business.id)
                                            await reload()
                                        }
                                    }
                                }
                                if false { customerInstagramSection }
                            }
                        }
                        if thread?.archived == true {
                            Label(copy("Archived conversation", "محادثة مؤرشفة"), systemImage: "archivebox")
                                .appFont(.caption).foregroundStyle(AppColor.mutedForeground)
                        }
                        if workspaceMessages.isEmpty { assistantIntro }
                        if !catalog.isEmpty && workspaceMessages.isEmpty { catalogAction }
                        ChatMessages(messages: history, sending: sending, language: model.language, showsSavedAds: true,
                                     reviewCampaignID: currentCampaign?.id == activeCampaignID ? activeCampaignID : nil) {
                            guard let campaign = currentCampaign, campaign.id == activeCampaignID else { return }
                            Keyboard.dismiss()
                            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.20)) {
                                if let image = campaign.creatives.first {
                                    scroll.scrollTo(image.id, anchor: .top)
                                } else if campaign.status == "confirmed", !campaign.hasSavedReference, campaign.mediaQuote != nil {
                                    scroll.scrollTo("image-quote-" + campaign.id, anchor: .center)
                                } else { scroll.scrollTo(campaign.id, anchor: .top) }
                            }
                        }
                        if let last = workspaceMessages.last(where: { $0.role == "customer" }),
                           last.text.range(of: #"(?i)\b(video|reels?)\b|فيديو|ريلز?"#, options: .regularExpression) != nil,
                           activeCampaignID == nil {
                            VideoAction(workspace: businessId, conversationId: thread?.id)
                        }
                        if let currentCampaign, currentCampaign.id == activeCampaignID,
                           workspaceMessages.last?.advertisements?.isEmpty ?? true {
                            AssistantWorkflow(campaign: Binding(
                                get: { self.currentCampaign ?? currentCampaign },
                                set: { self.currentCampaign = $0 }
                            )) {
                                if draft.isEmpty { draft = copy("I’d like to revise ", "أريد تعديل ") }
                            }
                            .id(currentCampaign.id)
                        }
                    } else if businessError != nil {
                        Button(copy("Try loading the assistant again", "أعد تحميل المساعد")) { Task { await reload() } }
                    } else {
                        AppSkeleton(rows: 4)
                    }
                    if let businessError {
                        Text(businessError).appFont(.caption).foregroundStyle(AppColor.destructive)
                    }
                    Color.clear.frame(height: 1).id("chat-bottom")
                }
                .padding(AppSpacing.lg)
            }
            .scrollDismissesKeyboard(.interactively)
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if ready && thread?.archived != true && !switchingThread {
                    ChatComposer(text: $draft, sending: $sending, language: model.language,
                                 picker: $pickedPhoto, hasPhoto: attachedPhoto != nil, attachmentPreview: attachedPhoto, onRemovePhoto: clearAttachment) { text in
                        if uploadedPhotoID == nil, let attachedPhoto {
                            uploadedPhotoID = try await model.uploadProductPhoto(businessId: businessId, data: attachedPhoto, filename: "assistant-photo.jpg")
                        }
                        try await sendMessage(text: text, photoID: uploadedPhotoID)
                        clearAttachment()
                        await loadCampaign()
                    }
                }
            }
            .onChange(of: workspaceMessages.last?.id, initial: true) { _, id in
                guard let id else { return }
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.20)) {
                    if workspaceMessages.last?.reviewCampaignId == activeCampaignID, activeCampaignID != nil {
                        scroll.scrollTo(id, anchor: .top)
                    } else { scroll.scrollTo("chat-bottom", anchor: .bottom) }
                }
            }
            .onChange(of: currentCampaign?.id) { _, id in
                guard let id, let latest = workspaceMessages.last, latest.reviewCampaignId == id else { return }
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.20)) { scroll.scrollTo(latest.id, anchor: .top) }
            }
            .onChange(of: currentCampaign?.status) { previous, status in
                guard previous == "brief_ready", status == "confirmed", let campaign = currentCampaign,
                      campaign.id == activeCampaignID, campaign.mediaQuote != nil else { return }
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.20)) {
                    scroll.scrollTo("image-quote-" + campaign.id, anchor: .center)
                }
            }
            .onChange(of: currentCampaign?.creatives.first?.previewApproved) { _, approved in
                guard approved == true, let image = currentCampaign?.creatives.first else { return }
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.20)) {
                    scroll.scrollTo("image-review-" + image.id, anchor: .center)
                }
            }
            .onChange(of: currentCampaign?.creatives.first?.id) { _, id in
                guard let id, currentCampaign?.id == activeCampaignID else { return }
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.20)) { scroll.scrollTo(id, anchor: .top) }
            }
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) { _ in
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.20)) { scroll.scrollTo("chat-bottom", anchor: .bottom) }
            }
            .onChange(of: sending) { _, active in
                if active { withAnimation(reduceMotion ? nil : .easeOut(duration: 0.20)) { scroll.scrollTo("chat-bottom", anchor: .bottom) } }
            }
        }
        .foregroundStyle(AppColor.foreground)
        .background(AppColor.background.ignoresSafeArea())
        .navigationTitle(copy("Assistant", "المساعد"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if showsTabBar {
                ToolbarItemGroup(placement: .topBarLeading) {
                    Button { Keyboard.dismiss(); toggleHistory(true) } label: { Image(systemName: "sidebar.leading") }
                        .accessibilityLabel(copy("Conversations", "المحادثات"))
                        .disabled(!ready || sending || switchingThread)
                    Button { Task { await startThread() } } label: { Image(systemName: "square.and.pencil") }
                        .accessibilityLabel(copy("New conversation", "محادثة جديدة"))
                        .disabled(!ready || sending || switchingThread)
                }
            }
            if !catalog.isEmpty || (model.customer?.usesPersonalWorkspace != true && manageBusinesses != nil) {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        if !catalog.isEmpty {
                            Button(copy("Choose a product", "اختر منتجاً"), systemImage: "square.grid.2x2") {
                                Keyboard.dismiss()
                                showCatalog = true
                            }
                            .disabled(thread?.archived == true)
                        }
                        if model.customer?.usesPersonalWorkspace != true, let manageBusinesses {
                            Button(copy("Manage businesses", "إدارة الأعمال"), systemImage: "building.2", action: manageBusinesses)
                        }
                    } label: { Image(systemName: "ellipsis") }
                    .accessibilityLabel(copy("Assistant options", "خيارات المساعد"))
                    .disabled(!ready || sending || switchingThread)
                }
            }
            ToolbarItem(placement: .principal) {
                VStack(spacing: 1) {
                    Text(thread?.title ?? copy("Assistant", "المساعد"))
                        .appFont(.fieldLabel, weight: .semibold)
                        .lineLimit(1)
                        .accessibilityAddTraits(.isHeader)
                    if let label = model.localTestLabel {
                        Text(label).font(.caption2).lineLimit(1).foregroundStyle(AppColor.mutedForeground)
                    }
                }
                .accessibilityElement(children: .combine)
            }
        }
        .toolbarBackground(AppColor.background, for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        .toolbarColorScheme(colorScheme, for: .navigationBar)
        .toolbar(showsTabBar ? .visible : .hidden, for: .tabBar)
        .sheet(isPresented: $showCatalog) { productPicker }
        .fullScreenCover(isPresented: $showConversations) {
            conversationDrawer.presentationBackground(.clear)
                .environment(\.layoutDirection, Copy.rtl(model.language) ? .rightToLeft : .leftToRight)
        }
        .task(id: model.assistantNavigationID) {
            if !ready { await reload() }
        }
        .onChange(of: draftScope, initial: true) { _, scope in loadDraft(scope) }
        .onChange(of: draft) { _, text in
            if loadedDraftScope == draftScope { ChatDraft.save(text, in: draftScope) }
        }
        .task(id: pickedPhoto) {
            guard let item = pickedPhoto else { return }
            do {
                guard let data = try await item.loadTransferable(type: Data.self),
                      let image = UIImage(data: data),
                      let jpeg = image.jpegData(compressionQuality: 0.85)
                else { throw APIError.message(copy("The photo could not be read.", "تعذرت قراءة الصورة.")) }
                guard !Task.isCancelled else { return }
                attachedPhoto = jpeg
                uploadedPhotoID = nil
            } catch {
                if !Task.isCancelled { businessError = error.localizedDescription }
            }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active && ready && !sending && !switchingThread { Task { await reload() } }
        }
    }

    private func copy(_ en: String, _ ar: String) -> String { Copy.text(en, ar, language: model.language) }

    @ViewBuilder
    private var customerInstagramSection: some View {
        VStack(alignment: .leading, spacing: AppSpacing.sm) {
            Text(Copy.text("Your Instagram", "إنستغرامك", language: model.language))
                .appFont(.section)
                .foregroundStyle(AppColor.foreground)
            Text(Copy.text(
                "Connect your own Instagram for analysis. Facebook will ask you to sign in. Do not choose @adpilot.ae. That account is only for the agency.",
                "اربط إنستغرامك للتحليل. سيطلب فيسبوك تسجيل الدخول. لا تختر @adpilot.ae. ذلك الحساب للوكالة فقط.",
                language: model.language
            ))
            .appFont(.caption)
            .foregroundStyle(AppColor.mutedForeground)
            Text(Copy.text(
                "AdPilot never posts from your Instagram. Only an administrator connects the publishing account from the Queue tab.",
                "أدبايلوت لا ينشر من إنستغرام الخاص بك. المسؤول وحده يربط حساب النشر من تبويب قائمة الانتظار.",
                language: model.language
            ))
            .appFont(.caption)
            .foregroundStyle(AppColor.mutedForeground)
            if let note = model.customerInstagram?.appReviewNote, !note.isEmpty {
                Text(note)
                    .appFont(.caption)
                    .foregroundStyle(AppColor.mutedForeground)
            }
            if let ig = model.customerInstagram, ig.status == "connected" {
                Text(Copy.text("Connected as", "متصل باسم", language: model.language) + " @" + (ig.username ?? ""))
                    .appFont(.secondary)
                    .foregroundStyle(AppColor.primary)
            } else {
                Text(Copy.text("Not connected", "غير متصل", language: model.language))
                    .appFont(.secondary)
                    .foregroundStyle(AppColor.mutedForeground)
            }
            if let error = model.customerInstagram?.lastError, !error.isEmpty {
                Text(error)
                    .appFont(.caption)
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

    private var history: [ChatMessage] {
        // The Assistant API already returned the complete, ordered thread.
        if showsTabBar { return workspaceMessages }
        let workspace = workspaceMessages
        let primaryIDs = Set(workspace.map(\.id))
        let legacy = currentCampaign?.conversation.filter { !primaryIDs.contains($0.id) } ?? []
        return (workspace + legacy).sorted { $0.at < $1.at }
    }

    private var assistantIntro: some View {
        VStack(alignment: .leading, spacing: AppSpacing.sm) {
            Text(copy("What would you like to create?", "ماذا تريد أن تصنع؟"))
                .appFont(.largeTitle).accessibilityAddTraits(.isHeader)
            Text(copy("Describe an item, product or service you’d like to advertise.",
                      "صف لي الغرض أو المنتج أو الخدمة التي تريد الإعلان عنها."))
                .appFont(.secondary).foregroundStyle(AppColor.mutedForeground)
            VStack(spacing: 0) {
                Button {
                    draft = copy("I’d like to create an advertisement.", "أريد إنشاء إعلان.")
                } label: {
                    WorkspaceRow(icon: "plus", title: copy("Create an ad", "أنشئ إعلاناً"), showsDisclosure: true)
                }
                StudioRule()
                Button {
                    draft = copy("Help me plan a campaign.", "ساعدني في تخطيط حملة.")
                } label: {
                    WorkspaceRow(icon: "calendar", title: copy("Plan a campaign", "خطّط لحملة"), showsDisclosure: true)
                }
            }
            .buttonStyle(.plain)
            .padding(.top, AppSpacing.sm)
            StudioRule()
            VideoAction(workspace: businessId, conversationId: thread?.id, row: true)
        }
        .padding(.top, AppSpacing.xl)
    }

    private var catalogAction: some View {
        Button { showCatalog = true } label: {
            WorkspaceRow(icon: "square.grid.2x2", title: copy("Choose a product", "اختر منتجاً"), showsDisclosure: true)
                .padding(AppSpacing.sm)
                .background(AppColor.card, in: RoundedRectangle(cornerRadius: AppRadius.card))
        }
        .buttonStyle(.plain)
        .disabled(sending || switchingThread || thread?.archived == true)
    }

    private var productPicker: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(spacing: AppSpacing.sm) {
                    ForEach(catalog) { item in
                        Button {
                            showCatalog = false
                            Task {
                                guard !sending else { return }
                                sending = true
                                defer { sending = false }
                                do {
                                    try await sendMessage(productID: item.id)
                                    await loadCampaign()
                                } catch { businessError = error.localizedDescription }
                            }
                        } label: {
                            CatalogProductRow(product: item, selected: currentCampaign?.assistantProductIDs.contains(item.id) == true)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(AppSpacing.lg)
            }
            .background(AppColor.background)
            .navigationTitle(copy("Choose a product", "اختر منتجاً"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) {
                Button(copy("Done", "تم")) { showCatalog = false }
            }}
        }
        .environment(\.layoutDirection, Copy.rtl(model.language) ? .rightToLeft : .leftToRight)
    }

    private var conversationDrawer: some View {
        GeometryReader { geometry in
            ZStack(alignment: .leading) {
                Button { toggleHistory(false) } label: {
                    Color.black.opacity(0.38).ignoresSafeArea()
                }
                .buttonStyle(.plain)
                .accessibilityLabel(copy("Close conversation history", "أغلق سجل المحادثات"))
                AssistantConversationPicker(businessID: businessId, activeID: thread?.id, onClose: { toggleHistory(false) }) { selected in
                    await switchThread(selected)
                }
                .frame(width: min(370, geometry.size.width * 0.90))
                .frame(maxHeight: .infinity)
                .background(AppColor.card.ignoresSafeArea(edges: .vertical))
                .accessibilityAddTraits(.isModal)
            }
        }
    }

    private func toggleHistory(_ open: Bool) {
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.19)) { showConversations = open }
    }

    private func clearAttachment() {
        pickedPhoto = nil
        attachedPhoto = nil
        uploadedPhotoID = nil
    }

    private func loadCampaign() async {
        guard let id = activeCampaignID else { currentCampaign = nil; return }
        do {
            let next = try await model.assistantCampaign(id)
            if !Task.isCancelled && activeCampaignID == id { currentCampaign = next }
        } catch is CancellationError {
            return
        } catch { businessError = error.localizedDescription }
    }

    private func reload() async {
        guard !sending, !switchingThread else { return }
        let ticket = UUID()
        loadID = ticket
        let destination = entry
        businessError = nil
        do {
            let workspace = try await model.assistantBusiness(businessId)
            guard !Task.isCancelled, ticket == loadID, entry == destination else { return }
            var selected: AssistantConversation?
            if showsTabBar {
                selected = try await destination.resolve(
                    current: thread, savedID: UserDefaults.standard.string(forKey: threadKey),
                    fetch: { try await model.assistantConversation(businessId, $0) },
                    create: { try await model.createAssistantConversation(businessId) }
                )
            }
            guard !Task.isCancelled, ticket == loadID, entry == destination else { return }
            // Publish the workspace and the resolved thread in one main-actor pass.
            if showsTabBar {
                selectThread(selected)
                if case .starter(let text) = destination { draft = text }
                model.assistantEntry = .resume
            }
            business = workspace
            await loadCampaign()
            if model.customer?.usesPersonalWorkspace != true {
                let items = try? await model.assistantCatalog(businessId)
                guard !Task.isCancelled, ticket == loadID else { return }
                catalog = items ?? []
                if !showsTabBar && model.localTestMode == nil { await model.loadCustomerInstagram(businessId) }
            }
        } catch {
            if !Task.isCancelled && ticket == loadID { businessError = error.localizedDescription }
        }
    }

    private func sendMessage(text: String = "", productID: String? = nil, photoID: String? = nil) async throws {
        loadID = UUID()
        if showsTabBar {
            let active: AssistantConversation
            if let thread { active = thread }
            else {
                let pendingScope = draftScope
                active = try await model.createAssistantConversation(businessId)
                thread = active
                ChatDraft.save(draft, in: draftScope)
                ChatDraft.save("", in: pendingScope)
                loadedDraftScope = draftScope
                UserDefaults.standard.set(active.id, forKey: threadKey)
            }
            thread = try await model.assistantSend(businessId, threadID: active.id, text: text, productID: productID, photoID: photoID)
        } else {
            business = try await model.sendBusiness(businessId, text: text, productID: productID, photoID: photoID)
        }
    }

    private func startThread() async {
        guard !sending && !switchingThread else { return }
        loadID = UUID()
        switchingThread = true
        defer { switchingThread = false }
        do {
            let created = try await model.createAssistantConversation(businessId)
            await switchThread(created)
        } catch { businessError = copy("Could not start a conversation.", "تعذّر بدء المحادثة.") }
    }

    private func switchThread(_ selected: AssistantConversation?) async {
        loadID = UUID()
        selectThread(selected)
        await loadCampaign()
    }

    private func selectThread(_ selected: AssistantConversation?) {
        if thread?.id != selected?.id {
            clearAttachment()
            currentCampaign = nil
        }
        businessError = nil
        thread = selected
        loadDraft(draftScope)
        UserDefaults.standard.set(selected?.id, forKey: threadKey)
    }

    private func loadDraft(_ scope: String) {
        guard loadedDraftScope != scope else { return }
        if let previous = loadedDraftScope { ChatDraft.save(draft, in: previous) }
        loadedDraftScope = scope
        draft = ChatDraft.read(scope)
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
                .appFont(.caption)
                .foregroundStyle(AppColor.accent)
            Text(spoken)
                .appFont(.secondary)
                .foregroundStyle(AppColor.foreground)
            ForEach(ideas) { idea in
                VStack(alignment: .leading, spacing: 6) {
                    Text(idea.title)
                        .appFont(.body)
                        .foregroundStyle(AppColor.foreground)
                    Text(idea.hook)
                        .appFont(.caption)
                        .foregroundStyle(AppColor.mutedForeground)
                    Button(Copy.text("Use this idea", "استخدم هذه الفكرة", language: model.language)) {
                        onConfirm(idea)
                    }
                    .appFont(.button)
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

    @Environment(\.colorScheme) private var scheme
    @Environment(\.dynamicTypeSize) private var typeSize
    private let page = AppColor.background
    private let ink = AppColor.foreground
    private let muted = AppColor.mutedForeground
    private let purple = AppColor.primary
    private var onAccent: Color { scheme == .dark ? AppColor.midnight : .white }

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
            .scrollDismissesKeyboard(.interactively)
            .background(page)
            .navigationBarTitleDisplayMode(.inline)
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
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 8))
        return layout {
            stepChip(1, Copy.text("01 Setup", "٠١ الإعداد", language: model.language))
            stepChip(2, Copy.text("02 Ad details", "٠٢ تفاصيل الإعلان", language: model.language))
            stepChip(3, Copy.text("03 Review", "٠٣ المراجعة", language: model.language))
        }
        .padding(.horizontal, AppSpacing.lg)
        .padding(.vertical, AppSpacing.sm)
    }

    private func stepChip(_ index: Int, _ title: String) -> some View {
        Text(title)
            .appFont(.caption, weight: .semibold)
            .foregroundStyle(step == index ? onAccent : muted)
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(Capsule().fill(step == index ? purple : AppColor.card))
    }

    private var setup: some View {
        let language = model.language
        return VStack(alignment: .leading, spacing: AppSpacing.md) {
            Text(Copy.text("Choose your creative.", "اختر المادة الإبداعية.", language: language))
                .appFont(.screenTitle, weight: .bold)
                .foregroundStyle(ink)
            Text(Copy.text(
                "Use your own photo or let us create the ad.",
                "استخدم صورتك أو دعنا ننشئ الإعلان.",
                language: language
            ))
            .appFont(.secondary)
            .foregroundStyle(muted)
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
                        .appFont(.fieldLabel, weight: .semibold)
                        .foregroundStyle(purple)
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
                    .appFont(.fieldLabel, weight: .semibold)
                    .foregroundStyle(purple)
                    .frame(maxWidth: .infinity, minHeight: 44)
            }
            VStack(alignment: .leading, spacing: 6) {
                Text(Copy.text("Instagram insights", "رؤى إنستغرام", language: language))
                    .appFont(.button)
                    .foregroundStyle(ink)
                Text(Copy.text(
                    "If you’ve analyzed a profile, we can use those insights to tailor the content we create.",
                    "إذا حلّلت ملفاً، نستخدم تلك الملاحظات لتكييف المحتوى الذي ننشئه.",
                    language: language
                ))
                .appFont(.caption)
                .foregroundStyle(muted)
                if let note = savedInsightLine {
                    Text(note)
                        .appFont(.caption)
                        .foregroundStyle(ink)
                }
            }
            .padding(AppSpacing.md)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(AppColor.card)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            Text(Copy.text("Tell us about your ad.", "أخبرنا عن إعلانك.", language: model.language))
                .appFont(.screenTitle, weight: .bold)
                .foregroundStyle(ink)
            Text(formatLabel)
                .appFont(.secondary, weight: .semibold)
                .foregroundStyle(purple)
            labeledField(Copy.text("Ad title", "عنوان الإعلان", language: model.language), text: $title)
            labeledField(Copy.text("Ad brief", "ملخص الإعلان", language: model.language), text: $brief, axis: .vertical)
            labeledField(Copy.text("Text to display on the ad (optional)", "النص الظاهر في الإعلان (اختياري)", language: model.language), text: $overlayText)
            labeledField(Copy.text("Call to action (optional)", "دعوة لاتخاذ إجراء (اختياري)", language: model.language), text: $callToAction)
        }
    }

    private var review: some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            Text(Copy.text("Review your request.", "راجع طلبك.", language: model.language))
                .appFont(.screenTitle, weight: .bold)
                .foregroundStyle(ink)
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
                    .appFont(.button)
                    .foregroundStyle(ink)
                Text(Copy.text(
                    "Next, review the recommended ad and its price, then tap Generate ad. Your finished image or video will appear on that screen.",
                    "راجع الفكرة المقترحة وسعرها في الخطوة التالية، ثم اضغط إنشاء الإعلان. ستظهر الصورة أو الفيديو الجاهز في الشاشة نفسها.",
                    language: model.language
                ))
                .appFont(.caption)
                .foregroundStyle(muted)
            }
            .padding(AppSpacing.md)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(AppColor.card)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            if showsPersonalWorkspaceNote {
                Text(personalWorkspaceNote)
                    .appFont(.caption)
                    .foregroundStyle(muted)
                    .accessibilityLabel(personalWorkspaceNote)
            }
            if !reviewError.isEmpty {
                Text(reviewError)
                    .appFont(.caption)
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
                .appFont(.caption)
                .foregroundStyle(muted)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            Button(sending ? Copy.text("Preparing your ad…", "جارٍ تجهيز إعلانك…", language: model.language) : footerTitle) { advance() }
                .appFont(.button)
                .foregroundStyle(canAdvance && !sending ? onAccent : muted)
                .frame(maxWidth: .infinity, minHeight: 52)
                .background(Capsule().fill(canAdvance && !sending ? purple : AppColor.secondary))
                .disabled(!canAdvance || sending)
        }
        .padding(AppSpacing.lg)
        .background(page)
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
                    .foregroundStyle(selected ? purple : muted)
                    .frame(width: 28)
                VStack(alignment: .leading, spacing: 4) {
                    Text(title)
                        .appFont(.button)
                        .foregroundStyle(ink)
                    Text(subtitle)
                        .appFont(.caption)
                        .foregroundStyle(muted)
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
                    .stroke(selected ? purple : Color.clear, lineWidth: 2)
            )
        }
        .buttonStyle(.plain)
    }

    private func formatChip(_ value: NewAdFormat, _ title: String) -> some View {
        Button { format = value } label: {
            Text(title)
                .appFont(.secondary, weight: .semibold)
                .foregroundStyle(format == value ? onAccent : ink)
                .padding(.horizontal, 14)
                .frame(minHeight: 36)
                .background(Capsule().fill(format == value ? purple : AppColor.card))
        }
        .buttonStyle(.plain)
    }

    private func labeledField(_ label: String, text: Binding<String>, axis: Axis = .horizontal) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label)
                .appFont(.secondary, weight: .semibold)
                .foregroundStyle(ink)
            TextField("", text: text, axis: axis)
                .lineLimit(axis == .vertical ? 3...6 : 1...1)
                .padding(AppSpacing.md)
                .background(AppColor.card)
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
    }

    private func reviewBlock(title: String, body: String, edit: @escaping () -> Void) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(title)
                    .appFont(.button)
                    .foregroundStyle(ink)
                Spacer()
                Button(Copy.text("Edit", "تعديل", language: model.language), action: edit)
                    .appFont(.fieldLabel, weight: .semibold)
                    .foregroundStyle(purple)
            }
            Text(body)
                .appFont(.secondary)
                .foregroundStyle(muted)
        }
        .padding(AppSpacing.md)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(AppColor.card)
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
    }
}

struct AccountEditor: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var currentPassword = ""
    @State private var newPassword = ""
    @State private var saving = false
    @State private var feedback: String?
    private var cleanName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: AppSpacing.md) {
                    Text(model.customer?.email ?? "")
                        .appFont(.secondary)
                        .foregroundStyle(AppColor.mutedForeground)
                    AppTextField(label: Copy.text("Your name", "اسمك", language: model.language), text: $name)
                    AppButton(Copy.text("Save name", "احفظ الاسم", language: model.language),
                              isEnabled: cleanName.count >= 2 && cleanName != model.customer?.name) {
                        saving = true
                        feedback = nil
                        Task {
                            defer { saving = false }
                            model.errorMessage = nil
                            await model.saveProfile(name: cleanName)
                            if model.errorMessage == nil { feedback = Copy.text("Name saved", "تم حفظ الاسم", language: model.language) }
                            AppHaptic.notify(success: model.errorMessage == nil)
                        }
                    }
                    Picker(Copy.text("Language", "اللغة", language: model.language), selection: language) {
                        ForEach(Copy.languages, id: \.self) { code in
                            Text(Copy.names[code] ?? code).tag(code)
                        }
                    }
                    AppTextField(label: Copy.text("Current password", "كلمة المرور الحالية", language: model.language), text: $currentPassword, isSecure: true, contentType: .password)
                    AppTextField(label: Copy.text("New password", "كلمة المرور الجديدة", language: model.language), text: $newPassword, isSecure: true, hint: Copy.text("At least 8 characters", "ثمانية أحرف على الأقل", language: model.language), contentType: .newPassword)
                    AppButton(Copy.text("Change password", "غيّر كلمة المرور", language: model.language), isEnabled: !currentPassword.isEmpty && newPassword.count >= 8) {
                        saving = true
                        feedback = nil
                        Task {
                            defer { saving = false }
                            model.errorMessage = nil
                            await model.changePassword(current: currentPassword, new: newPassword)
                            if model.errorMessage == nil {
                                feedback = Copy.text("Password updated", "تم تحديث كلمة المرور", language: model.language)
                                currentPassword = ""
                                newPassword = ""
                                AppHaptic.notify(success: true)
                            } else {
                                AppHaptic.notify(success: false)
                            }
                        }
                    }
                    if saving { ProgressView() }
                    else if let error = model.errorMessage {
                        Text(error).appFont(.secondary).foregroundStyle(AppColor.destructive)
                    } else if let feedback {
                        Label(feedback, systemImage: "checkmark.circle").appFont(.secondary)
                    }
                    AppButton(Copy.text("Sign out", "تسجيل الخروج", language: model.language), role: .ghost) {
                        Task { await model.logout() }
                    }

                }
                .padding(AppSpacing.lg)
            }
            .background(AppColor.background)
            .foregroundStyle(AppColor.foreground)
            .scrollDismissesKeyboard(.interactively)
            .disabled(saving)
            .interactiveDismissDisabled(saving)
            .navigationTitle(Copy.text("Account settings", "إعدادات الحساب", language: model.language))
            .toolbar { ToolbarItem(placement: .cancellationAction) {
                Button(Copy.text("Done", "تم", language: model.language)) { dismiss() }.disabled(saving)
            }}
            .navigationBarTitleDisplayMode(.inline)
            .onAppear { name = model.customer?.name ?? "" }
        }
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
                .appFont(.caption)
                .foregroundStyle(AppColor.mutedForeground)
            Text(destinationHandle)
                .appFont(.screenTitle)
                .foregroundStyle(AppColor.foreground)
            Text(
                connected && exact
                    ? Copy.text("Connected to @adpilot.ae", "متصل بـ @adpilot.ae", language: model.language)
                    : Copy.text("Not connected to @adpilot.ae", "غير متصل بـ @adpilot.ae", language: model.language)
            )
            .appFont(.secondary)
            .foregroundStyle(connected && exact ? AppColor.primary : AppColor.destructive)
            Text(Copy.text(
                "Only an administrator connects the publishing account @adpilot.ae here, with Facebook Login for Business. Customers connect their own Instagram for analysis and cannot publish through this account.",
                "المسؤول وحده يربط حساب النشر @adpilot.ae من هنا عبر Facebook Login for Business. يربط العميل إنستغرام الخاص به للتحليل ولا يستطيع النشر عبر هذا الحساب.",
                language: model.language
            ))
            .appFont(.caption)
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
            .appFont(.caption)
            .foregroundStyle(AppColor.mutedForeground)
            if let id = ig?.igUserId, !id.isEmpty {
                Text(Copy.text("Account id", "معرّف الحساب", language: model.language) + " · " + id)
                    .appFont(.caption)
                    .foregroundStyle(AppColor.mutedForeground)
            }
            if let error = ig?.lastError, !error.isEmpty {
                Text(error)
                    .appFont(.caption)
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
                    .appFont(.section)
                    .foregroundStyle(AppColor.foreground)
                Spacer()
                AppBadge(title: queueStatus(item.status), tone: item.adminAuthorized ? .accent : .neutral)
            }
            Text("\(item.businessName) · \(item.customerName)")
                .appFont(.caption)
                .foregroundStyle(AppColor.mutedForeground)
            Text(Copy.text("Instagram destination", "وجهة إنستغرام", language: model.language) + " · " + destinationHandle)
                .appFont(.caption)
                .foregroundStyle(AppColor.mutedForeground)
            if item.kind == "image" {
                CreativeImage(
                    id: item.creativeId,
                    name: item.productName?.isEmpty == false ? (item.productName ?? item.businessName) : item.businessName
                )
            }
            Text(Copy.text("Caption", "التعليق", language: model.language))
                .appFont(.caption)
                .foregroundStyle(AppColor.mutedForeground)
            Text(item.caption.isEmpty ? "—" : item.caption)
                .appFont(.secondary)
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
            .appFont(.caption)
            .foregroundStyle(AppColor.mutedForeground)
            if !item.lastError.isEmpty {
                Text(item.lastError)
                    .appFont(.caption)
                    .foregroundStyle(AppColor.destructive)
            }
            if item.customerApprovedAt != nil, item.permalink == nil,
               ["pending_admin", "awaiting_customer", "awaiting_live_approval", "scheduled", "authorized", "failed", "declined"].contains(item.status) {
                AppButton(
                    Copy.text("Approve request", "اعتماد الطلب", language: model.language),
                    isEnabled: !model.busy
                ) {
                    Task {
                        await model.reviewPublication(item.id, action: "authorize", caption: item.caption)
                        AppHaptic.notify(success: model.errorMessage == nil)
                    }
                }
                AppButton(
                    Copy.text("Reject", "رفض", language: model.language),
                    role: .destructive,
                    isEnabled: !model.busy
                ) {
                    Task { await model.reviewPublication(item.id, action: "decline") }
                }
            }
            Text(Copy.text(
                "Approval records the request. Instagram is updated only after a confirmed post.",
                "الاعتماد يسجّل الطلب. لا يتحدث إنستغرام إلا بعد تأكيد النشر.",
                language: model.language
            ))
            .appFont(.caption)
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
