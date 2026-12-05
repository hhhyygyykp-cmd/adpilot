import SwiftUI

/// The campaign API owns the workflow state; this screen renders the next available action.
struct CampaignDetailView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var answer = ""
    @State private var caption = ""
    @State private var pendingApproval: Creative?
    @State private var pendingWithdrawal: Publication?
    @State private var confirmSpend = false
    @State private var regenerateStill = false
    @State private var approvedCost = 0.0
    @State private var editingBrief = false
    @State private var revisedProduct = ""
    @State private var revisedBrief = ""

    private func copy(_ en: String, _ ar: String) -> String {
        Copy.text(en, ar, language: model.language)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                if let campaign = model.campaign {
                    VStack(alignment: .leading, spacing: AppSpacing.lg) {
                        overview(campaign)
                        if editingBrief {
                            correctBrief(campaign)
                        } else if campaign.status == "drafting" {
                            questions(campaign)
                        } else if campaign.status == "brief_ready" {
                            generation(campaign)
                            concepts(campaign)
                        } else if campaign.status == "confirmed" {
                            generation(campaign)
                            creatives(campaign)
                        } else {
                            Text(copy("This ad has an unknown status. Refresh to try again.", "حالة الإعلان غير معروفة. حدّث للمحاولة مجدداً."))
                        }
                        if let error = model.errorMessage, !error.isEmpty {
                            Text(error).font(AppFont.caption).foregroundStyle(AppColor.destructive)
                        }
                    }
                    .padding(AppSpacing.lg)
                } else {
                    ProgressView().padding()
                }
            }
            .background(Portal.page)
            .navigationTitle(copy("Your ad", "إعلانك"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(Portal.page, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            .task(id: "\(model.campaign?.id ?? "")-\(model.campaign?.generationStatus ?? "")-\(model.busy)") {
                while !Task.isCancelled && !model.busy && model.campaign?.generationStatus == "generating" {
                    do { try await Task.sleep(nanoseconds: 4_000_000_000) } catch { break }
                    guard !Task.isCancelled, let id = model.campaign?.id else { break }
                    await model.refreshCampaign(id)
                }
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(copy("Close", "إغلاق")) { dismiss() }.disabled(model.busy)
                }
                ToolbarItem(placement: .primaryAction) {
                    Button { if let id = model.campaign?.id { Task { await model.refreshCampaign(id) } } } label: {
                        Image(systemName: "arrow.clockwise")
                    }
                    .disabled(model.busy)
                    .accessibilityLabel(copy("Refresh ad", "تحديث الإعلان"))
                }
            }
            .alert(copy("Confirm generation", "تأكيد الإنشاء"), isPresented: $confirmSpend) {
                Button(copy("Generate", "إنشاء")) { Task { await model.generate(authorizePaid: true, regenerateStill: regenerateStill, maximumCost: approvedCost) } }
                Button(copy("Cancel", "إلغاء"), role: .cancel) { }
            } message: {
                Text(copy("Authorize the estimated generation cost of ", "وافق على تكلفة الإنشاء المقدرة بـ ") + amount(approvedCost) + ".")
            }
            .alert(copy("Send for agency review?", "إرسال لمراجعة الوكالة؟"), isPresented: Binding(
                get: { pendingApproval != nil }, set: { if !$0 { pendingApproval = nil } }
            )) {
                Button(copy("Send for review", "إرسال للمراجعة")) {
                    guard let creative = pendingApproval else { return }
                    pendingApproval = nil
                    Task { await model.approveCreative(id: creative.id, caption: caption, requestedAt: nil) }
                }
                Button(copy("Cancel", "إلغاء"), role: .cancel) { pendingApproval = nil }
            } message: {
                Text(copy("The agency must authorize and publish this ad separately.", "يجب على الوكالة تفويض الإعلان ونشره بشكل منفصل."))
            }
            .alert(copy("Withdraw request?", "سحب الطلب؟"), isPresented: Binding(
                get: { pendingWithdrawal != nil }, set: { if !$0 { pendingWithdrawal = nil } }
            )) {
                Button(copy("Withdraw", "سحب"), role: .destructive) {
                    guard let publication = pendingWithdrawal else { return }
                    pendingWithdrawal = nil
                    Task { await model.withdrawPublication(publication.id) }
                }
                Button(copy("Cancel", "إلغاء"), role: .cancel) { pendingWithdrawal = nil }
            }
        }
    }

    private func overview(_ campaign: Campaign) -> some View {
        VStack(alignment: .leading, spacing: AppSpacing.sm) {
            Text(campaign.displayName)
                .font(.system(size: 28, weight: .bold))
                .foregroundStyle(Portal.ink)
            if let business = campaign.businessName, !business.isEmpty { Text(business).foregroundStyle(AppColor.mutedForeground) }
            if let brief = campaign.originalPrompt.components(separatedBy: "\n").first(where: { $0.hasPrefix("Ad brief:") }) {
                Text(brief.replacingOccurrences(of: "Ad brief:", with: "").trimmingCharacters(in: .whitespacesAndNewlines))
                    .font(AppFont.secondary)
            }
            if let objective = campaign.objective, !objective.isEmpty {
                Text(copy("Goal: ", "الهدف: ") + objective).font(AppFont.secondary)
            }
            if let offer = campaign.offer, !offer.isEmpty { Text(copy("Offer: ", "العرض: ") + offer).font(AppFont.secondary) }
            if !editingBrief {
                Button(copy("Correct product or brief", "تصحيح المنتج أو الملخص")) {
                    revisedProduct = campaign.productName ?? ""
                    revisedBrief = briefText(campaign)
                    editingBrief = true
                }
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Portal.purple)
                .disabled(model.busy)
            }
        }
        .padding(AppSpacing.md)
        .portalSurface()
    }

    private func briefText(_ campaign: Campaign) -> String {
        if let line = campaign.originalPrompt.components(separatedBy: "\n").first(where: { $0.hasPrefix("Ad brief:") }) {
            return String(line.dropFirst("Ad brief:".count)).trimmingCharacters(in: .whitespacesAndNewlines)
        }
        return campaign.originalPrompt
    }

    private func correctBrief(_ campaign: Campaign) -> some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            Text(copy("Correct your ad", "تصحيح إعلانك")).font(AppFont.section)
            Text(copy("This creates a new ad for review. Your existing ad stays saved.", "سيُنشئ هذا إعلاناً جديداً للمراجعة، وسيبقى إعلانك الحالي محفوظاً."))
                .font(AppFont.secondary).foregroundStyle(AppColor.mutedForeground)
            TextField(copy("Product or service", "المنتج أو الخدمة"), text: $revisedProduct).textFieldStyle(.roundedBorder)
            TextField(copy("Ad brief", "ملخص الإعلان"), text: $revisedBrief, axis: .vertical).textFieldStyle(.roundedBorder)
            if campaign.creativeSource == "photo" && campaign.productPhotoAssetId == nil {
                Text(copy("The original photo is unavailable. Start a new ad and choose the correct photo.", "الصورة الأصلية غير متاحة. أنشئ إعلاناً جديداً واختر الصورة الصحيحة."))
                    .font(AppFont.caption).foregroundStyle(AppColor.destructive)
            }
            AppButton(copy("Create corrected ad", "إنشاء الإعلان المصحح"), isLoading: model.busy, isEnabled: !revisedProduct.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !revisedBrief.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !(campaign.creativeSource == "photo" && campaign.productPhotoAssetId == nil)) {
                let product = revisedProduct.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "\n", with: " ")
                let brief = revisedBrief.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "\n", with: " ")
                let existing = campaign.originalPrompt.components(separatedBy: "\n").filter { !$0.hasPrefix("Ad title:") && !$0.hasPrefix("Ad brief:") }
                let structured = campaign.originalPrompt.contains("Ad brief:")
                let prompt = (["Ad title: \(product)", "Ad brief: \(brief)"] + (structured ? existing : [])).joined(separator: "\n")
                Task {
                    if await model.startCampaign(prompt: prompt, businessId: campaign.businessId, productPhotoAssetId: campaign.productPhotoAssetId) {
                        editingBrief = false
                    }
                }
            }
            AppButton(copy("Cancel", "إلغاء"), role: .outline, isEnabled: !model.busy) { editingBrief = false }
        }
        .padding(AppSpacing.md)
        .portalSurface()
    }

    private func questions(_ campaign: Campaign) -> some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            Text(copy("Complete your brief", "أكمل ملخص الإعلان")).font(AppFont.section)
            Text(campaign.conversation.last(where: { $0.role == "agent" })?.text ?? copy("Tell us more about your ad.", "أخبرنا المزيد عن إعلانك."))
            TextField(copy("Your answer", "إجابتك"), text: $answer, axis: .vertical)
                .textFieldStyle(.roundedBorder)
            AppButton(copy("Continue", "متابعة"), isLoading: model.busy, isEnabled: !answer.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) {
                let submitted = answer.trimmingCharacters(in: .whitespacesAndNewlines)
                Task {
                    await model.sendCampaign(text: submitted)
                    if model.errorMessage == nil { answer = "" }
                }
            }
        }
        .padding(AppSpacing.md)
        .portalSurface()
    }

    private func concepts(_ campaign: Campaign) -> some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            Text(copy("Choose a direction", "اختر اتجاهاً")).font(AppFont.section)
            Text(copy("We recommend the selected direction. You can choose another before generating.", "نوصي بالفكرة المحددة. يمكنك اختيار فكرة أخرى قبل الإنشاء."))
                .foregroundStyle(AppColor.mutedForeground)
            if let set = campaign.conceptSet, !set.concepts.isEmpty {
                ForEach(set.concepts) { concept in
                    Button {
                        Task { await model.chooseConcept(id: concept.id, recommended: false) }
                    } label: {
                        VStack(alignment: .leading, spacing: 6) {
                            HStack {
                                Text(concept.title).font(AppFont.section)
                                Spacer()
                                if (set.selectedId ?? set.recommendedId) == concept.id {
                                    Image(systemName: "checkmark.circle.fill").foregroundStyle(Portal.purple)
                                } else if set.recommendedId == concept.id {
                                    Text(copy("Recommended", "مقترح"))
                                        .font(.system(size: 12, weight: .semibold))
                                        .foregroundStyle(Portal.purple)
                                        .padding(.horizontal, 8)
                                        .padding(.vertical, 4)
                                        .background(Capsule().fill(AppColor.secondary))
                                }
                            }
                            Text(concept.hook).font(AppFont.secondary)
                            if !concept.supportingCopy.isEmpty { Text(concept.supportingCopy).font(AppFont.caption) }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(AppSpacing.md)
                        .background((set.selectedId ?? set.recommendedId) == concept.id ? AppColor.secondary : AppColor.card)
                        .clipShape(RoundedRectangle(cornerRadius: AppRadius.card, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: AppRadius.card, style: .continuous).stroke((set.selectedId ?? set.recommendedId) == concept.id ? AppColor.primary : AppColor.border, lineWidth: (set.selectedId ?? set.recommendedId) == concept.id ? 2 : 1))
                        .appShadow(.card)
                    }
                    .buttonStyle(.plain)
                    .disabled(model.busy)
                }
            } else {
                Text(copy("No concepts are available yet. Refresh this ad or try again later.", "لا توجد أفكار متاحة بعد. حدّث الإعلان أو حاول لاحقاً."))
            }
        }
    }

    private func generation(_ campaign: Campaign) -> some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            Text(copy("Create your ad", "أنشئ إعلانك")).font(AppFont.section)
            if campaign.creativeSource == "photo" && campaign.productPhotoAssetId == nil {
                Text(copy("The original photo for this ad is not selected. Create a new ad and choose the correct photo.", "لم تُحدد الصورة الأصلية لهذا الإعلان. أنشئ إعلاناً جديداً واختر الصورة الصحيحة."))
                    .font(AppFont.secondary)
            } else if let quote = campaign.mediaQuote {
                if let set = campaign.conceptSet,
                   let selected = set.concepts.first(where: { $0.id == (set.selectedId ?? set.recommendedId) }) {
                    Text(selected.headline.isEmpty ? selected.title : selected.headline).font(AppFont.secondary)
                }
                Text(copy("Estimated cost: ", "التكلفة المقدرة: ") + amount(quote.totalUsd)).font(AppFont.secondary)
                if quote.chargesStill != false, let still = quote.still { Text(still.label + " · " + amount(still.usd)).font(AppFont.caption) }
                if let video = quote.video { Text(video.label + " · " + amount(video.usd)).font(AppFont.caption) }
                if quote.waitingForKey && quote.totalUsd > 0 {
                    Text(copy("The generation service is not configured. You can create a local preview.", "خدمة الإنشاء غير مهيأة. يمكنك إنشاء معاينة محلية."))
                        .font(AppFont.caption).foregroundStyle(AppColor.mutedForeground)
                }
                AppButton(campaign.creatives.isEmpty ? copy("Generate ad", "إنشاء الإعلان") : copy("Refresh ad media", "تحديث وسائط الإعلان"), isLoading: model.busy, isEnabled: campaign.generationStatus != "generating" && !(campaign.conceptSet?.concepts.isEmpty ?? true)) {
                    if quote.totalUsd > 0 && quote.keyConfigured { regenerateStill = false; approvedCost = quote.totalUsd; confirmSpend = true }
                    else { Task { await model.generate(authorizePaid: quote.keyConfigured) } }
                }
                if campaign.creativeSource == "generated" && campaign.creatives.contains(where: { $0.kind == "image" && $0.provider == "fal" }) {
                    AppButton(copy("Create a different image", "إنشاء صورة مختلفة"), role: .outline, isEnabled: !model.busy && quote.keyConfigured && (quote.still?.remaining ?? 0) > 0) {
                        regenerateStill = true
                        approvedCost = quote.still?.usd ?? 0
                        confirmSpend = true
                    }
                    Text(copy("Creates a new image from this brief. Existing videos are not changed.", "ينشئ صورة جديدة من الملخص. لن تتغير مقاطع الفيديو الحالية."))
                        .font(AppFont.caption).foregroundStyle(AppColor.mutedForeground)
                }
            } else {
                Text(copy("The cost estimate is unavailable. Refresh the ad before generating.", "تقدير التكلفة غير متاح. حدّث الإعلان قبل إنشائه."))
            }
            if campaign.generationStatus == "generating" { ProgressView(copy("Generating…", "جارٍ الإنشاء…")) }
            if !campaign.generationNote.isEmpty { Text(campaign.generationNote).font(AppFont.caption).foregroundStyle(AppColor.mutedForeground) }
        }
        .padding(AppSpacing.md)
        .portalSurface()
    }

    private func creatives(_ campaign: Campaign) -> some View {
        VStack(alignment: .leading, spacing: AppSpacing.lg) {
            if !campaign.creatives.isEmpty { Text(copy("Your finished ads", "إعلاناتك الجاهزة")).font(AppFont.section) }
            ForEach(campaign.creatives) { creative in
                VStack(alignment: .leading, spacing: AppSpacing.sm) {
                    if creative.kind == "video" { CreativeVideo(id: creative.id, name: campaign.displayName) }
                    else { CreativeImage(id: creative.id, name: campaign.displayName) }
                    if !creative.note.isEmpty { Text(creative.note).font(AppFont.caption).foregroundStyle(AppColor.mutedForeground) }
                    if let publication = campaign.publications.first(where: { $0.creativeId == creative.id && $0.status != "withdrawn" && $0.status != "declined" }) {
                        Text(copy("Publication status: ", "حالة النشر: ") + publication.status.replacingOccurrences(of: "_", with: " "))
                            .font(AppFont.secondary)
                        if !publication.lastError.isEmpty { Text(publication.lastError).font(AppFont.caption).foregroundStyle(AppColor.destructive) }
                        if let urlString = publication.permalink, let url = URL(string: urlString) { Link(copy("View post", "عرض المنشور"), destination: url) }
                        if publication.status == "pending_admin" || publication.status == "authorized" {
                            AppButton(copy("Withdraw request", "سحب الطلب"), role: .outline, isEnabled: !model.busy) { pendingWithdrawal = publication }
                        }
                    } else if creative.provider == "local" {
                        Text(copy("This is a local preview. Generate a finished ad before sending it for review.", "هذه معاينة محلية. أنشئ إعلاناً نهائياً قبل إرساله للمراجعة."))
                            .font(AppFont.caption).foregroundStyle(AppColor.mutedForeground)
                    } else {
                        TextField(copy("Caption (optional)", "التعليق (اختياري)"), text: $caption, axis: .vertical).textFieldStyle(.roundedBorder)
                        AppButton(copy("Approve and send for review", "الموافقة والإرسال للمراجعة"), isEnabled: !model.busy) { pendingApproval = creative }
                    }
                }
                .padding(AppSpacing.md)
                .background(AppColor.card)
                .clipShape(RoundedRectangle(cornerRadius: AppRadius.card, style: .continuous))
                .appShadow(.card)
            }
        }
    }

    private func amount(_ value: Double) -> String { String(format: "$%.3f", value) }
}

