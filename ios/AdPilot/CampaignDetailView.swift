import SwiftUI

/// The campaign API owns the workflow state; this screen renders the next available action.
struct CampaignDetailView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme
    @State private var answer = ""
    @State private var contact = AdContactDraft()
    @State private var answerScope: String?
    @State private var sending = false
    @State private var captions: [String: String] = [:]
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
            ScrollViewReader { scroll in
                ScrollView {
                    if let campaign = model.campaign {
                        VStack(alignment: .leading, spacing: AppSpacing.lg) {
                            let isReferencePreview = campaign.status == "confirmed" && campaign.creatives.first?.isAssistantPreview == true
                            if !isReferencePreview || editingBrief { overview(campaign) }
                            if editingBrief {
                                correctBrief(campaign)
                            } else {
                                let textWorkflow = campaign.creativeSource == "generated" && campaign.referenceAssetIds.isEmpty &&
                                    campaign.mediaQuote?.textImage != nil && campaign.creatives.allSatisfy { $0.provider == "local" }
                                if !textWorkflow, let calendar = campaign.contentCalendar { calendarPreview(calendar) }
                                if textWorkflow && (campaign.status == "brief_ready" || campaign.status == "confirmed") {
                                    AssistantWorkflow(campaign: Binding(
                                        get: { model.campaign ?? campaign },
                                        set: { model.campaign = $0 }
                                    ), showsTitle: false) { editingBrief = true }
                                } else if campaign.status == "brief_ready" {
                                    concepts(campaign)
                                    AdContactPicker(workspace: campaign.businessId, choice: $contact)
                                    if model.localTestMode == "live" || model.localTestMode == "full-live" {
                                        AppButton(copy("Approve ad brief", "اعتماد ملخص الإعلان"), isLoading: model.busy, isEnabled: contact.valid(for: campaign.businessId)) {
                                            Task { await model.confirmCampaign(contact: contact.payload) }
                                        }
                                    } else {
                                        generation(campaign)
                                    }
                                } else if campaign.status == "confirmed" {
                                    if isReferencePreview, let preview = campaign.creatives.first {
                                        VStack(alignment: .leading, spacing: AppSpacing.xxs) {
                                            Text(campaign.displayName).appFont(.screenTitle).accessibilityAddTraits(.isHeader)
                                            StudioStatus(title: campaign.stage(language: model.language),
                                                         emphasized: preview.previewApproved != true)
                                        }
                                        AssistantWorkflow(campaign: Binding(
                                            get: { model.campaign ?? campaign },
                                            set: { model.campaign = $0 }
                                        ), savedPreviewID: preview.id, showsTitle: false, usesCanvasLayout: true) {}
                                        StudioRule()
                                        DisclosureGroup(copy("Campaign details", "تفاصيل الحملة")) {
                                            overview(campaign, showsName: false)
                                                .padding(.top, AppSpacing.sm)
                                        }
                                        .appFont(.fieldLabel)
                                        if let publication = activePublication(campaign, creativeID: preview.id) {
                                            publicationStatus(publication)
                                        }
                                        if campaign.creatives.count > 1 {
                                            DisclosureGroup(copy("Previous versions", "الإصدارات السابقة")) {
                                                creatives(campaign, excluding: preview.id)
                                            }
                                        }
                                    } else {
                                        if campaign.mediaQuote?.referenceEdit != nil && !campaign.referenceAssetIds.isEmpty &&
                                            campaign.creatives.allSatisfy({ $0.provider == "local" }) {
                                            DisclosureGroup(copy("Art direction and image quote","الإخراج البصري وتكلفة الصورة")) {
                                                AssistantWorkflow(campaign: Binding(
                                                    get: { model.campaign ?? campaign },
                                                    set: { model.campaign = $0 }
                                                ), showsTitle: false) { editingBrief = true }
                                            }
                                        }
                                        if model.localTestMode != "live" && model.localTestMode != "full-live" { generation(campaign) }
                                        creatives(campaign)
                                    }
                                } else if campaign.status != "drafting" {
                                    Text(copy("This ad has an unknown status. Refresh to try again.", "حالة الإعلان غير معروفة. حدّث للمحاولة مجدداً."))
                                }
                                if !campaign.conversation.isEmpty || sending {
                                    Text(copy("Conversation", "المحادثة")).appFont(.section)
                                    ChatMessages(messages: campaign.conversation, sending: sending, language: model.language)
                                }
                            }
                            if let error = model.errorMessage, !error.isEmpty {
                                Text(error).appFont(.caption).foregroundStyle(AppColor.destructive)
                            }
                            Color.clear.frame(height: 1).id("campaign-chat-bottom")
                        }
                        .padding(AppSpacing.lg)
                    } else {
                        ProgressView().padding()
                    }
                }
                .scrollDismissesKeyboard(.interactively)
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    if let campaign = model.campaign, !editingBrief, campaign.status == "drafting" || campaign.status == "brief_ready" {
                        ChatComposer(text: $answer, sending: $sending, language: model.language) { text in
                            try await model.sendCampaign(text: text)
                        }
                    }
                }
                .onChange(of: model.campaign?.conversation.last?.id) { previous, current in
                    if previous != nil && current != nil { withAnimation { scroll.scrollTo("campaign-chat-bottom", anchor: .bottom) } }
                }
                .onChange(of: model.campaign?.id, initial: true) { _, id in
                    if let answerScope { ChatDraft.save(answer, in: answerScope) }
                    answerScope = id.map { "campaign-" + $0 }
                    answer = answerScope.map(ChatDraft.read) ?? ""
                }
                .onChange(of: answer) { _, text in
                    if let answerScope { ChatDraft.save(text, in: answerScope) }
                }
                .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) { _ in
                    if !editingBrief { withAnimation { scroll.scrollTo("campaign-chat-bottom", anchor: .bottom) } }
                }
                .onChange(of: sending) { _, active in
                    if active { withAnimation { scroll.scrollTo("campaign-chat-bottom", anchor: .bottom) } }
                }
            }
            .foregroundStyle(AppColor.foreground)
            .background(AppColor.background.ignoresSafeArea())
            .navigationTitle(copy("Your ad", "إعلانك"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(AppColor.background, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            .toolbarColorScheme(colorScheme, for: .navigationBar)
            .task(id: "\(model.campaign?.id ?? "")-\(model.campaign?.generationStatus ?? "")-\(model.busy)") {
                while !Task.isCancelled && !model.busy && model.campaign?.generationStatus == "generating" {
                    do { try await Task.sleep(nanoseconds: 4_000_000_000) } catch { break }
                    guard !Task.isCancelled, let id = model.campaign?.id else { break }
                    await model.refreshCampaign(id)
                }
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(copy("Close", "إغلاق")) { dismiss() }.disabled(model.busy || sending)
                }
                ToolbarItem(placement: .primaryAction) {
                    Button { if let id = model.campaign?.id { Task { await model.refreshCampaign(id) } } } label: {
                        Image(systemName: "arrow.clockwise")
                    }
                    .disabled(model.busy || sending)
                    .accessibilityLabel(copy("Refresh ad", "تحديث الإعلان"))
                }
            }
            .alert(copy("Confirm generation", "تأكيد الإنشاء"), isPresented: $confirmSpend) {
                Button(copy("Generate", "إنشاء")) { Task { await model.generate(authorizePaid: true, regenerateStill: regenerateStill, maximumCost: approvedCost, contact: contact.payload) } }
                Button(copy("Cancel", "إلغاء"), role: .cancel) { }
            } message: {
                Text(copy("Authorize the estimated generation cost of ", "وافق على تكلفة الإنشاء المقدرة بـ ") + amount(approvedCost) + ".")
            }
            .alert(copy("Send for agency review?", "إرسال لمراجعة الوكالة؟"), isPresented: Binding(
                get: { pendingApproval != nil }, set: { if !$0 { pendingApproval = nil } }
            )) {
                Button(copy("Send for review", "إرسال للمراجعة")) {
                    guard let creative = pendingApproval, let campaign = model.campaign else { return }
                    let caption = captions[creative.id] ?? campaign.suggestedCaption ?? ""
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

    private func overview(_ campaign: Campaign, showsName: Bool = true) -> some View {
        VStack(alignment: .leading, spacing: AppSpacing.sm) {
            if showsName { Text(campaign.displayName).appFont(.screenTitle) }
            if let label = model.localTestLabel {
                Text(label).appFont(.caption).foregroundStyle(AppColor.mutedForeground)
            }
            if let business = campaign.businessName, !business.isEmpty { Text(business).foregroundStyle(AppColor.mutedForeground) }
            if let brief = campaign.originalPrompt.components(separatedBy: "\n").first(where: { $0.hasPrefix("Ad brief:") }) {
                Text(brief.replacingOccurrences(of: "Ad brief:", with: "").trimmingCharacters(in: .whitespacesAndNewlines))
                    .appFont(.secondary)
            }
            if let objective = campaign.objective, !objective.isEmpty {
                Text(copy("Goal: ", "الهدف: ") + objective).appFont(.secondary)
            }
            if let offer = campaign.offer, !offer.isEmpty { Text(copy("Offer: ", "العرض: ") + offer).appFont(.secondary) }
            Button(copy("Open in Assistant", "افتح في المساعد")) {
                Task { await model.openCampaignInAssistant(campaign) }
            }
            .disabled(model.busy || sending)
            if !editingBrief {
                Button(copy("Correct product or brief", "تصحيح المنتج أو الملخص")) {
                    revisedProduct = campaign.productName ?? ""
                    revisedBrief = briefText(campaign)
                    editingBrief = true
                }
                .disabled(model.busy || sending)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func briefText(_ campaign: Campaign) -> String {
        if let line = campaign.originalPrompt.components(separatedBy: "\n").first(where: { $0.hasPrefix("Ad brief:") }) {
            return String(line.dropFirst("Ad brief:".count)).trimmingCharacters(in: .whitespacesAndNewlines)
        }
        return campaign.originalPrompt
    }

    private func correctBrief(_ campaign: Campaign) -> some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            Text(copy("Correct your ad", "تصحيح إعلانك")).appFont(.section)
            Text(copy("This creates a new ad for review. Your existing ad stays saved.", "سيُنشئ هذا إعلاناً جديداً للمراجعة، وسيبقى إعلانك الحالي محفوظاً."))
                .appFont(.secondary).foregroundStyle(AppColor.mutedForeground)
            TextField(copy("Product or service", "المنتج أو الخدمة"), text: $revisedProduct).textFieldStyle(.roundedBorder)
            TextField(copy("Ad brief", "ملخص الإعلان"), text: $revisedBrief, axis: .vertical).textFieldStyle(.roundedBorder)
            if campaign.creativeSource == "photo" && campaign.productPhotoAssetId == nil {
                Text(copy("The original photo is unavailable. Start a new ad and choose the correct photo.", "الصورة الأصلية غير متاحة. أنشئ إعلاناً جديداً واختر الصورة الصحيحة."))
                    .appFont(.caption).foregroundStyle(AppColor.destructive)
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
    }

    private func calendarPreview(_ calendar: DraftCalendar) -> some View {
        DisclosureGroup(copy("Draft calendar", "مسودة التقويم") + " · \(calendar.entries.count)") {
            LazyVStack(alignment: .leading, spacing: AppSpacing.md) {
                Text(calendar.strategyTitle).appFont(.section)
                ForEach(calendar.entries) { entry in
                    VStack(alignment: .leading, spacing: 6) {
                        Text(entry.date + " · " + entry.concept).appFont(.section)
                        Text((entry.products + [entry.objective, entry.format == "video" ? copy("Video", "فيديو") : copy("Image", "صورة")]).joined(separator: " · "))
                            .appFont(.caption).foregroundStyle(AppColor.mutedForeground)
                        Text(entry.copyDirection).appFont(.secondary)
                        Text(entry.visualDirection).appFont(.caption).foregroundStyle(AppColor.mutedForeground)
                    }
                }
            }
            .padding(.top, AppSpacing.sm)
        }
    }

    private func concepts(_ campaign: Campaign) -> some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            Text(copy("Choose a direction", "اختر اتجاهاً")).appFont(.section)
            Text(copy("We recommend the selected direction. You can choose another before generating.", "نوصي بالفكرة المحددة. يمكنك اختيار فكرة أخرى قبل الإنشاء."))
                .foregroundStyle(AppColor.mutedForeground)
            if let set = campaign.conceptSet, !set.concepts.isEmpty {
                ForEach(set.concepts) { concept in
                    Button {
                        Task { await model.chooseConcept(id: concept.id, recommended: false) }
                    } label: {
                        VStack(alignment: .leading, spacing: 6) {
                            HStack {
                                Text(concept.title).appFont(.section)
                                Spacer()
                                if (set.selectedId ?? set.recommendedId) == concept.id { Image(systemName: "checkmark.circle.fill") }
                                else if set.recommendedId == concept.id { Text(copy("Recommended", "مقترح")).appFont(.caption) }
                            }
                            Text(concept.hook).appFont(.secondary)
                            if !concept.supportingCopy.isEmpty { Text(concept.supportingCopy).appFont(.caption) }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(AppSpacing.md)
                        .background(AppColor.card)
                        .clipShape(RoundedRectangle(cornerRadius: AppRadius.card))
                        .overlay(RoundedRectangle(cornerRadius: AppRadius.card).stroke((set.selectedId ?? set.recommendedId) == concept.id ? AppColor.primary : AppColor.border, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                    .disabled(model.busy || sending)
                }
            } else {
                Text(copy("No concepts are available yet. Refresh this ad or try again later.", "لا توجد أفكار متاحة بعد. حدّث الإعلان أو حاول لاحقاً."))
            }
        }
    }

    private func generation(_ campaign: Campaign) -> some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            Text(copy("Create your ad", "أنشئ إعلانك")).appFont(.section)
            if campaign.creativeSource == "photo" && campaign.productPhotoAssetId == nil {
                Text(copy("The original photo for this ad is not selected. Create a new ad and choose the correct photo.", "لم تُحدد الصورة الأصلية لهذا الإعلان. أنشئ إعلاناً جديداً واختر الصورة الصحيحة."))
                    .appFont(.secondary)
            } else if campaign.creativeSource == "generated", campaign.referenceAssetIds.isEmpty,
                      let quote = campaign.mediaQuote, !quote.keyConfigured, !quote.wantsVideo {
                Text(copy("Add a product photo or review the subject with the assistant.", "أضف صورة المنتج أو راجع موضوع الإعلان مع المساعد."))
            } else if let quote = campaign.mediaQuote {
                if let set = campaign.conceptSet,
                   let selected = set.concepts.first(where: { $0.id == (set.selectedId ?? set.recommendedId) }) {
                    Text(selected.headline.isEmpty ? selected.title : selected.headline).appFont(.secondary)
                }
                Text(copy("Estimated cost: ", "التكلفة المقدرة: ") + amount(quote.totalUsd)).appFont(.secondary)
                if quote.chargesStill != false, let still = quote.still { Text(still.label + " · " + amount(still.usd)).appFont(.caption) }
                if let video = quote.video { Text(video.label + " · " + amount(video.usd)).appFont(.caption) }
                if quote.waitingForKey && quote.totalUsd > 0 {
                    Text(copy("The generation service is unavailable.", "خدمة التوليد غير متاحة حالياً."))
                        .appFont(.caption).foregroundStyle(AppColor.mutedForeground)
                }
                AppButton(campaign.creatives.isEmpty ? copy("Generate ad", "إنشاء الإعلان") : copy("Refresh ad media", "تحديث وسائط الإعلان"), isLoading: model.busy, isEnabled: (campaign.status == "confirmed" || contact.valid(for: campaign.businessId)) && campaign.generationStatus != "generating" && !(campaign.conceptSet?.concepts.isEmpty ?? true)) {
                    if quote.totalUsd > 0 && quote.keyConfigured { regenerateStill = false; approvedCost = quote.totalUsd; confirmSpend = true }
                    else { Task { await model.generate(authorizePaid: quote.keyConfigured, contact: contact.payload) } }
                }
                if campaign.creativeSource == "generated" && campaign.creatives.contains(where: { $0.kind == "image" && $0.provider == "fal" }) {
                    AppButton(copy("Create a different image", "إنشاء صورة مختلفة"), role: .outline, isEnabled: !model.busy && quote.keyConfigured && (quote.still?.remaining ?? 0) > 0) {
                        regenerateStill = true
                        approvedCost = quote.still?.usd ?? 0
                        confirmSpend = true
                    }
                    Text(copy("Creates a new image from this brief. Existing videos are not changed.", "ينشئ صورة جديدة من الملخص. لن تتغير مقاطع الفيديو الحالية."))
                        .appFont(.caption).foregroundStyle(AppColor.mutedForeground)
                }
            } else {
                Text(copy("The cost estimate is unavailable. Refresh the ad before generating.", "تقدير التكلفة غير متاح. حدّث الإعلان قبل إنشائه."))
            }
            if campaign.generationStatus == "generating" { ProgressView(copy("Generating…", "جارٍ الإنشاء…")) }
            if !campaign.generationNote.isEmpty { Text(campaign.localizedGenerationNote(language: model.language)).appFont(.caption).foregroundStyle(AppColor.mutedForeground) }
        }
    }

    private func creatives(_ campaign: Campaign, excluding currentID: String? = nil) -> some View {
        let versions = campaign.creatives.filter { $0.id != currentID }
        return VStack(alignment: .leading, spacing: AppSpacing.lg) {
            if !versions.isEmpty && currentID == nil { Text(copy("Your finished ads", "إعلاناتك الجاهزة")).appFont(.section) }
            ForEach(versions) { creative in
                VStack(alignment: .leading, spacing: AppSpacing.sm) {
                    if creative.isAssistantPreview {
                        SavedAdCard(preview: SavedAdPreview(campaignId: campaign.id, creativeId: creative.id))
                    } else if creative.kind == "video" {
                        CreativeVideo(id: creative.id, name: campaign.displayName)
                    } else {
                        CreativeImage(id: creative.id, name: campaign.displayName)
                    }
                    if !creative.note.isEmpty { Text(creative.note).appFont(.caption).foregroundStyle(AppColor.mutedForeground) }
                    if let publication = activePublication(campaign, creativeID: creative.id) {
                        publicationStatus(publication)
                    } else if creative.provider == "local" {
                        Text(copy("This is a local preview. Generate a finished ad before sending it for review.", "هذه معاينة محلية. أنشئ إعلاناً نهائياً قبل إرساله للمراجعة."))
                            .appFont(.caption).foregroundStyle(AppColor.mutedForeground)
                    } else if !creative.isAssistantPreview {
                        Text(copy("Instagram caption", "تعليق إنستغرام")).appFont(.secondary)
                        TextField(copy("Instagram caption", "تعليق إنستغرام"), text: Binding(
                            get: { captions[creative.id] ?? campaign.suggestedCaption ?? "" },
                            set: { captions[creative.id] = String($0.prefix(2200)) }
                        ), axis: .vertical)
                        .textFieldStyle(.roundedBorder)
                        AppButton(copy("Approve and send for review", "الموافقة والإرسال للمراجعة"), isEnabled: !model.busy) { pendingApproval = creative }
                    }
                }
                .padding(AppSpacing.md)
                .background(AppColor.card)
                .clipShape(RoundedRectangle(cornerRadius: AppRadius.card))
            }
        }
    }

    private func activePublication(_ campaign: Campaign, creativeID: String) -> Publication? {
        campaign.publications.first { $0.creativeId == creativeID && $0.status != "withdrawn" && $0.status != "declined" }
    }

    private func publicationStatus(_ publication: Publication) -> some View {
        VStack(alignment: .leading, spacing: AppSpacing.xs) {
            Text(copy("Publication status: ", "حالة النشر: ") + publication.status.replacingOccurrences(of: "_", with: " "))
                .appFont(.secondary)
            if !publication.lastError.isEmpty {
                Text(publication.lastError).appFont(.caption).foregroundStyle(AppColor.destructive)
            }
            if let urlString = publication.permalink, let url = URL(string: urlString) {
                Link(copy("View post", "عرض المنشور"), destination: url)
            }
            if publication.status == "pending_admin" || publication.status == "authorized" {
                AppButton(copy("Withdraw request", "سحب الطلب"), role: .outline, isEnabled: !model.busy) { pendingWithdrawal = publication }
            }
        }
    }

    private func amount(_ value: Double) -> String { value.formatted(.currency(code: "USD").precision(.fractionLength(2...6))) }
}
