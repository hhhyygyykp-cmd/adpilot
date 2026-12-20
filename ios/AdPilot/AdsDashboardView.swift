import SwiftUI
import ImageIO

extension Campaign {
    var isStudioDraft: Bool {
        creatives.isEmpty && generationStatus != "generating" &&
            ["drafting", "brief_ready", "confirmed"].contains(status)
    }
}

struct AdsDashboardView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var query = ""
    @State private var filter: Filter = .all

    private enum Filter: String, CaseIterable {
        case all, previews, drafts

        func label(_ language: String) -> String {
            switch self {
            case .all: return Copy.text("All", "الكل", language: language)
            case .previews: return Copy.text("Saved ads", "المحفوظة", language: language)
            case .drafts: return Copy.text("Drafts", "المسودات", language: language)
            }
        }

        func includes(_ campaign: Campaign) -> Bool {
            switch self {
            case .all: return true
            case .previews: return !campaign.creatives.isEmpty
            case .drafts: return campaign.isStudioDraft
            }
        }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: AppSpacing.md) {
                    galleryFilter
                    let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
                    let results = model.campaigns.filter { campaign in
                        filter.includes(campaign) && (term.isEmpty ||
                            [campaign.displayName, campaign.originalPrompt, campaign.businessName ?? "", campaign.offer ?? ""]
                                .contains { $0.localizedStandardContains(term) })
                    }
                    if model.campaigns.isEmpty {
                        AppEmptyState(systemImage: "rectangle.stack",
                                      message: copy("Your campaigns and saved ads will appear here.", "ستظهر حملاتك وإعلاناتك المحفوظة هنا."),
                                      actionTitle: copy("Create an ad", "أنشئ إعلاناً")) {
                            model.startAssistant(with: copy("I’d like to create an advertisement.", "أريد إنشاء إعلان."))
                        }
                    } else if results.isEmpty {
                        AppEmptyState(systemImage: "magnifyingglass",
                                      message: copy("No matching ads.", "لا توجد إعلانات مطابقة."),
                                      actionTitle: copy("Show all ads", "عرض كل الإعلانات")) {
                            query = ""
                            filter = .all
                        }
                    } else {
                        let artwork = results.filter { !$0.creatives.isEmpty }
                        let withoutArtwork = results.filter { $0.creatives.isEmpty }
                        if !artwork.isEmpty {
                            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: AppSpacing.sm, alignment: .top),
                                                     count: typeSize.isAccessibilitySize ? 1 : 2), spacing: AppSpacing.lg) {
                                ForEach(artwork) { campaign in
                                    VStack(alignment: .leading, spacing: AppSpacing.sm) {
                                        openCampaign(campaign) { CampaignTile(campaign: campaign) }
                                        if let image = campaign.creatives.first(where: { $0.kind == "image" }) {
                                            VideoAction(campaign: campaign, source: image.id)
                                        }
                                    }
                                }
                            }
                        }
                        if !withoutArtwork.isEmpty {
                            VStack(alignment: .leading, spacing: AppSpacing.xxs) {
                                if !artwork.isEmpty {
                                    StudioRule()
                                    StudioSectionHeading(copy("Without artwork", "من دون تصميم"))
                                }
                                ForEach(withoutArtwork) { campaign in
                                    openCampaign(campaign) {
                                        WorkspaceRow(icon: "doc.text", title: campaign.displayName,
                                                     detail: campaign.stage(language: model.language), showsDisclosure: true)
                                    }
                                }
                            }
                        }
                    }
                }
                .padding(.horizontal, AppSpacing.lg)
                .padding(.bottom, AppSpacing.lg)
                .frame(maxWidth: 760)
                .frame(maxWidth: .infinity)
            }
            .background(AppColor.background)
            .navigationTitle(copy("My Ads", "إعلاناتي"))
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always),
                        prompt: copy("Search ads or stores", "ابحث في الإعلانات والمتاجر"))
            .scrollDismissesKeyboard(.interactively)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { VideoAction(library: true) }
                ToolbarItem(placement: .topBarTrailing) {
                    NavigationLink {
                        AdsPerformanceView()
                    } label: {
                        Image(systemName: "chart.bar.xaxis")
                    }
                    .accessibilityLabel(copy("Performance", "الأداء"))
                }
            }
            .refreshable { await model.refreshLists() }
            .task(id: model.tab) { if model.tab == 1 { await model.refreshLists() } }
        }
    }

    private func openCampaign<LabelContent: View>(_ campaign: Campaign, @ViewBuilder label: () -> LabelContent) -> some View {
        Button { Task { await model.openCampaign(campaign.id) } } label: { label() }
            .buttonStyle(.plain)
            .disabled(model.busy)
    }

    @ViewBuilder
    private var galleryFilter: some View {
        if typeSize.isAccessibilitySize {
            Picker(copy("Filter ads", "تصفية الإعلانات"), selection: $filter) {
                ForEach(Filter.allCases, id: \.self) { Text($0.label(model.language)).tag($0) }
            }
            .pickerStyle(.menu)
        } else {
            HStack(spacing: AppSpacing.md) {
                ForEach(Filter.allCases, id: \.self) { option in
                    Button {
                        filter = option
                    } label: {
                        Text(option.label(model.language))
                            .appFont(.fieldLabel, weight: filter == option ? .semibold : .medium)
                            .foregroundStyle(filter == option ? AppColor.foreground : AppColor.mutedForeground)
                            .frame(minHeight: 44)
                            .overlay(alignment: .bottom) {
                                if filter == option { AppColor.primary.frame(height: 2) }
                            }
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(filter == option ? .isSelected : [])
                }
                Spacer(minLength: 0)
            }
            .background(alignment: .bottom) { StudioRule() }
        }
    }

    private func copy(_ en: String, _ ar: String) -> String { Copy.text(en, ar, language: model.language) }
}

