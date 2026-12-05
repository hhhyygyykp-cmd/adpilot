import SwiftUI

struct AdsDashboardView: View {
    @EnvironmentObject private var model: AppModel

    private func copy(_ en: String, _ ar: String) -> String {
        Copy.text(en, ar, language: model.language)
    }

    var body: some View {
        NavigationStack {
            Group {
                if model.adsLoading && model.customerAds.isEmpty {
                    VStack(alignment: .leading, spacing: AppSpacing.lg) {
                        adsHeader
                        AppSkeleton()
                    }
                    .padding(AppSpacing.lg)
                } else if model.customerAds.isEmpty {
                    VStack(alignment: .leading, spacing: AppSpacing.lg) {
                        adsHeader
                        if let adsError = model.adsError, !adsError.isEmpty {
                            Text(adsError)
                                .font(AppFont.caption)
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
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                } else {
                    ScrollView {
                        VStack(alignment: .leading, spacing: AppSpacing.lg) {
                            adsHeader
                            Text(copy(
                                "These numbers are from your ads published on @adpilot.ae. If Instagram did not measure a number, it stays unavailable.",
                                "هذه الأرقام من إعلاناتك المنشورة على @adpilot.ae. إذا لم يقس إنستغرام رقماً، يبقى غير متاح."
                            ))
                            .font(AppFont.secondary)
                            .foregroundStyle(AppColor.mutedForeground)
                            if model.customerAds.contains(where: { $0.clicksNote == "instagram_does_not_report_caption_username_taps" }) {
                                Text(copy(
                                    "Clicks are taps on your username in the caption. Instagram does not report that count, so clicks stay unavailable.",
                                    "النقرات هي الضغط على اسم المستخدم في التعليق. إنستغرام لا يُبلغ عن هذا العدد، لذلك تبقى النقرات غير متاحة."
                                ))
                                .font(AppFont.secondary)
                                .foregroundStyle(AppColor.mutedForeground)
                            }
                            if model.adsRefreshSkipped {
                                Text(copy(
                                    "Performance was not updated just now. The numbers shown are the last ones Instagram measured.",
                                    "لم يُحدَّث الأداء الآن. الأرقام المعروضة هي آخر ما قاسه إنستغرام."
                                ))
                                .font(AppFont.caption)
                                .foregroundStyle(AppColor.mutedForeground)
                            } else if model.adsRefreshLimited {
                                Text(copy(
                                    "Some published ads were not updated just now. Pull to update the rest. Shown numbers are the last measured ones.",
                                    "لم تُحدَّث بعض الإعلانات المنشورة الآن. اسحب لتحديث الباقي. الأرقام المعروضة هي آخر ما تم قياسه."
                                ))
                                .font(AppFont.caption)
                                .foregroundStyle(AppColor.mutedForeground)
                            }
                            if let adsError = model.adsError, !adsError.isEmpty {
                                Text(adsError)
                                    .font(AppFont.caption)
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
            .background(Portal.page)
            .toolbar(.hidden, for: .navigationBar)
            .refreshable { await model.loadAds(refresh: true) }
            .task(id: model.tab) {
                guard model.tab == 1 else { return }
                await model.openAdsDashboard()
            }
        }
    }

    private var adsHeader: some View {
        VStack(alignment: .leading, spacing: AppSpacing.sm) {
            PortalWordmark(language: model.language)
            Text(copy("Ads", "الإعلانات"))
                .font(.system(size: 34, weight: .bold))
                .foregroundStyle(Portal.ink)
        }
    }

    private func adCard(_ ad: CustomerAd) -> some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            VStack(alignment: .leading, spacing: AppSpacing.xs) {
                Text(ad.title)
                    .font(.system(size: 22, weight: .bold))
                    .foregroundStyle(Portal.ink)
                Text(place(ad))
                    .font(AppFont.caption)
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
            .padding(AppSpacing.sm)
            .background(Portal.page)
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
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
                    .font(AppFont.caption)
                    .foregroundStyle(AppColor.mutedForeground)
            }
            if let url = instagramURL(ad.instagramPost) {
                Link(destination: url) {
                    Label(copy("View Instagram post", "عرض منشور إنستغرام"), systemImage: "arrow.up.right")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Portal.purple)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .background(Capsule().fill(AppColor.secondary))
                }
                .accessibilityHint(copy("Opens the published post on Instagram.", "يفتح المنشور المنشور على إنستغرام."))
            } else {
                Text(copy("Instagram post unavailable", "منشور إنستغرام غير متاح"))
                    .font(AppFont.caption)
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
        .appShadow(.card)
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
                .font(AppFont.caption)
                .foregroundStyle(AppColor.mutedForeground)
            Spacer(minLength: AppSpacing.sm)
            Text(dateText(iso))
                .font(AppFont.caption)
                .foregroundStyle(AppColor.foreground)
                .multilineTextAlignment(.trailing)
        }
        .accessibilityElement(children: .combine)
    }

    private func metricCell(_ label: String, _ metric: MeasuredMetric, detail: String? = nil) -> some View {
        VStack(alignment: .leading, spacing: AppSpacing.xxs) {
            Text(label)
                .font(AppFont.caption)
                .foregroundStyle(AppColor.mutedForeground)
            if let detail {
                Text(detail)
                    .font(AppFont.caption)
                    .foregroundStyle(AppColor.mutedForeground)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Text(metricText(metric))
                .font(metric.count == nil ? AppFont.secondary.weight(.semibold) : .system(size: 22, weight: .bold))
                .foregroundStyle(metric.count == nil ? AppColor.mutedForeground : Portal.ink)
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