struct AllAdsView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    let onSelect: (String) -> Void

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: AppSpacing.sm) {
                    if model.campaigns.isEmpty {
                        Text(Copy.text("No ads yet.", "لا إعلانات بعد.", language: model.language))
                            .font(AppFont.secondary)
                            .foregroundStyle(Portal.muted)
                    } else {
                        ForEach(model.campaigns) { campaign in
                            Button { onSelect(campaign.id) } label: {
                                HStack(spacing: AppSpacing.md) {
                                    VStack(alignment: .leading, spacing: 4) {
                                        Text(campaign.displayName)
                                            .font(.system(size: 16, weight: .semibold))
                                            .foregroundStyle(Portal.ink)
                                        Text(status(campaign))
                                            .font(AppFont.caption)
                                            .foregroundStyle(Portal.muted)
                                    }
                                    Spacer(minLength: AppSpacing.sm)
                                    Image(systemName: "chevron.forward")
                                        .font(.system(size: 13, weight: .semibold))
                                        .foregroundStyle(Portal.muted)
                                }
                                .padding(AppSpacing.md)
                                .portalSurface()
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                .padding(AppSpacing.lg)
            }
            .background(Portal.page)
            .navigationTitle(Copy.text("All ads", "كل الإعلانات", language: model.language))
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(Copy.text("Close", "إغلاق", language: model.language)) { dismiss() } } }
            .refreshable { await model.refreshLists() }
        }
    }

    private func status(_ campaign: Campaign) -> String {
        switch campaign.status {
        case "drafting": return Copy.text("Complete brief", "أكمل الملخص", language: model.language)
        case "brief_ready": return Copy.text("Ready to generate", "جاهز للإنشاء", language: model.language)
        case "confirmed":
            return campaign.generationStatus == "ready" ? Copy.text("Ready to review", "جاهز للمراجعة", language: model.language) : Copy.text("Ready to generate", "جاهز للإنشاء", language: model.language)
        default: return campaign.status
        }
    }
}