extension Campaign {
    func stage(language: String) -> String {
        func copy(_ en: String, _ ar: String) -> String { Copy.text(en, ar, language: language) }
        if publications.contains(where: { $0.status == "published" }) { return copy("Published", "منشور") }
        if creatives.first?.previewApproved == true { return copy("Approved", "معتمد") }
        if generationStatus == "review_required" { return copy("Review needed", "بانتظار المراجعة") }
        if generationStatus == "generating" { return copy("In progress", "قيد العمل") }
        if generationStatus == "failed" { return copy("Needs attention", "يتطلب المتابعة") }
        if status == "brief_ready" { return copy("Brief ready", "الموجز جاهز") }
        if !creatives.isEmpty { return copy("Ready", "جاهز") }
        return status == "confirmed" ? copy("Brief approved", "الموجز معتمد") : copy("Draft", "مسودة")
    }
}

struct CampaignTile: View {
    @EnvironmentObject private var model: AppModel
    let campaign: Campaign

    var body: some View {
        VStack(alignment: .leading, spacing: AppSpacing.xs) {
            CampaignThumbnail(creative: campaign.creatives.first(where: { $0.kind == "image" }) ?? campaign.creatives.first)
                .clipShape(RoundedRectangle(cornerRadius: AppRadius.field))
            Text(campaign.displayName).appFont(.fieldLabel).foregroundStyle(AppColor.foreground)
                .lineLimit(2).fixedSize(horizontal: false, vertical: true)
            StudioStatus(title: campaign.stage(language: model.language),
                         emphasized: campaign.generationStatus == "review_required")
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .accessibilityElement(children: .combine)
    }
}

private struct CampaignThumbnail: View {
    @EnvironmentObject private var model: AppModel
    var creative: Creative?
    @State private var image: UIImage?
    @State private var failed = false
    @State private var retry = 0

