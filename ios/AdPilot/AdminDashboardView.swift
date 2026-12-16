import SwiftUI

struct AdminDashboardView: View {
    @EnvironmentObject private var model: AppModel
    @State private var section = AdminSection.overview
    @State private var captions: [String: String] = [:]
    @State private var reviewItem: QueueItem?
    @State private var expandedAd: String?

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                Picker(copy("Section", "القسم"), selection: $section) {
                    ForEach(AdminSection.allCases) { item in
                        Text(item.title(model.language)).tag(item)
                    }
                }
                .pickerStyle(.menu)
                .padding(.horizontal, AppSpacing.lg)
                .padding(.top, AppSpacing.sm)
                ScrollView {
                    VStack(alignment: .leading, spacing: AppSpacing.lg) {
                        switch section {
                        case .overview: overview
                        case .queue: queue(model.queue.filter { $0.permalink == nil && $0.status != "published" && $0.status != "withdrawn" })
                        case .scheduled: queue(model.queue.filter { $0.status == "scheduled" })
                        case .history: history
                        case .customers: customers
                        case .ads: ads
                        case .promotions: promotions
                        case .instagram: instagram
                        }
                    }
                    .padding(AppSpacing.lg)
                }
            }
            .background(AppColor.background)
            .navigationTitle(copy("Admin", "الإدارة"))
            .task { await model.loadAdminDashboard() }
            .refreshable { await model.loadAdminDashboard() }
            .sheet(item: $reviewItem) { item in
                publicationReview(item)
            }
        }
    }

    private var overview: some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            Text(copy("Requests stay on this device until you approve a live post.", "تبقى الطلبات هنا حتى توافق على نشر مباشر."))
                .appFont(.caption)
                .foregroundStyle(AppColor.mutedForeground)
            LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: AppSpacing.sm) {
                metric(copy("Customers", "العملاء"), model.adminOverview?.counts.customers ?? 0)
                metric(copy("Advertisements", "الإعلانات"), model.adminOverview?.counts.campaigns ?? 0)
                metric(copy("Pending", "بانتظار"), model.adminOverview?.counts.pendingPublications ?? 0)
                metric(copy("Promotions", "الترويج"), model.adminOverview?.counts.promotionRequests ?? 0)
            }
        }
    }

    private func queue(_ items: [QueueItem]) -> some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            if items.isEmpty {
                AppEmptyState(systemImage: "tray", message: copy("Nothing is waiting in this section.", "لا يوجد شيء في هذا القسم."))
            }
            ForEach(items) { item in
                publicationCard(item)
            }
        }
    }

    private func publicationCard(_ item: QueueItem) -> some View {
        VStack(alignment: .leading, spacing: AppSpacing.sm) {
            if item.kind == "image" {
                CreativeImage(id: item.creativeId, name: item.businessName, allowsSharing: false, maximumHeight: 180)
            }
            HStack {
                Text(item.productName?.isEmpty == false ? (item.productName ?? item.businessName) : item.businessName)
                    .appFont(.section)
                Spacer()
                let label = statusLabel(item)
                AppBadge(title: label.title, tone: label.tone)
            }
            Text("\(item.customerName) · \(item.customerEmail)")
                .appFont(.caption)
                .foregroundStyle(AppColor.mutedForeground)
            Text(copy("Destination", "الوجهة") + " · @" + (item.destinationUsername ?? "adpilot.ae").replacingOccurrences(of: "@", with: ""))
                .appFont(.caption)
                .foregroundStyle(AppColor.mutedForeground)
            if let when = item.scheduledFor, !when.isEmpty {
                Text(copy("Scheduled", "مجدول") + " · " + when + (item.scheduleZone.map { " · \($0)" } ?? ""))
                    .appFont(.caption)
                    .foregroundStyle(AppColor.mutedForeground)
            }
            if item.verifiedPublication {
                Text(item.permalink ?? "")
                    .appFont(.caption)
                    .foregroundStyle(AppColor.primary)
                    .textSelection(.enabled)
            } else if item.status == "published" {
                Text(copy("Unconfirmed. Instagram did not return a permalink.", "غير مؤكد. إنستغرام لم يُرجع رابطاً."))
                    .appFont(.caption)
                    .foregroundStyle(AppColor.destructive)
            } else if item.status == "scheduled" {
                AppButton(copy("Approve schedule", "اعتماد الجدولة"), size: .medium, isEnabled: !model.busy) {
                    Task { await model.reviewPublication(item.id, action: "approve_schedule") }
                }
                AppButton(copy("Reject", "رفض"), role: .destructive, size: .medium, isEnabled: !model.busy) {
                    Task { await model.reviewPublication(item.id, action: "decline") }
                }
            } else if item.status == "authorized" {
                AppButton(copy("Review and confirm", "مراجعة وتأكيد"), size: .medium, isEnabled: !model.busy) {
                    reviewItem = item
                }
            } else if item.status != "publishing" {
                TextField(copy("Caption", "التعليق"), text: captionBinding(item), axis: .vertical)
                    .textFieldStyle(.roundedBorder)
                    .lineLimit(3...6)
                HStack {
                    AppButton(copy("Save caption", "حفظ التعليق"), role: .outline, size: .medium, isEnabled: !model.busy) {
                        Task { await model.reviewPublication(item.id, action: "caption", caption: captions[item.id] ?? item.caption) }
                    }
                    AppButton(copy("Approve", "اعتماد"), size: .medium, isEnabled: !model.busy) {
                        Task { await model.reviewPublication(item.id, action: "authorize", caption: captions[item.id] ?? item.caption) }
                    }
                }
                AppButton(copy("Reject", "رفض"), role: .destructive, size: .medium, isEnabled: !model.busy) {
                    Task { await model.reviewPublication(item.id, action: "decline") }
                }
            }
            if let insights = item.insights {
                Text(performance(insights))
                    .appFont(.caption)
                    .foregroundStyle(AppColor.mutedForeground)
            }
            Button(copy("Open preview", "افتح المعاينة")) { reviewItem = item }
                .appFont(.caption)
        }
        .padding(AppSpacing.md)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(AppColor.card)
        .clipShape(RoundedRectangle(cornerRadius: AppRadius.card, style: .continuous))
    }

    private var history: some View {
        queue(model.queue.filter(\.verifiedPublication))
    }

    private var customers: some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            SpendingEditor(customerID: nil)
            ForEach(model.adminCustomers) { customer in
                VStack(alignment: .leading, spacing: AppSpacing.sm) {
                    Text(customer.name).appFont(.section)
                    Text(customer.email).appFont(.caption).foregroundStyle(AppColor.mutedForeground)
                    if customer.isAdmin {
                        AppBadge(title: copy("Administrator", "مسؤول"), tone: .accent)
                    }
                    SpendingEditor(customerID: customer.id)
                }
                .padding(AppSpacing.md)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(AppColor.card)
                .clipShape(RoundedRectangle(cornerRadius: AppRadius.card, style: .continuous))
            }
        }
    }

    private var ads: some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            ForEach(model.adminCampaigns) { campaign in
                VStack(alignment: .leading, spacing: AppSpacing.sm) {
                    if let creativeId = campaign.creativeId {
                        CreativeImage(id: creativeId, name: campaign.businessName, allowsSharing: false, maximumHeight: expandedAd == campaign.id ? nil : 180)
                        Button(expandedAd == campaign.id
                               ? copy("Show thumbnail", "عرض المصغّر")
                               : copy("Full size", "الحجم الكامل")) {
                            expandedAd = expandedAd == campaign.id ? nil : campaign.id
                        }
                        .appFont(.caption)
                    }
                    Text(campaign.productName?.isEmpty == false ? (campaign.productName ?? campaign.businessName) : campaign.businessName)
                        .appFont(.section)
                    Text("\(campaign.businessName) · \(campaign.customerEmail)")
                        .appFont(.caption)
                        .foregroundStyle(AppColor.mutedForeground)
                    AppBadge(title: campaign.status.replacingOccurrences(of: "_", with: " "), tone: .neutral)
                }
                .padding(AppSpacing.md)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(AppColor.card)
                .clipShape(RoundedRectangle(cornerRadius: AppRadius.card, style: .continuous))
            }
        }
    }

    private var promotions: some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            if model.adminPromotions.isEmpty {
                AppEmptyState(systemImage: "megaphone", message: copy("No paid promotion requests.", "لا طلبات ترويج مدفوعة."))
            }
            ForEach(model.adminPromotions) { item in
                VStack(alignment: .leading, spacing: AppSpacing.sm) {
                    Text(item.productName?.isEmpty == false ? (item.productName ?? item.businessName) : item.businessName)
                        .appFont(.section)
                    Text("\(item.businessName) · \(item.customerEmail)")
                        .appFont(.caption)
                        .foregroundStyle(AppColor.mutedForeground)
                    Text("\(item.objective) · \(item.geo) · \(item.durationDays) " + copy("days", "أيام"))
                        .appFont(.secondary)
                    Text("\(item.budgetCurrency) \(item.budgetAmount, specifier: "%.2f") · \(item.budgetMode)")
                        .appFont(.secondary)
                    AppBadge(title: item.status.replacingOccurrences(of: "_", with: " "), tone: item.metaCampaignId == nil ? .neutral : .accent)
                    if item.metaCampaignId == nil && item.status == "awaiting_payment" {
                        AppButton(copy("Approve promotion", "اعتماد الترويج"), size: .medium, isEnabled: !model.busy) {
                            Task { await model.reviewPromotion(item.id, action: "approve") }
                        }
                    }
                    if item.metaCampaignId == nil && item.status != "cancelled" {
                        AppButton(copy("Cancel request", "إلغاء الطلب"), role: .destructive, size: .medium, isEnabled: !model.busy) {
                            Task { await model.cancelPromotion(item.id) }
                        }
                    }
                    Text(copy("Cancelling does not create a Meta campaign or spend the advertising budget.", "الإلغاء لا ينشئ حملة ميتا ولا ينفق ميزانية الإعلان."))
                        .appFont(.caption)
                        .foregroundStyle(AppColor.mutedForeground)
                }
                .padding(AppSpacing.md)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(AppColor.card)
                .clipShape(RoundedRectangle(cornerRadius: AppRadius.card, style: .continuous))
            }
        }
    }

    private var instagram: some View {
        let ig = model.agencyInstagram
        let handle = (ig?.username ?? ig?.targetUsername ?? "adpilot.ae").replacingOccurrences(of: "@", with: "")
        return VStack(alignment: .leading, spacing: AppSpacing.sm) {
            Text("@\(handle)").appFont(.screenTitle)
            Text(ig?.status == "connected"
                 ? copy("Connected. Credentials stay on the server.", "متصل. تبقى بيانات الاعتماد على الخادم.")
                 : copy("Not connected in this response.", "غير متصل في هذا الرد."))
                .appFont(.secondary)
                .foregroundStyle(ig?.status == "connected" ? AppColor.primary : AppColor.mutedForeground)
            if let id = ig?.igUserId, !id.isEmpty {
                Text(copy("Account id", "معرّف الحساب") + " · " + id)
                    .appFont(.caption)
                    .foregroundStyle(AppColor.mutedForeground)
            }
            if let permissions = ig?.permissions, !permissions.isEmpty {
                Text(permissions.joined(separator: ", "))
                    .appFont(.caption)
                    .foregroundStyle(AppColor.mutedForeground)
            }
        }
        .padding(AppSpacing.md)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(AppColor.card)
        .clipShape(RoundedRectangle(cornerRadius: AppRadius.card, style: .continuous))
    }

    private func metric(_ title: String, _ value: Int) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).appFont(.caption).foregroundStyle(AppColor.mutedForeground)
            Text("\(value)").appFont(.screenTitle)
        }
        .padding(AppSpacing.md)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(AppColor.card)
        .clipShape(RoundedRectangle(cornerRadius: AppRadius.card, style: .continuous))
    }

    private func publicationReview(_ item: QueueItem) -> some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: AppSpacing.md) {
                    let label = statusLabel(item)
                    AppBadge(title: label.title, tone: label.tone)
                    Text("@adpilot.ae")
                        .appFont(.caption)
                        .foregroundStyle(AppColor.mutedForeground)
                    if item.kind == "image" {
                        CreativeImage(id: item.creativeId, name: item.businessName, allowsSharing: false)
                    }
                    Text(copy("Caption", "التعليق")).appFont(.section)
                    TextField(copy("Caption", "التعليق"), text: captionBinding(item), axis: .vertical)
                        .textFieldStyle(.roundedBorder)
                        .lineLimit(4...10)
                    if item.verifiedPublication {
                        Text(item.permalink ?? "")
                            .appFont(.caption)
                            .textSelection(.enabled)
                    } else if item.status == "authorized" {
                        AppButton(copy("Confirm publication", "تأكيد النشر"), isEnabled: !model.busy) {
                            let caption = captions[item.id] ?? item.caption
                            Task { await model.confirmOfficialIntake(creativeId: item.creativeId, caption: caption) }
                        }
                    }
                }
                .padding(AppSpacing.lg)
            }
            .background(AppColor.background)
            .navigationTitle(copy("Review", "مراجعة"))
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(copy("Close", "إغلاق")) { reviewItem = nil }
                }
            }
        }
    }

    private func statusLabel(_ item: QueueItem) -> (title: String, tone: AppBadgeTone) {
        switch item.status {
        case "authorized": return (copy("Approved", "معتمد"), .positive)
        case "scheduled": return (copy("Scheduled", "مجدول"), .accent)
        case "publishing": return (copy("Publishing", "جارٍ النشر"), .neutral)
        case "published":
            return item.verifiedPublication
                ? (copy("Published", "منشور"), .positive)
                : (copy("Unconfirmed", "غير مؤكد"), .neutral)
        case "failed": return (copy("Failed", "فشل"), .neutral)
        default: return (copy("Pending", "بانتظار"), .neutral)
        }
    }

    private func captionBinding(_ item: QueueItem) -> Binding<String> {
        Binding(
            get: { captions[item.id] ?? item.caption },
            set: { captions[item.id] = $0 }
        )
    }

    private func performance(_ insights: PublicationInsights) -> String {
        let parts = [
            insights.views.map { "\($0) " + copy("views", "مشاهدات") },
            insights.reach.map { "\($0) " + copy("reach", "وصول") },
            insights.likes.map { "\($0) " + copy("likes", "إعجاب") },
            insights.comments.map { "\($0) " + copy("comments", "تعليقات") },
        ].compactMap { $0 }
        return parts.isEmpty ? copy("No performance yet.", "لا أداء بعد.") : parts.joined(separator: " · ")
    }

    private func copy(_ en: String, _ ar: String) -> String { Copy.text(en, ar, language: model.language) }
}

