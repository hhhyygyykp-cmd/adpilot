import SwiftUI

struct AdminDashboardView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var section = AdminSection.overview
    @State private var captions: [String: String] = [:]
    @State private var reviewItem: QueueItem?
    @State private var previewAd: AdminCampaign?
    @State private var jobsRefresh = 0
    @State private var publishIssue: String?

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                Picker(copy("Section", "القسم"), selection: $section) {
                    ForEach(AdminSection.allCases) { item in
                        Text(item.title(model.language)).tag(item)
                    }
                }
                .pickerStyle(.menu)
                .frame(minHeight: 44)
                .padding(.horizontal, AppSpacing.lg)
                .padding(.top, AppSpacing.sm)
                ScrollView {
                    VStack(alignment: .leading, spacing: AppSpacing.lg) {
                        if let issue = model.errorMessage, !issue.isEmpty {
                            AppToast(message: issue) { model.errorMessage = nil }
                        }
                        let queueSection = [AdminSection.queue, .scheduled, .history, .instagram].contains(section)
                        if section == .jobs {
                            GenerationJobsView().id(jobsRefresh)
                        } else if model.adminLoading {
                            AppSkeleton()
                        } else if (queueSection ? model.queueLoadFailed : model.adminLoadFailed) {
                            AppEmptyState(systemImage: "arrow.clockwise", message: copy("Couldn’t refresh this section.", "تعذّر تحديث هذا القسم."),
                                          actionTitle: copy("Try again", "حاول مجددًا")) { Task { await model.loadAdminDashboard() } }
                        } else {
                            switch section {
                            case .overview: overview
                            case .queue: queue(model.queue.filter { $0.permalink == nil && $0.status != "published" && $0.status != "withdrawn" })
                            case .scheduled: queue(model.queue.filter { $0.status == "scheduled" })
                            case .history: history
                            case .customers: customers
                            case .ads: ads
                            case .jobs: EmptyView()
                            case .promotions: promotions
                            case .instagram: instagram
                            }
                        }
                    }
                    .padding(AppSpacing.lg)
                }
            }
            .background(AppColor.background)
            .navigationTitle(copy("Admin", "الإدارة"))
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button(copy("Done", "تم")) { dismiss() }.disabled(model.busy)
                }
            }
            .task { await model.loadAdminDashboard() }
            .refreshable {
                if section == .jobs { jobsRefresh += 1 }
                else { await model.loadAdminDashboard() }
            }
            .fullScreenCover(item: $previewAd) { campaign in
                if let id = campaign.creativeId { AdminImagePreview(creativeID: id) }
            }
            .sheet(item: $reviewItem) { item in
                publicationReview(item)
            }
        }
    }

    private var overview: some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            Text(copy("Approval saves the decision. Confirm publication to post on Instagram and in AD Pilot.", "الاعتماد يحفظ قرارك. أكّد النشر لعرض الإعلان على إنستغرام وداخل AD Pilot."))
                .appFont(.caption)
                .foregroundStyle(AppColor.mutedForeground)
            if let counts = model.adminOverview?.counts {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: typeSize.isAccessibilitySize ? 1 : 2), spacing: AppSpacing.sm) {
                    metric(copy("Customers", "العملاء"), counts.customers)
                    metric(copy("Advertisements", "الإعلانات"), counts.campaigns)
                    metric(copy("Pending", "بانتظار"), counts.pendingPublications)
                    metric(copy("Promotions", "الترويج"), counts.promotionRequests)
                }
            } else if !model.adminLoadFailed {
                AppSkeleton(rows: 2)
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
            if model.adminCustomers.isEmpty {
                AppEmptyState(systemImage: "person.2", message: copy("No customers yet.", "لا يوجد عملاء بعد."))
            }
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

    private func campaignStatus(_ status: String) -> String {
        switch status {
        case "drafting": return copy("Draft", "مسودة")
        case "brief_ready": return copy("Brief ready", "الموجز جاهز")
        case "confirmed": return copy("Brief approved", "الموجز معتمد")
        default: return status.replacingOccurrences(of: "_", with: " ")
        }
    }

    private var ads: some View {
        LazyVStack(alignment: .leading, spacing: AppSpacing.md) {
            if model.adminCampaigns.isEmpty {
                AppEmptyState(systemImage: "rectangle.stack", message: copy("No ads yet.", "لا توجد إعلانات بعد."))
            }
            ForEach(model.adminCampaigns) { campaign in
                VStack(alignment: .leading, spacing: AppSpacing.sm) {
                    if let creativeId = campaign.creativeId {
                        CreativeImage(id: creativeId, name: campaign.businessName, allowsSharing: false, maximumHeight: 180)
                            .id(creativeId)
                            .onTapGesture { previewAd = campaign }
                        Button(copy("Full size", "الحجم الكامل")) { previewAd = campaign }
                        .appFont(.caption)
                    }
                    Text(campaign.productName?.isEmpty == false ? (campaign.productName ?? campaign.businessName) : campaign.businessName)
                        .appFont(.section)
                    Text("\(campaign.businessName) · \(campaign.customerEmail)")
                        .appFont(.caption)
                        .foregroundStyle(AppColor.mutedForeground)
                    AppBadge(title: campaignStatus(campaign.status), tone: .neutral)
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
            if ig?.canPublish == true {
                Text(copy("Connected for publishing.", "متصل وجاهز للنشر."))
                    .appFont(.secondary).foregroundStyle(AppColor.primary)
            } else {
                instagramSetup
            }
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

    @ViewBuilder
    private var instagramSetup: some View {
        if let ig = model.agencyInstagram, ig.configured && ig.publishingEnabled {
            AppButton(copy("Connect @adpilot.ae", "ربط @adpilot.ae"), isEnabled: !model.busy) {
                Task { await model.connectInstagram() }
            }
        } else {
            Text(copy("Instagram publishing needs server configuration. Your approval is saved. Nothing has been posted.",
                      "يتطلب النشر إعداد اتصال إنستغرام على الخادم. الاعتماد محفوظ ولم يُنشر الإعلان."))
                .appFont(.secondary).foregroundStyle(AppColor.mutedForeground)
        }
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
                    let latest = model.queue.first { $0.id == item.id } ?? item
                    if latest.verifiedPublication {
                        Text(latest.permalink ?? "")
                            .appFont(.caption)
                            .textSelection(.enabled)
                    } else if latest.status == "authorized" && latest.adminAuthorized && latest.customerApprovedAt != nil {
                        if model.agencyInstagram?.canPublish == true {
                            AppButton(copy("Publish on Instagram and in AD Pilot", "نشر على إنستغرام وداخل AD Pilot"),
                                      isEnabled: !model.busy && publishIssue == nil) {
                                let caption = captions[item.id] ?? item.caption
                                Task {
                                    publishIssue = await model.publishApproved(item.id, caption: caption)
                                    if publishIssue == nil { reviewItem = nil }
                                }
                            }
                        } else {
                            instagramSetup
                        }
                    }
                    if let publishIssue {
                        Text(publishIssue).appFont(.caption).foregroundStyle(AppColor.destructive)
                    }
                }
                .padding(AppSpacing.lg)
            }
            .background(AppColor.background)
            .navigationTitle(copy("Review", "مراجعة"))
            .onAppear { publishIssue = nil }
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
    case overview, queue, scheduled, history, customers, ads, jobs, promotions, instagram
    var id: String { rawValue }
    func title(_ language: String) -> String {
        switch self {
        case .overview: return Copy.text("Overview", "نظرة عامة", language: language)
        case .queue: return Copy.text("Queue", "القائمة", language: language)
        case .scheduled: return Copy.text("Scheduled", "المجدول", language: language)
        case .history: return Copy.text("History", "السجل", language: language)
        case .customers: return Copy.text("Customers", "العملاء", language: language)
        case .jobs: return Copy.text("Generation jobs", "مهام التوليد", language: language)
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
        var paused: Bool? = nil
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
        let adminExempt: Bool?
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
                    let showBalance = customerID != nil && report.adminExempt != true
                    if customerID == nil {
                        Text(label("No shared spending limit","بدون سقف إنفاق مشترك"))
                    } else if report.adminExempt == true {
                        Text(label("Admin · No balance deducted","مدير · بدون خصم من الرصيد"))
                    }
                    Text(label("Spent ", "المصروف ") + usd(totals.spentUsd))
                    Text(label("Held ", "المحجوز ") + usd(totals.heldUsd))
                    if report.global.paused == true {
                        Text(label("Paid generation paused for everyone","التوليد المدفوع متوقف للجميع")).foregroundStyle(AppColor.destructive)
                    }
                    if showBalance {
                        Text(label("Limit ", "السقف ") + usd(totals.limitUsd))
                        Text(label("Remaining ", "المتبقي ") + usd(totals.remainingUsd))
                    }
                    TextField(label("Reason for change", "سبب التعديل"),text:$reason)
                    if showBalance {
                        let limit = spendingLimit(amount)
                        TextField(label("Lifetime limit (USD)", "السقف التراكمي بالدولار"),text:$amount).keyboardType(.decimalPad)
                        if !amount.isEmpty && limit == nil {
                            Text(label("Enter 0–999999999 USD with up to 6 decimal places.", "أدخل مبلغاً بين 0 و999999999 بما لا يزيد عن 6 منازل عشرية."))
                                .font(.caption).foregroundStyle(AppColor.destructive)
                        }
                        Button(label("Set limit","حفظ السقف")) {
                            guard let limit else { return }
                            Task { await update(["limitUsd": limit]) }
                        }.disabled(limit == nil || busy || reason.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty)
                    }
                    Group {
                        if customerID == nil, let stopped = report.global.paused {
                            Button(stopped ? label("Resume for everyone","استئناف للجميع") : label("Pause for everyone","إيقاف للجميع")) {
                                Task { await update(["globalPaused":!stopped]) }
                            }
                        }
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

private struct GenerationJobsView: View {
    @EnvironmentObject private var model: AppModel
    private struct Job: Decodable, Identifiable {
        let id, customerEmail, model, kind, status, createdAt: String
        let quotedUsd, actualUsd: Double?
    }
    private struct Page: Decodable {
        let jobs: [Job]
        let next: String?
    }
    @State private var rows: [Job] = []
    @State private var next: String?
    @State private var loading = false
    @State private var failed = false
    @State private var loaded = false
    private func copy(_ en: String, _ ar: String) -> String { Copy.text(en, ar, language: model.language) }
    private func usd(_ amount: Double?) -> String {
        amount?.formatted(.currency(code: "USD").precision(.fractionLength(2...6))) ?? "—"
    }
    private func label(_ value: String) -> String {
        switch value {
        case "queued": return copy("Queued", "في الانتظار")
        case "in_progress": return copy("In progress", "قيد التنفيذ")
        case "completed": return copy("Completed", "مكتملة")
        case "failed": return copy("Failed", "فشلت")
        case "image": return copy("Image", "صورة")
        case "logo": return copy("Logo", "شعار")
        case "video": return copy("Video", "فيديو")
        default: return value
        }
    }

    var body: some View {
        LazyVStack(alignment: .leading, spacing: AppSpacing.md) {
            ForEach(rows) { job in
                VStack(alignment: .leading, spacing: AppSpacing.sm) {
                    Text(job.customerEmail).font(.headline)
                    Text(job.model).font(.caption)
                    Text(label(job.kind) + " · " + label(job.status))
                    LabeledContent(copy("Quoted cost", "السعر المعروض"), value: usd(job.quotedUsd))
                    LabeledContent(copy("Actual cost", "التكلفة الفعلية"), value: usd(job.actualUsd))
                    if let date = try? Date(job.createdAt, strategy: .iso8601.time(includingFractionalSeconds: true)) {
                        Text(date.formatted(date: .abbreviated, time: .shortened)).font(.caption)
                    } else {
                        Text(job.createdAt).font(.caption)
                    }
                }
                .padding(AppSpacing.md)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(AppColor.card, in: RoundedRectangle(cornerRadius: AppRadius.card))
            }
            if loading {
                ProgressView(copy("Loading jobs…", "جارٍ تحميل المهام…"))
            } else if failed {
                Text(copy("Could not load generation jobs.", "تعذّر تحميل مهام التوليد."))
                    .foregroundStyle(AppColor.destructive)
                Button(copy("Retry", "إعادة المحاولة")) { Task { await load(after: next) } }
            } else if loaded && rows.isEmpty {
                AppEmptyState(systemImage: "tray", message: copy("No generation jobs yet.", "لا توجد مهام توليد حتى الآن."))
            } else if let next {
                Button(copy("Load more", "عرض المزيد")) { Task { await load(after: next) } }
            }
        }
        .task { await load(after: nil) }
    }

    private func load(after cursor: String?) async {
        guard !loading, model.customer?.isAdmin == true else { return }
        loading = true
        failed = false
        defer { loading = false }
        do {
            let query = cursor.map { [URLQueryItem(name: "before", value: $0)] } ?? []
            let page: Page = try await model.api.send("GET", "/api/admin/jobs", query: query)
            guard !Task.isCancelled, model.customer?.isAdmin == true else { return }
            rows = cursor == nil ? page.jobs : rows + page.jobs
            next = page.next
            loaded = true
        } catch {
            if !Task.isCancelled { failed = true }
        }
    }
}

private struct AdminImagePreview: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    let creativeID: String
    @State private var image: UIImage?
    @State private var failed = false
    @State private var zoom: CGFloat = 1

    var body: some View {
        NavigationStack {
            Group {
                if let image {
                    GeometryReader { geometry in
                        ScrollView([.horizontal, .vertical]) {
                            Image(uiImage: image)
                                .resizable()
                                .scaledToFit()
                                .frame(width: geometry.size.width * zoom, height: geometry.size.height * zoom)
                                .onTapGesture(count: 2) { zoom = zoom == 1 ? 2 : 1 }
                        }
                    }
                } else if failed {
                    Text(Copy.text("Image unavailable", "تعذّر تحميل الصورة", language: model.language))
                } else { ProgressView() }
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(Copy.text("Close", "إغلاق", language: model.language)) { dismiss() }
                }
                ToolbarItem(placement: .primaryAction) {
                    Button { zoom = zoom == 1 ? 2 : 1 } label: {
                        Image(systemName: zoom == 1 ? "plus.magnifyingglass" : "minus.magnifyingglass")
                    }
                }
            }
        }
        .task(id: creativeID) {
            guard model.customer?.isAdmin == true else { return }
            let data = try? await model.creativeData(creativeID)
            guard !Task.isCancelled else { return }
            image = data.flatMap { UIImage(data: $0) }
            failed = image == nil
        }
    }
}

private func spendingLimit(_ input: String) -> Double? {
    var value = input.trimmingCharacters(in: .whitespacesAndNewlines)
        .replacingOccurrences(of: "٫", with: ".")
    for (digit, arabic) in "٠١٢٣٤٥٦٧٨٩".enumerated() {
        value = value.replacingOccurrences(of: String(arabic), with: String(digit))
    }
    if Locale.current.decimalSeparator == "," {
        value = value.replacingOccurrences(of: ",", with: ".")
    }
    guard value.range(of: #"^(?:[0-9]+(?:\.[0-9]{1,6})?|\.[0-9]{1,6})$"#, options: .regularExpression) != nil,
          let amount = Double(value), amount.isFinite, amount <= 999999999 else { return nil }
    return amount
}