    var body: some View {
        Color.clear.aspectRatio(4 / 5, contentMode: .fit)
            .overlay {
                if let image {
                    GeometryReader { frame in
                        Image(uiImage: image).resizable().scaledToFit()
                            .frame(width: frame.size.width, height: frame.size.height)
                    }
                } else if failed {
                    VStack(spacing: AppSpacing.xs) {
                        Text(Copy.text("Image could not be loaded", "تعذر تحميل الصورة", language: model.language))
                            .appFont(.caption)
                            .foregroundStyle(AppColor.destructive)
                            .multilineTextAlignment(.center)
                        Button(Copy.text("Retry image", "أعد تحميل الصورة", language: model.language)) { retry += 1 }
                            .appFont(.caption)
                    }
                    .padding(AppSpacing.sm)
                } else if creative?.kind == "image" {
                    AppSkeleton(rows: 1)
                } else {
                    AppColor.muted.overlay {
                        Image(systemName: creative?.kind == "video" ? "play.rectangle" : "photo")
                            .font(.title2.weight(.light)).foregroundStyle(AppColor.mutedForeground)
                    }
                }
            }
            .background(AppColor.card)
            .clipped()
            .accessibilityElement(children: .combine)
            .task(id: "\(creative?.id ?? "")-\(retry)") {
                image = nil
                failed = false
                guard let creative, creative.kind == "image" else { return }
                do {
                    let data = try await model.creativeData(creative.id)
                    guard !Task.isCancelled else { return }
                    guard let source = CGImageSourceCreateWithData(data as CFData, nil),
                          let thumbnail = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                            kCGImageSourceCreateThumbnailFromImageAlways: true,
                            kCGImageSourceCreateThumbnailWithTransform: true,
                            kCGImageSourceThumbnailMaxPixelSize: 600,
                          ] as CFDictionary)
                    else { failed = true; return }
                    image = UIImage(cgImage: thumbnail)
                } catch is CancellationError {
                    return
                } catch {
                    guard !Task.isCancelled else { return }
                    failed = true
                }
            }
    }
}

private struct AdsPerformanceView: View {
    @EnvironmentObject private var model: AppModel

    private func copy(_ en: String, _ ar: String) -> String {
        Copy.text(en, ar, language: model.language)
    }