private enum AdminSection: String, CaseIterable, Identifiable {
    case overview, queue, scheduled, history, customers, ads, promotions, instagram
    var id: String { rawValue }
    func title(_ language: String) -> String {
        switch self {
        case .overview: return Copy.text("Overview", "نظرة عامة", language: language)
        case .queue: return Copy.text("Queue", "القائمة", language: language)
        case .scheduled: return Copy.text("Scheduled", "المجدول", language: language)
        case .history: return Copy.text("History", "السجل", language: language)
        case .customers: return Copy.text("Customers", "العملاء", language: language)
        case .ads: return Copy.text("Ads", "الإعلانات", language: language)
        case .promotions: return Copy.text("Promotions", "الترويج", language: language)
        case .instagram: return Copy.text("Instagram", "إنستغرام", language: language)
        }
    }
}

private struct SpendingEditor: View {
    @EnvironmentObject private var model: AppModel
    let customerID: String?
    private struct Totals: Decodable {
        var limitUsd: Double?
        var spentUsd, heldUsd: Double
        var remainingUsd: Double?
    }
    private struct Entry: Decodable, Identifiable {
        let id, event, reason, createdAt: String
        let amount: Double
    }
    private struct Pending: Decodable, Identifiable {
        let id, kind: String
        let amount: Double
    }
    private struct Report: Decodable {
        let global: Totals
        let limitUsd, remainingUsd: Double?
        let spentUsd, heldUsd: Double
        let paused: Bool
        let events: [Entry]
        let pending: [Pending]
    }
    @State private var report: Report?
    @State private var amount = ""
    @State private var reason = ""
    @State private var busy = false
    @State private var error = ""
    @State private var expanded = false
    @State private var pending: Pending?
    private func label(_ en:String,_ ar:String) -> String { Copy.text(en,ar,language:model.language) }
    private func usd(_ value: Double?) -> String {
        guard let value else { return "∞" }
        return value.formatted(.currency(code:"USD").precision(.fractionLength(2...6)))
    }