    var body: some View {
            Group {
                if model.adsLoading && model.customerAds.isEmpty {
                    AppSkeleton()
                        .padding(AppSpacing.lg)
                } else if model.customerAds.isEmpty {
                    VStack(spacing: AppSpacing.md) {
                        if let adsError = model.adsError, !adsError.isEmpty {
                            Text(adsError)
                                .appFont(.caption)
                                .foregroundStyle(AppColor.destructive)
                                .multilineTextAlignment(.center)
                            AppButton(copy("Try again", "حاول مجدداً"), role: .outline, isEnabled: !model.adsLoading) {
                                Task { await model.openAdsDashboard() }
                            }
                        } else {
                            AppEmptyState(
                                systemImage: "chart.bar",
                                message: copy(
                                    "No ads yet. Create one from Home. Performance appears here after your ad is published.",
                                    "لا إعلانات بعد. أنشئ إعلاناً من الرئيسية. يظهر الأداء هنا بعد نشر الإعلان."
                                )
                            )
                        }
                    }
                    .padding(AppSpacing.lg)
                } else {
                    ScrollView {
                        VStack(alignment: .leading, spacing: AppSpacing.lg) {
                            Text(copy(
                                "These numbers are from your ads published on @adpilot.ae. If Instagram did not measure a number, it stays unavailable.",
                                "هذه الأرقام من إعلاناتك المنشورة على @adpilot.ae. إذا لم يقس إنستغرام رقماً، يبقى غير متاح."
                            ))
                            .appFont(.secondary)
                            .foregroundStyle(AppColor.mutedForeground)
                            if model.customerAds.contains(where: { $0.clicksNote == "instagram_does_not_report_caption_username_taps" }) {
                                Text(copy(
                                    "Clicks are taps on your username in the caption. Instagram does not report that count, so clicks stay unavailable.",
                                    "النقرات هي الضغط على اسم المستخدم في التعليق. إنستغرام لا يُبلغ عن هذا العدد، لذلك تبقى النقرات غير متاحة."
                                ))
                                .appFont(.secondary)
                                .foregroundStyle(AppColor.mutedForeground)
                            }
                            if model.adsRefreshSkipped {
                                Text(copy(
                                    "Performance was not updated just now. The numbers shown are the last ones Instagram measured.",
                                    "لم يُحدَّث الأداء الآن. الأرقام المعروضة هي آخر ما قاسه إنستغرام."
                                ))
                                .appFont(.caption)
                                .foregroundStyle(AppColor.mutedForeground)
                            } else if model.adsRefreshLimited {
                                Text(copy(
                                    "Some published ads were not updated just now. Pull to update the rest. Shown numbers are the last measured ones.",
                                    "لم تُحدَّث بعض الإعلانات المنشورة الآن. اسحب لتحديث الباقي. الأرقام المعروضة هي آخر ما تم قياسه."
                                ))
                                .appFont(.caption)
                                .foregroundStyle(AppColor.mutedForeground)
                            }
                            if let adsError = model.adsError, !adsError.isEmpty {
                                Text(adsError)
                                    .appFont(.caption)
                                    .foregroundStyle(AppColor.destructive)
                            }
                            ForEach(model.customerAds) { ad in
                                adCard(ad)
                            }
                        }
                        .padding(AppSpacing.lg)
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(AppColor.background)
            .navigationTitle(copy("Performance", "الأداء"))
            .refreshable { await model.loadAds(refresh: true) }
            .task { await model.openAdsDashboard() }
    }

    private func adCard(_ ad: CustomerAd) -> some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            VStack(alignment: .leading, spacing: AppSpacing.xs) {
                Text(ad.title)
                    .appFont(.section)
                    .foregroundStyle(AppColor.foreground)
                Text(place(ad))
                    .appFont(.caption)
                    .foregroundStyle(AppColor.mutedForeground)
                HStack(spacing: AppSpacing.xs) {
                    AppBadge(title: statusTitle(ad.status), tone: ad.status == "published" ? .positive : .neutral)
                    AppBadge(title: formatTitle(ad.format), tone: .accent)
                }
            }
            VStack(alignment: .leading, spacing: AppSpacing.xs) {
                dateRow(copy("Created", "أُنشئ"), ad.dates.createdAt)
                dateRow(copy("Requested", "طُلب"), ad.dates.requestedAt)
                dateRow(copy("Approved", "وُوفق"), ad.dates.approvedAt)
                dateRow(copy("Published", "نُشر"), ad.dates.publishedAt)
            }
            LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], alignment: .leading, spacing: AppSpacing.sm) {
                metricCell(copy("Views", "المشاهدات"), ad.metrics.views)
                metricCell(
                    copy("Clicks", "النقرات"),
                    ad.metrics.clicks,
                    detail: ad.clicksNote == "instagram_does_not_report_caption_username_taps"
                        ? copy("Username in the caption", "اسم المستخدم في التعليق")
                        : nil
                )
                metricCell(copy("Reach", "الوصول"), ad.metrics.reach)
                metricCell(copy("Saves", "الحفظ"), ad.metrics.saves)
                metricCell(copy("Shares", "المشاركات"), ad.metrics.shares)
                metricCell(copy("Likes", "الإعجابات"), ad.metrics.likes)
                metricCell(copy("Comments", "التعليقات"), ad.metrics.comments)
                metricCell(copy("Impressions", "مرات الظهور"), ad.metrics.impressions)
            }
            if let note = ad.metricsNote, !note.isEmpty {
                Text(note)
                    .appFont(.caption)
                    .foregroundStyle(AppColor.mutedForeground)
            }
            if let url = instagramURL(ad.instagramPost) {
                Link(destination: url) {
                    Label(copy("View Instagram post", "عرض منشور إنستغرام"), systemImage: "arrow.up.right")
                        .appFont(.secondary)
                }
                .accessibilityHint(copy("Opens the published post on Instagram.", "يفتح المنشور المنشور على إنستغرام."))
            } else {
                Text(copy("Instagram post unavailable", "منشور إنستغرام غير متاح"))
                    .appFont(.caption)
                    .foregroundStyle(AppColor.mutedForeground)
            }
            AppButton(copy("Open ad", "فتح الإعلان"), role: .outline, isEnabled: !model.busy) {
                Task { await model.openCampaign(ad.campaignId) }
            }
        }
        .padding(AppSpacing.md)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(AppColor.card)
        .clipShape(RoundedRectangle(cornerRadius: AppRadius.card, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: AppRadius.card, style: .continuous)
                .stroke(AppColor.border, lineWidth: 1)
        )
    }

    private func place(_ ad: CustomerAd) -> String {
        if ad.workspace == "personal" {
            return copy("Personal", "شخصي")
        }
        let name = ad.businessName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if name.isEmpty { return copy("Business unavailable", "العمل غير متاح") }
        return name
    }

    private func dateRow(_ label: String, _ iso: String?) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label)
                .appFont(.caption)
                .foregroundStyle(AppColor.mutedForeground)
            Spacer(minLength: AppSpacing.sm)
            Text(dateText(iso))
                .appFont(.caption)
                .foregroundStyle(AppColor.foreground)
                .multilineTextAlignment(.trailing)
        }
        .accessibilityElement(children: .combine)
    }

    private func metricCell(_ label: String, _ metric: MeasuredMetric, detail: String? = nil) -> some View {
        VStack(alignment: .leading, spacing: AppSpacing.xxs) {
            Text(label)
                .appFont(.caption)
                .foregroundStyle(AppColor.mutedForeground)
            if let detail {
                Text(detail)
                    .appFont(.caption)
                    .foregroundStyle(AppColor.mutedForeground)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Text(metricText(metric))
                .appFont(.section)
                .foregroundStyle(metric.count == nil ? AppColor.mutedForeground : AppColor.foreground)
                .minimumScaleFactor(0.7)
                .lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(AppSpacing.sm)
        .background(AppColor.background)
        .clipShape(RoundedRectangle(cornerRadius: AppRadius.button, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    private func metricText(_ metric: MeasuredMetric) -> String {
        guard let count = metric.count else { return copy("Unavailable", "غير متاح") }
        return Self.counts.string(from: NSNumber(value: count)) ?? String(count)
    }

    private func dateText(_ iso: String?) -> String {
        guard let iso, let date = parsedDate(iso) else { return copy("Unavailable", "غير متاح") }
        return Self.dates.string(from: date)
    }

    private func parsedDate(_ iso: String) -> Date? {
        if let date = Self.fractional.date(from: iso) { return date }
        return Self.basic.date(from: iso)
    }

    private func instagramURL(_ value: String?) -> URL? {
        guard let value, let url = URL(string: value) else { return nil }
        guard url.scheme?.lowercased() == "https" else { return nil }
        let host = url.host?.lowercased() ?? ""
        guard host == "instagram.com" || host == "www.instagram.com" else { return nil }
        return url
    }

    private func formatTitle(_ format: String?) -> String {
        switch format {
        case "photo": return copy("Photo", "صورة")
        case "reel": return copy("Reel", "ريل")
        default: return copy("Format unavailable", "الصيغة غير متاحة")
        }
    }

    private func statusTitle(_ status: String) -> String {
        switch status {
        case "published": return copy("Published", "منشور")
        case "pending_admin": return copy("In agency review", "قيد مراجعة الوكالة")
        case "authorized": return copy("Authorized", "مفوّض")
        case "publishing": return copy("Publishing", "قيد النشر")
        case "failed": return copy("Publishing failed", "فشل النشر")
        case "withdrawn": return copy("Withdrawn", "مسحوب")
        case "declined": return copy("Not authorized", "غير مفوّض")
        case "drafting": return copy("Draft", "مسودة")
        case "brief_ready": return copy("Brief ready", "الملخص جاهز")
        case "confirmed": return copy("Confirmed", "مؤكد")
        default: return copy("Status unavailable", "الحالة غير متاحة")
        }
    }

    private static let counts: NumberFormatter = {
        let formatter = NumberFormatter()
        formatter.numberStyle = .decimal
        formatter.maximumFractionDigits = 0
        return formatter
    }()

    private static let dates: DateFormatter = {
        let formatter = DateFormatter()
        formatter.dateStyle = .medium
        formatter.timeStyle = .short
        return formatter
    }()

    private static let fractional: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    private static let basic = ISO8601DateFormatter()
}