    var body: some View {
        DisclosureGroup(isExpanded: $expanded) {
            VStack(alignment:.leading,spacing:12) {
                if let report {
                    let totals = customerID == nil ? report.global : Totals(limitUsd:report.limitUsd,spentUsd:report.spentUsd,heldUsd:report.heldUsd,remainingUsd:report.remainingUsd)
                    Text(label("Limit ", "السقف ") + usd(totals.limitUsd))
                    Text(label("Spent ", "المصروف ") + usd(totals.spentUsd))
                    Text(label("Held ", "المحجوز ") + usd(totals.heldUsd))
                    Text(label("Remaining ", "المتبقي ") + usd(totals.remainingUsd))
                    TextField(label("Reason for change", "سبب التعديل"),text:$reason)
                    TextField(label("Lifetime limit (USD)", "السقف التراكمي بالدولار"),text:$amount).keyboardType(.decimalPad)
                    Group {
                        Button(label("Set limit","حفظ السقف")) {
                            if let value = try? Double(amount, format:.number) {
                                Task { await update(["limitUsd":value]) }
                            } else { error = label("Enter a valid amount","أدخل مبلغاً صالحاً") }
                        }.disabled(amount.isEmpty)
                        if customerID != nil {
                            Button(report.paused ? label("Resume","استئناف") : label("Pause generation","إيقاف التوليد")) {
                                Task { await update(["paused":!report.paused]) }
                            }
                            ForEach(report.pending) { job in
                                Button(label("Review ","مراجعة ") + job.kind + " " + usd(job.amount) + " · " + job.id) { pending = job }
                            }
                        }
                    }.disabled(busy || reason.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty)
                    DisclosureGroup(label("Recent activity","سجل العمليات")) {
                        ForEach(report.events) { item in
                            Text("\(item.createdAt.prefix(16)) · \(item.event) · \(usd(item.amount)) \(item.reason)").font(.caption)
                        }
                    }
                }
                if busy { ProgressView() }
                if !error.isEmpty { Text(error).foregroundStyle(.red) }
                Button(label("Refresh","تحديث")) { Task { await update() } }.disabled(busy)
            }.textFieldStyle(.roundedBorder).padding(.vertical,8)
        } label: {
            Text(customerID == nil ? label("Global media spending","الإنفاق الإجمالي للوسائط") : label("Manage spending","إدارة الإنفاق"))
        }
        .task(id:expanded) { if expanded { await update() } }
        .alert(item:$pending) { job in
            Alert(title:Text(label("Verified provider billing?","تم التحقق من فاتورة المزوّد؟")),message:Text(job.id),
                  primaryButton:.default(Text(label("Confirm charge","تأكيد الخصم"))) { Task { await update(["jobId":job.id,"charged":true]) } },
                  secondaryButton:.destructive(Text(label("Release hold","تحرير الحجز"))) { Task { await update(["jobId":job.id,"charged":false]) } })
        }
    }

    private func update(_ change:[String:Any]? = nil) async {
        guard !busy else { return }
        busy = true
        error = ""
        defer { busy = false }
        do {
            var body = change
            body?["customerId"] = customerID
            body?["reason"] = reason
            let query = customerID.map { [URLQueryItem(name:"customerId",value:$0)] } ?? []
            report = try await model.api.send(change == nil ? "GET" : "PATCH","/api/admin/spending",body:body,query:query)
            if change != nil { amount = ""; reason = "" }
        } catch { self.error = error.localizedDescription }
    }
}
