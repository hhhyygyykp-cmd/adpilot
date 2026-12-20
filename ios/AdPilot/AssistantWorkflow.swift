import SwiftUI

struct AssistantTab: View {
    @EnvironmentObject private var model: AppModel
    @State private var personal: (owner: String, id: String)?
    @State private var error: String?
    @State private var showBusinesses = false

    var body: some View {
        Group {
            if let id = chatBusinessID {
                NavigationStack {
                    BusinessChat(businessId: id, showsTabBar: true) {
                        showBusinesses = true
                    }
                    .id(id)
                }
            } else if let error {
                AppEmptyState(systemImage: "exclamationmark.bubble",
                              message: error, actionTitle: Copy.text("Retry", "أعد المحاولة", language: model.language)) {
                    Task { await load() }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(AppColor.background)
            } else {
                ProgressView()
            }
        }
        .sheet(isPresented: $showBusinesses) { BusinessTab() }
        .task(id: personalOwner) { await load() }
    }

    private var personalOwner: String? {
        guard let customer = model.customer, customer.usesPersonalWorkspace || model.activeBusiness == nil else { return nil }
        return customer.id
    }

    private var chatBusinessID: String? {
        if let owner = personalOwner { return personal?.owner == owner ? personal?.id : nil }
        return model.activeBusiness?.id
    }

    private func load() async {
        error = nil
        guard let owner = personalOwner, personal?.owner != owner else { return }
        do {
            let workspace = try await model.ensurePersonalWorkspace(unnamed: model.activeBusiness == nil)
            guard !Task.isCancelled, personalOwner == owner else { return }
            personal = (owner, workspace)
        } catch {
            if !Task.isCancelled && personalOwner == owner { self.error = error.localizedDescription }
        }
    }
}

struct AssistantAssetPhoto: View {
    @EnvironmentObject private var model: AppModel
    let id: String
    let name: String
    @State private var image: UIImage?

    var body: some View {
        Group {
            if let image {
                Image(uiImage: image).resizable().scaledToFit().accessibilityLabel(name)
            } else {
                Image(systemName: "photo").foregroundStyle(AppColor.mutedForeground).accessibilityHidden(true)
            }
        }
        .task(id: id) {
            image = nil
            if let data = try? await model.assistantAsset(id), !Task.isCancelled { image = UIImage(data: data) }
        }
    }
}

struct SavedAdCard: View {
    @EnvironmentObject private var model: AppModel
    let preview: SavedAdPreview
    @State private var saved: Campaign?
    @State private var failed = false
    @State private var attempt = 0

    var body: some View {
        Group {
            if let saved {
                AssistantWorkflow(campaign: Binding(get: { self.saved ?? saved }, set: { self.saved = $0 }),
                                  savedPreviewID: preview.creativeId) {}
            } else if failed {
                Button(Copy.text("Retry saved ad", "أعد فتح الإعلان المحفوظ", language: model.language)) { attempt += 1 }
            } else {
                ProgressView()
            }
        }
        .task(id: attempt) {
            failed = false
            do {
                let campaign = try await model.assistantCampaign(preview.campaignId)
                guard campaign.creatives.contains(where: { $0.id == preview.creativeId }) else { failed = true; return }
                saved = campaign
            } catch { if !Task.isCancelled { failed = true } }
        }
    }
}

struct AssistantWorkflow: View {
    @EnvironmentObject private var model: AppModel
    @Binding var campaign: Campaign
    @State private var contact = AdContactDraft()
    var savedPreviewID: String? = nil
    var showsTitle = true
    var usesCanvasLayout = false
    let onRevise: () -> Void
    @State private var error: String?
    @State private var officialCaption = ""
    @State private var scheduleAt = Date().addingTimeInterval(60 * 60)
    @State private var promotionGeo = ""
    @State private var promotionBudget = "100"
    @State private var distributionNote: String?
    @State private var busy = false
    @State private var briefExpanded = true
    @State private var generatingImage = false
    @State private var approval: GenerationApproval?
    @State private var typography = false
    @State private var editorTab = EditorTab.copy
    @State private var alignment = "auto"
    @State private var family = "auto"
    @State private var position = "auto"
    @State private var photoStyle = "auto"
    @State private var backdrop = ""
    @State private var photoFrame = "auto"
    @State private var photoFont = "auto"
    @State private var editedLook: String?
    @State private var weight = "auto"
    @State private var headlineSize = 0
    @State private var visibleHeadline: Bool?
    @State private var visibleSupport: Bool?
    @State private var visibleCTA: Bool?
    @State private var loadedPreview: String?
    @State private var originalImages: [String: UIImage] = [:]
    @State private var originalsUnavailable = false
    @State private var referenceRetry = 0
    @State private var updatedPreview: String?
    @State private var editedHeadline: String?
    @State private var editedCopy: String?

    private var displayedPreview: Creative? {
        let id = updatedPreview ?? savedPreviewID
        let artwork = campaign.creatives.filter { $0.provider != "local" }
        return id.flatMap { asset in artwork.first { $0.id == asset } } ?? artwork.first
    }

    private var reviewReady: Bool {
        guard let preview = displayedPreview, loadedPreview == preview.id, !campaign.referenceAssetIds.isEmpty else { return false }
        return campaign.referenceAssetIds.allSatisfy { originalImages[$0] != nil }
    }

    private enum EditorTab: Hashable { case copy, layout }

    private struct GenerationApproval: Identifiable {
        let campaignID: String
        let usd: Double
        let modelLabel: String
        let reference: ReferenceEditQuote?
        let assetIDs: [String]
        var imageMode = "reference"
        var campaignRevision: String?
        var photoStyle = "auto"
        var photoFrame = "auto"
        var photoFont = "auto"
        var serverQuote: ServerMediaQuote?
        var request: [String:Any] {
            var body: [String:Any] = ["authorizePaid":true,"maximumCost":usd]
            body["revision"] = campaignRevision
            body["quoteId"] = serverQuote?.quoteId
            if let reference {
                var preview: [String:Any] = ["action":"generate","imageMode":imageMode,"model":reference.model,
                                             "usd":reference.usd,"assetIds":assetIDs]
                preview["artStyle"] = photoStyle
                preview["frame"] = photoFrame
                preview["brandFont"] = photoFont
                preview["campaignRevision"] = campaignRevision
                body["referencePreview"] = preview
            }
            return body
        }
        var id: String { campaignID }
    }

    private var canGenerate: Bool { model.localTestMode != "live" }
    private var isFullLive: Bool { model.localTestMode == "full-live" }
    private func copy(_ en: String, _ ar: String) -> String { Copy.text(en, ar, language: model.language) }
    private func amount(_ usd: Double) -> String { usd.formatted(.currency(code: "USD").precision(.fractionLength(2...6))) }

    var body: some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            if showsTitle { Text(campaign.displayName).appFont(.section) }
            if savedPreviewID == nil, let calendar = campaign.contentCalendar {
                DisclosureGroup(copy("Draft calendar", "مسودة التقويم") + " · \(calendar.entries.count)") {
                    ForEach(calendar.entries) { entry in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(entry.date + " · " + entry.concept).appFont(.secondary, weight: .bold)
                            Text(entry.products.joined(separator: " · "))
                            Text(entry.copyDirection)
                            Text(entry.visualDirection)
                        }
                        .appFont(.caption)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.vertical, AppSpacing.xs)
                    }
                }
            }
            if savedPreviewID == nil, let set = campaign.conceptSet, !set.concepts.isEmpty {
                Text(copy("Creative direction", "الاتجاه الإبداعي")).appFont(.secondary, weight: .bold)
                ForEach(set.concepts) { concept in
                    Button {
                        Task { await act("concept", ["conceptId": concept.id]) }
                    } label: {
                        HStack(alignment: .top) {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(concept.title).appFont(.secondary, weight: .bold)
                                if !concept.hook.isEmpty { Text(concept.hook).appFont(.caption) }
                            }
                            Spacer()
                            if set.selectedId == concept.id {
                                Image(systemName: "checkmark.circle.fill").foregroundStyle(AppColor.primary)
                            } else if set.recommendedId == concept.id {
                                Text(copy("Recommended", "مقترح")).appFont(.caption).foregroundStyle(AppColor.primary)
                            }
                        }
                        .padding(AppSpacing.sm)
                        .background(AppColor.muted, in: RoundedRectangle(cornerRadius: AppRadius.button))
                    }
                    .buttonStyle(.plain)
                    .disabled(campaign.status == "confirmed" || busy)
                }
            }
            if campaign.mediaQuote?.wantsVideo == true || displayedPreview?.kind == "image" {
                VideoAction(campaign: campaign, source: displayedPreview?.kind == "image" ? displayedPreview?.id : nil)
            }
            if savedPreviewID == nil, let brief = campaign.assistantBrief {
                DisclosureGroup(copy("Advertisement brief", "موجز الإعلان"), isExpanded: $briefExpanded) {
                    VStack(alignment: .leading, spacing: 5) {
                        Text(brief.headline).appFont(.secondary, weight: .bold)
                        Text(brief.objective)
                        Text(brief.audience)
                        if let line = campaign.contactLine, !line.isEmpty { Text(line) }
                    }
                    .appFont(.caption)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.top, AppSpacing.xs)
                }
            }
            if savedPreviewID == nil, campaign.status == "brief_ready" {
                AdContactPicker(workspace: campaign.businessId, choice: $contact)
                AppButton(copy("Approve brief", "اعتماد الموجز"), isLoading: busy,
                          isEnabled: contact.valid(for: campaign.businessId) && (campaign.conceptSet?.selectedId != nil || campaign.conceptSet?.concepts.count == 1)) {
                    Task {
                        if campaign.conceptSet?.selectedId == nil, let concept = campaign.conceptSet?.concepts.first {
                            await act("concept", ["conceptId": concept.id])
                        }
                        guard campaign.conceptSet?.selectedId != nil else { return }
                        await act("confirm", ["adContact": contact.payload])
                    }
                }
            } else if savedPreviewID == nil, campaign.status == "confirmed", let quote = campaign.mediaQuote, canGenerate {
                if (!campaign.hasSavedReference || campaign.pendingVisualRevision) && !generatingImage && campaign.generationStatus != "generating" {
                    VStack(alignment: .leading, spacing: AppSpacing.sm) { generationQuote(quote) }
                        .id("image-quote-" + campaign.id)
                }
            }
            if generatingImage || campaign.generationStatus == "generating" {
                ProgressView(copy("Generating your ad image. It will appear here when it’s ready.", "جارٍ توليد صورة الإعلان. ستظهر هنا عند اكتمالها."))
            }
            if displayedPreview == nil && !campaign.generationNote.isEmpty && !campaign.generationNote.hasPrefix("Local preview still") {
                Text(generationStatusText).appFont(.caption).foregroundStyle(AppColor.mutedForeground)
            }
            if let preview = displayedPreview {
                if campaign.pendingVisualRevision {
                    Text(copy("Previous artwork", "التصميم السابق")).appFont(.secondary, weight: .bold)
                }
                if preview.kind == "video" { CreativeVideo(id: preview.id, name: campaign.displayName) }
                else {
                    CreativeImage(id: preview.id, allowsSharing: preview.isAssistantPreview
                                  ? preview.previewApproved == true : model.localTestMode == nil,
                                  maximumHeight: usesCanvasLayout ? 410 : preview.provider == "sunburst-text-preview" ? 360 : nil) { id, ready in
                        if displayedPreview?.id == id { loadedPreview = ready ? id : nil }
                    }
                    .id(preview.id)
                }
                typographyAction
                    .id("image-review-" + preview.id)
                if !campaign.generationNote.isEmpty && preview.previewApproved != true {
                    Text(generationStatusText).appFont(.caption).foregroundStyle(AppColor.mutedForeground)
                }
                if !campaign.pendingVisualRevision && preview.provider == "reference-image-preview" {
                    referenceReview(preview)
                } else if !campaign.pendingVisualRevision && preview.provider == "sunburst-text-preview" {
                    if preview.previewApproved == true {
                        Label(copy("Ad preview approved", "تم اعتماد معاينة الإعلان"), systemImage: "checkmark.seal")
                            .appFont(.secondary)
                        officialDistribution(preview)
                    } else {
                        AppButton(copy("Approve ad preview", "اعتماد معاينة الإعلان"), isLoading: busy, isEnabled: loadedPreview == preview.id) {
                            Task { await act("fidelity", ["creativeId": preview.id, "action": "approve"]) }
                        }
                    }
                } else if !campaign.pendingVisualRevision && preview.provider != "local" && model.localTestMode == nil {
                    AppButton(copy("Send for agency review", "إرسال لمراجعة الوكالة"), role: .outline, isLoading: busy) {
                        Task { await act("approve", ["creativeId": preview.id, "caption": campaign.suggestedCaption ?? ""]) }
                    }
                }
            }
            if displayedPreview == nil { typographyAction }
            if savedPreviewID == nil {
                Button(copy("Request revisions in chat", "اطلب تعديلات في المحادثة"), action: onRevise)
                    .appFont(.caption)
            }
            if let error { Text(error).appFont(.caption).foregroundStyle(AppColor.destructive) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(usesCanvasLayout ? 0 : AppSpacing.md)
        .background(usesCanvasLayout ? .clear : AppColor.card, in: RoundedRectangle(cornerRadius: AppRadius.card))
        .sheet(isPresented: $typography) {
            typographyEditor.interactiveDismissDisabled(busy)
        }
        .alert(item: $approval) { quote in
            Alert(
                title: Text(copy("Approve generation", "وافق على الإنشاء")),
                message: Text(quote.modelLabel + " · " + copy("Up to ", "حتى ") + amount(quote.usd) + "\n" + balanceText(quote)),
                primaryButton: .default(Text(copy("Approve charge", "وافق على التكلفة"))) {
                    Task {
                        guard quote.campaignID == campaign.id, quote.serverQuote != nil else { return }
                        await act("generate", quote.request)
                    }
                },
                secondaryButton: .cancel(Text(copy("Cancel", "إلغاء")))
            )
        }
        .task(id: campaign.referenceAssetIds.joined(separator: ",") + ":\(referenceRetry):\(displayedPreview?.provider ?? "")") {
            originalImages = [:]
            originalsUnavailable = false
            guard displayedPreview?.provider == "reference-image-preview" else { return }
            let ids = campaign.referenceAssetIds
            for id in ids {
                guard !Task.isCancelled else { return }
                if let data = try? await model.assistantAsset(id), !Task.isCancelled {
                    originalImages[id] = UIImage(data: data)?.preparingForDisplay()
                }
            }
            guard !Task.isCancelled else { return }
            originalsUnavailable = ids.isEmpty || originalImages.count != ids.count
        }
        .task(id: campaign.generationStatus) {
            while campaign.generationStatus == "generating" && !Task.isCancelled {
                do {
                    try await Task.sleep(for: .seconds(3))
                    campaign = try await model.assistantCampaign(campaign.id)
                } catch { break }
            }
        }
    }

    @ViewBuilder
    private var framePicker: some View {
        Picker(copy("Format","المقاس"),selection: $photoFrame) {
            Text(copy("Original","الأصلي")).tag("auto")
            Text(copy("Feed","منشور") + " · 4:5").tag("feed")
            Text(copy("Story","قصة") + " · 9:16").tag("story")
            Text(copy("Square","مربع") + " · 1:1").tag("square")
        }
    }
    @ViewBuilder
    private func generationQuote(_ quote: MediaQuote) -> some View {
        let textMode = campaign.referenceAssetIds.isEmpty
        let paidApproved = model.customer != nil
            if let reference = textMode ? quote.textImage : quote.referenceEdit, campaign.creatives.allSatisfy({ $0.provider == "local" }) || campaign.pendingVisualRevision {
            let canReserve = !isFullLive || (model.localTestRemainingUSD ?? 0) >= reference.usd
            Text(copy("Image quote", "تكلفة الصورة")).appFont(.secondary, weight: .bold)
            Text(reference.label + " · " + copy("Up to ", "حتى ") + amount(reference.usd)).appFont(.secondary)
            if isFullLive, let remaining = model.localTestRemainingUSD {
                Text(copy("Budget remaining: ", "الميزانية المتبقية: ") + amount(remaining))
                    .appFont(.caption).foregroundStyle(AppColor.mutedForeground)
            }
            Group {
                Picker(copy("Photography","التصوير"),selection:$photoStyle) {
                    Text(copy("Automatic","تلقائي")).tag("auto")
                    Text(copy("Product studio","تصوير المنتج")).tag("product")
                    Text(copy("Lifestyle","أسلوب حياة")).tag("lifestyle")
                    Text(copy("Luxury","فاخر")).tag("luxury")
                    Text(copy("Promotional","ترويجي")).tag("promotion")
                }
                framePicker
                Picker(copy("Headline font","خط العنوان"),selection:$photoFont) {
                    Text(copy("Automatic","تلقائي")).tag("auto")
                    Text(copy("Modern","عصري")).tag("sans")
                    Text(copy("Editorial","تحريري")).tag("editorial")
                }
            }.pickerStyle(.menu).disabled(busy)
            if reference.illustrative == true {
                Text(copy("Without your own photo, this will be an illustrative image rather than your exact one. Attach a photo in the chat for an exact likeness.",
                          "بدون صورتك الحقيقية ستكون الصورة توضيحية وليست مطابقة تماماً. أرفق صورة في المحادثة لتظهر كما هي."))
                    .appFont(.caption).foregroundStyle(AppColor.mutedForeground)
            }
            if !paidApproved {
                Text(copy("Paid generation isn’t enabled for this account yet. An AdPilot admin needs to enable it.",
                          "التوليد المدفوع غير مفعّل لهذا الحساب بعد. يجب أن يفعّله مسؤول AdPilot."))
                    .appFont(.caption).foregroundStyle(AppColor.mutedForeground)
            } else if !reference.available {
                Text(copy("The image service isn’t configured on this server.", "خدمة توليد الصور غير مهيأة على هذا الخادم."))
                    .appFont(.caption).foregroundStyle(AppColor.mutedForeground)
            } else if !canReserve {
                Text(model.localTestRemainingUSD == nil
                     ? copy("The budget is unavailable.", "الميزانية غير متاحة حالياً.")
                     : copy("The remaining budget is too low for this image.", "الميزانية المتبقية لا تكفي لهذه الصورة."))
                    .appFont(.caption).foregroundStyle(AppColor.mutedForeground)
            }
            AppButton(copy("Review image quote", "راجع تكلفة الصورة"), isLoading: busy,
                      isEnabled: canReserve && reference.available && paidApproved && campaign.generationStatus != "generating") {
                review(GenerationApproval(campaignID: campaign.id, usd: reference.usd, modelLabel: reference.label, reference: reference, assetIDs: campaign.referenceAssetIds, imageMode: textMode ? "text" : "reference", campaignRevision: campaign.updatedAt, photoStyle: photoStyle, photoFrame: photoFrame, photoFont: photoFont))
            }
        } else if quote.imageBlocker == "video_only" {
            Text(copy("Choose a photo and motion in Video Studio.","اختر الصورة والحركة في استوديو الفيديو.")).appFont(.caption)
        } else if campaign.creatives.isEmpty, let blocker = quote.imageBlocker ?? (isFullLive ? "" : nil) {
            Text(imageBlockerText(blocker, wantsVideo: quote.wantsVideo))
                .appFont(.caption).foregroundStyle(AppColor.mutedForeground)
        } else if quote.wantsVideo && campaign.creatives.isEmpty {
            Text(copy("Video quote", "تكلفة الفيديو") + " · " + amount(quote.totalUsd)).appFont(.secondary)
            AppButton(copy("Review video quote", "راجع تكلفة الفيديو"), isLoading: busy,
                      isEnabled: quote.keyConfigured && model.customer != nil && campaign.generationStatus != "generating") {
                review(GenerationApproval(campaignID: campaign.id, usd: quote.totalUsd, modelLabel: quote.video?.label ?? "Video", reference: nil, assetIDs: [], campaignRevision: campaign.updatedAt))
            }
        }
    }

    private func imageBlockerText(_ blocker: String, wantsVideo: Bool) -> String {
        switch blocker {
        case "needs_subject":
            return copy("Tell the assistant what this ad shows, or attach a photo, to get an image quote.",
                        "أخبر المساعد بما يعرضه الإعلان، أو أرفق صورة، لتظهر تكلفة الصورة.")
        case "provider_unavailable":
            return copy("Image generation isn’t available on this server right now. Nothing has been charged.",
                        "توليد الصور غير متاح على هذا الخادم حالياً. لم يتم خصم أي مبلغ.")
        case "video_only":
            return copy("This brief is video only. Ask the assistant for an image version to create it here.",
                        "هذا الموجز فيديو فقط. اطلب من المساعد نسخة صورة لإنشائها هنا.")
        default:
            return wantsVideo
                ? copy("Ask for an image ad when you want one created.", "اطلب إعلان صورة عندما تريد إنشاءه.")
                : copy("Add a product photo to generate a reference edit.", "أضف صورة للمنتج لإنشاء تعديل عليها.")
        }
    }

    @ViewBuilder
    private func referenceReview(_ preview: Creative) -> some View {
        if !campaign.referenceAssetIds.isEmpty {
            DisclosureGroup(copy("Compare with original product photos", "قارن بصور المنتجات الأصلية")) {
                ForEach(Array(campaign.referenceAssetIds.enumerated()), id: \.element) { item in
                    if let original = originalImages[item.element] {
                        Image(uiImage: original).resizable().scaledToFit()
                            .frame(maxHeight: 210).frame(maxWidth: .infinity)
                            .accessibilityLabel(copy("Original product photo", "صورة المنتج الأصلية") + " \(item.offset + 1)")
                    }
                }
            }
        }
        if originalsUnavailable {
            Text(copy("The original product photos could not all be opened.", "تعذر فتح جميع صور المنتجات الأصلية."))
                .appFont(.caption).foregroundStyle(AppColor.destructive)
            Button(copy("Retry original photos", "أعد تحميل الصور الأصلية")) { referenceRetry += 1 }
        }
        if preview.fidelityReviewed == true {
            Label(copy("Product fidelity confirmed", "تم تأكيد مطابقة المنتج"), systemImage: "checkmark.circle")
                .appFont(.secondary)
            if preview.previewApproved == true {
                Label(copy("Ad preview approved", "تم اعتماد معاينة الإعلان"), systemImage: "checkmark.seal")
                    .appFont(.secondary)
            } else {
                AppButton(copy("Approve ad preview", "اعتماد معاينة الإعلان"), isLoading: busy, isEnabled: reviewReady) {
                    Task { await act("fidelity", ["creativeId": preview.id, "action": "approve"]) }
                }
            }
        } else {
            AppButton(copy("Confirm product matches", "تأكيد مطابقة المنتج"), role: .outline, isLoading: busy, isEnabled: reviewReady) {
                Task { await act("fidelity", ["creativeId": preview.id]) }
            }
        }
    }

    @ViewBuilder
    private var typographyAction: some View {
            if canGenerate && !campaign.pendingVisualRevision && (campaign.hasSavedReference || displayedPreview?.isAssistantPreview == true) {
                Button {
                    editorTab = .copy
                    typography = true
                } label: {
                    WorkspaceRow(icon: "textformat", title: copy("Edit text and layout", "عدّل النص والتنسيق"), showsDisclosure: true)
                }
                .buttonStyle(.plain)
                .disabled(busy)
            }
    }

    private var typographyEditor: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: AppSpacing.md) {
                    if let preview = displayedPreview, preview.kind == "image" {
                        CreativeImage(id: preview.id, allowsSharing: false, maximumHeight: 220)
                            .id(preview.id)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, AppSpacing.sm)
                    }
                    Picker(copy("Editor", "المحرّر"), selection: $editorTab) {
                        Text(copy("Text", "النص")).tag(EditorTab.copy)
                        Text(copy("Layout", "التنسيق")).tag(EditorTab.layout)
                    }
                    .pickerStyle(.segmented)
                    if editorTab == .copy {
                        editorCopyFields
                    } else {
                        editorLayoutFields
                    }
                    if let error {
                        Text(error).appFont(.caption).foregroundStyle(AppColor.destructive)
                    }
                }
                .padding(.horizontal, AppSpacing.lg)
                .padding(.bottom, AppSpacing.lg)
                .frame(maxWidth: 560)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
            .safeAreaInset(edge: .bottom) {
                AppButton(copy("Apply to saved image", "طبّق على الصورة المحفوظة"), isLoading: busy) {
                    Keyboard.dismiss()
                    Task { await applyTypography() }
                }
                .padding(.horizontal, AppSpacing.lg)
                .padding(.vertical, AppSpacing.xs)
                .background(AppColor.background)
            }
            .background(AppColor.background)
            .foregroundStyle(AppColor.foreground)
            .navigationTitle(copy("Creative Editor", "المحرّر الإبداعي"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(copy("Close", "إغلاق")) { typography = false }.disabled(busy)
                }
            }
        }
    }

    private var editorCopyFields: some View {
        VStack(alignment: .leading, spacing: AppSpacing.sm) {
            AppTextField(label: copy("Headline", "العنوان"), text: Binding(
                get: { editedHeadline ?? campaign.referenceRenderCopy?.headline ?? campaign.assistantBrief?.headline ?? "" },
                set: { editedHeadline = $0 }), axis: .vertical, lineLimit: 1...3)
            AppTextField(label: copy("Supporting text", "النص الداعم"), text: Binding(
                get: { editedCopy ?? campaign.referenceRenderCopy?.supportingCopy ?? campaign.assistantBrief?.supportingCopy ?? "" },
                set: { editedCopy = $0 }), axis: .vertical, lineLimit: 1...4)
            StudioRule()
            Toggle(copy("Show headline", "عرض العنوان"), isOn: Binding(
                get: { visibleHeadline ?? campaign.referenceRenderCopy?.elements?.headline ?? true },
                set: { visibleHeadline = $0 }))
            Toggle(copy("Show supporting copy", "عرض النص الداعم"), isOn: Binding(
                get: { visibleSupport ?? campaign.referenceRenderCopy?.elements?.support ?? false },
                set: { visibleSupport = $0 }))
            Toggle(copy("Show call to action", "عرض الدعوة لاتخاذ إجراء"), isOn: Binding(
                get: { visibleCTA ?? campaign.referenceRenderCopy?.elements?.cta ?? false },
                set: { visibleCTA = $0 }))
        }
        .appFont(.fieldLabel)
    }

    private var editorLayoutFields: some View {
        AppCard {
            editorChoice(copy("Creative style", "الأسلوب الإبداعي"), selection: Binding(
                get: { editedLook ?? campaign.referenceRenderCopy?.look ?? "auto" }, set: { editedLook = $0 })) {
                Text(copy("Automatic", "تلقائي")).tag("auto")
                Text(copy("Luxury", "فاخر")).tag("luxury")
                Text(copy("Editorial", "تحريري")).tag("editorial")
                Text(copy("Minimal", "بسيط")).tag("minimal")
                Text(copy("Lifestyle", "نمط حياة")).tag("lifestyle")
                Text(copy("Bold commercial", "تجاري جريء")).tag("commercial")
            }
            editorChoice(copy("Font style", "نمط الخط"), selection: $family) {
                Text(copy("Automatic", "تلقائي")).tag("auto")
                Text(copy("Sans serif", "بلا زوائد")).tag("sans")
                Text(copy("Editorial", "تحريري")).tag("editorial")
            }
            editorChoice(copy("Headline weight", "سماكة العنوان"), selection: $weight) {
                Text(copy("Automatic", "تلقائي")).tag("auto")
                Text(copy("Regular", "عادي")).tag("regular")
                Text(copy("Bold", "عريض")).tag("bold")
            }
            editorChoice(copy("Headline size", "حجم العنوان"), selection: $headlineSize) {
                Text(copy("Automatic", "تلقائي")).tag(0)
                Text(copy("Compact", "صغير")).tag(62)
                Text(copy("Large", "كبير")).tag(96)
            }
            editorChoice(copy("Alignment", "المحاذاة"), selection: $alignment) {
                Text(copy("Automatic", "تلقائي")).tag("auto")
                Text(copy("Left", "يسار")).tag("left")
                Text(copy("Center", "وسط")).tag("center")
                Text(copy("Right", "يمين")).tag("right")
            }
            framePicker
            editorChoice(copy("Frame background","خلفية الإطار"),selection:$backdrop) {
                Text(copy("Keep current","إبقاء الحالي")).tag("")
                Text(copy("Original","الأصلي")).tag("auto")
                Text(copy("Light","فاتحة")).tag("light")
                Text(copy("Dark","داكنة")).tag("dark")
                Text(copy("Brand color","لون المتجر")).tag("brand")
            }
            editorChoice(copy("Placement", "الموضع"), selection: $position) {
                Text(copy("Automatic", "تلقائي")).tag("auto")
                Text(copy("Top", "أعلى")).tag("top")
                Text(copy("Middle", "وسط")).tag("middle")
                Text(copy("Bottom", "أسفل")).tag("bottom")
            }
        }
        .appFont(.fieldLabel)
        .disabled(busy)
    }

    private func editorChoice<Value: Hashable, Options: View>(
        _ title: String, selection: Binding<Value>, @ViewBuilder options: () -> Options
    ) -> some View {
        LabeledContent {
            Picker(title, selection: selection, content: options)
                .pickerStyle(.menu)
                .labelsHidden()
        } label: {
            Text(title)
                .foregroundStyle(AppColor.foreground)
        }
        .frame(minHeight: 44)
    }

    private func applyTypography() async {
        var typography: [String: Any] = ["family": family, "weight": weight, "align": alignment, "position": position]
            .filter { $0.value != "auto" }
        if headlineSize > 0 { typography["size"] = headlineSize }
        var render: [String: Any] = ["action": "render", "typography": ["headline": typography]]
        if !backdrop.isEmpty { render["backdrop"] = backdrop }
        if photoFrame != "auto" { render["frame"] = photoFrame }
        if let editedLook { render["look"] = editedLook }
        if let editedHeadline { render["headline"] = editedHeadline }
        if let editedCopy { render["supportingCopy"] = editedCopy }
        let elements = ["headline": visibleHeadline, "support": visibleSupport, "cta": visibleCTA].compactMapValues { $0 }
        if !elements.isEmpty { render["elements"] = elements }
        await act("generate", ["referencePreview": render])
    }

    private var letteringWarning: String? {
        if campaign.generationNote.hasPrefix("Repeated subject text") {
            return copy("The image already repeats the subject. No extra text was added. Review the original.",
                        "اسم المنتج مكرّر داخل الصورة. لم نضف نصاً آخر. راجع الصورة الأصلية.")
        }
        if campaign.generationNote.hasPrefix("Could not check the image") {
            return copy("Text check unavailable. You can reapply the layout without generating a new image.",
                        "تعذّر فحص النص. يمكنك إعادة تطبيق التنسيق دون توليد صورة جديدة.")
        }
        return nil
    }

    private var generationStatusText: String {
        if let letteringWarning { return letteringWarning }
        if campaign.generationStatus == "review_required" {
            if displayedPreview?.provider == "sunburst-text-preview" {
                return copy("Review the saved image. You can edit its text before approving.", "راجع الصورة المحفوظة. يمكنك تعديل النص قبل اعتمادها.")
            }
            if displayedPreview != nil {
                return copy("Compare the image with the original photos before approving the ad.", "قارن الصورة بالصور الأصلية قبل اعتماد الإعلان.")
            }
            return copy("The image is saved. Adjust the layout to finish the preview.", "الصورة محفوظة. عدّل التنسيق لإكمال المعاينة.")
        }
        return campaign.localizedGenerationNote(language: model.language)
    }

    private func officialDistribution(_ preview: Creative) -> some View {
        VStack(alignment: .leading, spacing: AppSpacing.sm) {
            Text(copy("Publishes only to @adpilot.ae", "يُنشر فقط على @adpilot.ae"))
                .appFont(.caption).foregroundStyle(AppColor.mutedForeground)
            TextField(copy("Caption", "النص"), text: $officialCaption, axis: .vertical)
                .lineLimit(2...5)
                .appFont(.secondary)
            HStack {
                Button(copy("Publish Now", "انشر الآن")) { Task { await distribute("publish", preview) } }
                Button(copy("Schedule", "جدولة")) { Task { await distribute("schedule", preview) } }
                Button(copy("Promote", "ترويج")) { Task { await distribute("promote", preview) } }
            }
            .buttonStyle(.bordered)
            .disabled(busy)
            DatePicker(copy("Schedule", "الموعد"), selection: $scheduleAt, in: Date().addingTimeInterval(60)...)
                .appFont(.caption)
            TextField(copy("Location", "الموقع"), text: $promotionGeo)
                .appFont(.secondary)
            TextField(copy("Budget AED", "الميزانية بالدرهم"), text: $promotionBudget)
                .appFont(.secondary)
            if let distributionNote {
                Text(distributionNote).appFont(.caption).foregroundStyle(AppColor.mutedForeground)
            }
            ForEach(campaign.publications) { item in
                Text(publicationLine(item)).appFont(.caption).foregroundStyle(AppColor.mutedForeground)
            }
        }
    }

    private func publicationLine(_ item: Publication) -> String {
        if let permalink = item.permalink, !permalink.isEmpty { return permalink }
        return item.status + (item.lastError.isEmpty ? "" : " · " + item.lastError)
    }

    private func distribute(_ action: String, _ preview: Creative) async {
        var body: [String: Any] = ["action": action, "creativeId": preview.id, "caption": officialCaption, "confirm": true]
        if action == "schedule" {
            body["scheduledFor"] = ISO8601DateFormatter().string(from: scheduleAt)
            body["timeZone"] = TimeZone.current.identifier
        }
        if action == "promote" {
            body["objective"] = "Traffic"
            body["geo"] = promotionGeo.isEmpty ? "Al Ain" : promotionGeo
            body["durationDays"] = 5
            body["budgetAmount"] = Double(promotionBudget) ?? 100
            body["budgetMode"] = "lifetime"
        }
        await act("distribution", body)
        distributionNote = copy(
            "Nothing is posted or promoted until @adpilot.ae confirms it. Advertising spend is separate from image generation.",
            "لا يتم النشر أو الترويج قبل تأكيد @adpilot.ae. ميزانية الإعلان منفصلة عن تكلفة الصورة."
        )
    }

    private func balanceText(_ quote: GenerationApproval) -> String {
        if quote.serverQuote?.budget.adminExempt == true {
            return copy("Admin · No balance deducted","مدير · بدون خصم من الرصيد")
        }
        let available = quote.serverQuote?.budget.availableUsd ?? 0
        return copy("Available ", "المتاح ") + amount(available) + copy(" · After ", " · بعد الحجز ") + amount(max(0,available-quote.usd))
    }

    private func review(_ quote: GenerationApproval) {
        guard !busy else { return }
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do {
                var offered = quote
                offered.serverQuote = try await model.api.mediaQuote("/api/campaigns/\(quote.campaignID)/generate", body:quote.request, price:quote.usd)
                guard campaign.id == quote.campaignID && campaign.updatedAt == quote.campaignRevision else { return }
                approval = offered
            } catch { self.error = error.localizedDescription }
        }
    }

    private func act(_ action: String, _ body: [String: Any] = [:]) async {
        guard !busy else { return }
        busy = true
        generatingImage = action == "generate" && body["authorizePaid"] as? Bool == true
        error = nil
        defer { busy = false; generatingImage = false }
        do {
            let previous = campaign.creatives.first?.id
            campaign = try await model.assistantCampaignAction(campaign.id, action: action, body: body)
            if action == "generate", let rendered = campaign.creatives.first?.id, previous != rendered {
                updatedPreview = rendered
            } else if let request = body["referencePreview"] as? [String: Any], request["action"] as? String == "render" {
                let report = campaign.generationNote
                error = letteringWarning ?? copy(report.isEmpty ? "The revision could not be applied." : report,
                             "تعذر تطبيق التعديل. جرّب نصاً أقصر أو اختر تنسيقاً مختلفاً.")
            }
        } catch {
            self.error = model.language == "ar"
                ? "تعذر إكمال العملية. راجع الاتصال وحالة الإعلان، ثم أعد المحاولة."
                : error.localizedDescription
        }
    }
}

struct AssistantConversationPicker: View {
    @EnvironmentObject private var model: AppModel
    let businessID: String
    let activeID: String?
    let onClose: () -> Void
    let onSelect: (AssistantConversation?) async -> Void

    @State private var search = ""
    @State private var threads: [AssistantConversationSummary] = []
    @State private var renameTarget: AssistantConversationSummary?
    @State private var renameTitle = ""
    @State private var deleteTarget: AssistantConversationSummary?
    @State private var showRename = false
    @State private var showDelete = false
    @State private var showMemory = false
    @State private var busy = false
    @State private var error = false

    var body: some View {
        NavigationStack {
            List {
                Button {
                    perform { try await select(model.createAssistantConversation(businessID)) }
                } label: {
                    Label(copy("New conversation", "محادثة جديدة"), systemImage: "square.and.pencil")
                }
                Button { showMemory = true } label: {
                    Label(copy("Saved preferences", "التفضيلات المحفوظة"), systemImage: "person.text.rectangle")
                }
                Section(copy("Recent", "الأخيرة")) {
                    ForEach(threads.filter { !$0.archived }) { row($0) }
                }
                if threads.contains(where: { $0.archived }) {
                    Section(copy("Archived", "المؤرشفة")) { ForEach(threads.filter(\.archived)) { row($0) } }
                }
                if !search.isEmpty && threads.isEmpty && !error {
                    Text(copy("No matching conversations.", "لا توجد محادثات مطابقة."))
                        .appFont(.secondary).foregroundStyle(AppColor.mutedForeground)
                }
                if error {
                    Button(copy("Could not complete the action. Reload conversations.", "تعذّر إكمال العملية. أعد تحميل المحادثات.")) {
                        perform { try await reload() }
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(AppColor.card)
            .disabled(busy)
            .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always),
                        prompt: copy("Search conversations", "ابحث في المحادثات"))
            .overlay { if busy { ProgressView() } }
            .navigationTitle(copy("Conversations", "المحادثات"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(copy("Done", "تم"), action: onClose) } }
            .sheet(isPresented: $showMemory) { AssistantMemoryView(businessID: businessID) }
            .alert(copy("Rename conversation", "تغيير اسم المحادثة"), isPresented: $showRename) {
                TextField(copy("Title", "الاسم"), text: $renameTitle)
                Button(copy("Save", "حفظ")) {
                    guard let target = renameTarget else { return }
                    let title = renameTitle.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !title.isEmpty, title.count <= 80 else { error = true; return }
                    perform { try await edit(target, ["title": title]) }
                }
                Button(copy("Cancel", "إلغاء"), role: .cancel) {}
            }
            .alert(copy("Delete conversation?", "حذف المحادثة؟"), isPresented: $showDelete) {
                Button(copy("Delete", "حذف"), role: .destructive) {
                    guard let target = deleteTarget else { return }
                    perform {
                        try await model.deleteAssistantConversation(businessID, target.id)
                        if target.id == activeID { await onSelect(nil) }
                        try await reload()
                    }
                }
                Button(copy("Cancel", "إلغاء"), role: .cancel) {}
            } message: {
                Text(copy("Saved ads and campaign drafts stay in My Ads.", "تبقى الإعلانات والمسودات المحفوظة في إعلاناتي."))
            }
            .task(id: search) {
                do {
                    if !search.isEmpty { try await Task.sleep(for: .milliseconds(240)) }
                    try await reload()
                } catch { if !Task.isCancelled { self.error = true } }
            }
        }
        .environment(\.layoutDirection, Copy.rtl(model.language) ? .rightToLeft : .leftToRight)
    }

    private func row(_ item: AssistantConversationSummary) -> some View {
        HStack {
            Button {
                perform { try await select(model.assistantConversation(businessID, item.id)) }
            } label: {
                HStack {
                    Text(item.title).foregroundStyle(AppColor.foreground).frame(maxWidth: .infinity, alignment: .leading)
                    if item.id == activeID { Image(systemName: "checkmark").accessibilityHidden(true) }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            Menu {
                Button(copy("Rename", "تغيير الاسم")) {
                    renameTarget = item
                    renameTitle = item.title
                    showRename = true
                }
                Button(item.archived ? copy("Restore", "استعادة") : copy("Archive", "أرشفة")) {
                    perform { try await edit(item, ["archived": !item.archived]) }
                }
                Button(copy("Delete", "حذف"), role: .destructive) {
                    deleteTarget = item
                    showDelete = true
                }
            } label: {
                Image(systemName: "ellipsis.circle").padding(.leading, AppSpacing.sm)
            }
            .accessibilityLabel(copy("Conversation actions", "خيارات المحادثة"))
        }
    }

    private func copy(_ en: String, _ ar: String) -> String { Copy.text(en, ar, language: model.language) }

    private func select(_ conversation: AssistantConversation) async {
        await onSelect(conversation)
        onClose()
    }

    private func edit(_ item: AssistantConversationSummary, _ values: [String: Any]) async throws {
        let updated = try await model.editAssistantConversation(businessID, item.id, values)
        if item.id == activeID { await onSelect(updated) }
        try await reload()
    }

    private func reload() async throws {
        let requested = search
        let fetched = try await model.assistantConversations(businessID, matching: requested)
        guard !Task.isCancelled, requested == search else { return }
        error = false
        threads = fetched
    }

    private func perform(_ operation: @escaping @MainActor () async throws -> Void) {
        guard !busy else { return }
        busy = true
        error = false
        Task { @MainActor in
            defer { busy = false }
            do { try await operation() } catch { self.error = true }
        }
    }
}

struct AssistantMemoryView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    let businessID: String
    @State private var memory: AssistantMemory?
    @State private var preferredName = ""
    @State private var audience = ""
    @State private var objective = ""
    @State private var voice = ""
    @State private var noOffers = false
    @State private var saving = false
    @State private var failed = false

    var body: some View {
        NavigationStack {
            Form {
                if let memory {
                    Section(memory.businessName) {
                        memoryField(copy("Preferred name", "الاسم المفضّل"), $preferredName, hint: memory.customerName)
                        memoryField(copy("Usual audience", "الجمهور المعتاد"), $audience)
                        memoryField(copy("Usual marketing goal", "الهدف التسويقي المعتاد"), $objective)
                        memoryField(copy("Brand voice", "أسلوب العلامة"), $voice)
                        Toggle(copy("Avoid discounts and offers", "تجنّب الخصومات والعروض"), isOn: $noOffers)
                    }
                    Button(copy("Save preferences", "حفظ التفضيلات")) { Task { await save() } }.disabled(saving)
                } else if !failed {
                    ProgressView()
                }
                if failed {
                    Button(copy("Preferences could not be saved or loaded. Retry.", "تعذّر حفظ التفضيلات أو تحميلها. أعد المحاولة.")) {
                        Task { if memory == nil { await load() } else { await save() } }
                    }
                }
            }
            .navigationTitle(copy("Saved preferences", "التفضيلات المحفوظة"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(copy("Done", "تم")) { dismiss() } } }
            .task { await load() }
        }
        .environment(\.layoutDirection, Copy.rtl(model.language) ? .rightToLeft : .leftToRight)
    }

    private func memoryField(_ label: String, _ value: Binding<String>, hint: String = "") -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).appFont(.caption).foregroundStyle(AppColor.mutedForeground)
            TextField(label, text: value, prompt: Text(hint.isEmpty ? copy("Add a preference", "أضف تفضيلاً") : hint))
                .multilineTextAlignment(.leading)
        }
    }

    private func copy(_ en: String, _ ar: String) -> String { Copy.text(en, ar, language: model.language) }
    private func load() async {
        failed = false
        do {
            let fetched = try await model.assistantMemory(businessID)
            preferredName = fetched.preferences.preferredName ?? ""
            audience = fetched.preferences.audience ?? ""
            objective = fetched.preferences.objective ?? ""
            voice = fetched.preferences.voice ?? ""
            noOffers = fetched.preferences.noOffers ?? false
            memory = fetched
        } catch { failed = true }
    }

    private func save() async {
        saving = true
        failed = false
        defer { saving = false }
        do {
            _ = try await model.assistantMemory(businessID, patch: [
                "preferredName": preferredName, "audience": audience, "objective": objective, "voice": voice, "noOffers": noOffers,
            ])
            dismiss()
        } catch { failed = true }
    }
}

struct AdContactDraft {
    static let methods = ["phone", "whatsapp", "dm", "website", "none"]
    var workspace = ""
    var method = ""
    var value = ""
    var remember = true

    var normalized: String {
        let input = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard method == "phone" || method == "whatsapp" else { return input }
        return input.map { char -> String in
            if " ()-".contains(char) { return "" }
            if let n = char.wholeNumberValue, (0...9).contains(n) { return String(n) }
            return String(char)
        }.joined()
    }
    func valid(for id: String) -> Bool {
        guard workspace == id, !id.isEmpty else { return false }
        switch method {
        case "dm", "none": return value.isEmpty
        case "phone", "whatsapp": return normalized.range(of: #"^\+?[0-9]{7,15}$"#, options: .regularExpression) != nil
        case "website":
            return normalized.utf16.count <= 44 && normalized.range(
                of: #"^(?:https?://)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:/[^\s@\\?#]*)?$"#,
                options: [.regularExpression, .caseInsensitive]) != nil
        default: return false
        }
    }
    var payload: [String: Any] { ["method": method, "value": normalized, "remember": remember] }
}

struct AdContactPicker: View {
    private struct Defaults: Decodable {
        struct Saved: Decodable { let method, value: String }
        let phone, website: String
        let saved: Saved?
    }
    @EnvironmentObject private var model: AppModel
    let workspace: String
    @Binding var choice: AdContactDraft
    @State private var defaults: Defaults?
    private static let labels = [
        "ar": ["كيف بتحب الناس تتواصل معك؟", "اختر وسيلة التواصل", "اتصال هاتفي", "واتساب", "رسائل خاصة", "الموقع الإلكتروني", "بدون معلومات تواصل", "تذكّر اختياري لإعلاناتي القادمة", "راجع ما سيظهر في الإعلان", "أدخل رقماً صحيحاً أو رابط موقع قصيراً"],
        "en": ["How should people contact you?", "Choose a method", "Phone call", "WhatsApp", "Private message", "Website", "No contact details", "Remember for future ads", "Review what will appear in the ad", "Enter a valid number or a short website address"],
        "zh": ["希望客户如何联系您？", "选择联系方式", "电话", "WhatsApp", "私信", "网站", "不显示联系方式", "记住我的选择", "确认广告中的内容", "请输入有效号码或简短网址"],
        "es": ["¿Cómo te contactarán?", "Elige una opción", "Llamada", "WhatsApp", "Mensaje privado", "Sitio web", "Sin datos de contacto", "Recordar para futuros anuncios", "Revisa lo que aparecerá en el anuncio", "Introduce un número válido o una URL corta"],
        "fr": ["Comment vous contacter ?", "Choisir", "Téléphone", "WhatsApp", "Message privé", "Site web", "Sans coordonnées", "Mémoriser pour mes prochaines annonces", "Vérifiez le texte de l’annonce", "Saisissez un numéro valide ou une URL courte"],
        "ur": ["لوگ آپ سے کیسے رابطہ کریں؟", "طریقہ منتخب کریں", "فون کال", "واٹس ایپ", "نجی پیغام", "ویب سائٹ", "رابطے کی تفصیل کے بغیر", "آئندہ اشتہارات کے لیے یاد رکھیں", "اشتہار کی تفصیل چیک کریں", "درست نمبر یا مختصر ویب پتہ لکھیں"],
    ]
    private var labels: [String] { Self.labels[model.language] ?? Self.labels["en"]! }
    private var method: Binding<String> {
        Binding(get: { choice.method }, set: { newValue in
            choice.method = newValue
            if let saved = defaults?.saved, saved.method == newValue { choice.value = saved.value }
            else if newValue == "website" { choice.value = defaults?.website ?? "" }
            else if newValue == "phone" || newValue == "whatsapp" { choice.value = defaults?.phone ?? "" }
            else { choice.value = "" }
        })
    }
    var body: some View {
        VStack(alignment: .leading, spacing: AppSpacing.sm) {
            Text(labels[0]).appFont(.secondary, weight: .bold)
            Picker(labels[0], selection: method) {
                Text(labels[1]).tag("").disabled(true)
                ForEach(AdContactDraft.methods.indices, id: \.self) { index in
                    Text(labels[index + 2]).tag(AdContactDraft.methods[index])
                }
            }.pickerStyle(.menu).labelsHidden()
            if let index = AdContactDraft.methods.firstIndex(of: choice.method) {
                if ["phone", "whatsapp", "website"].contains(choice.method) {
                    TextField(choice.method == "website" ? "example.com" : "+971…", text: $choice.value)
                        .keyboardType(choice.method == "website" ? .URL : .phonePad)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                        .environment(\.layoutDirection, .leftToRight)
                        .textFieldStyle(.roundedBorder)
                        .accessibilityLabel(labels[index + 2])
                }
                if choice.valid(for: workspace) {
                    Text(labels[8]).appFont(.caption).foregroundStyle(AppColor.mutedForeground)
                    Text(labels[index + 2] + (choice.normalized.isEmpty ? "" : "  \u{2066}" + choice.normalized + "\u{2069}"))
                        .appFont(.secondary, weight: .bold)
                } else {
                    Text(labels[9]).appFont(.caption).foregroundStyle(AppColor.destructive)
                }
                Toggle(labels[7], isOn: $choice.remember).appFont(.caption)
            }
        }
        .task(id: workspace) {
            guard !workspace.isEmpty else { return }
            defaults = nil
            if choice.workspace != workspace { choice = AdContactDraft(workspace: workspace) }
            let loaded: Defaults? = try? await model.api.send("GET", "/api/ad-contact",
                query: [URLQueryItem(name: "businessId", value: workspace)])
            guard !Task.isCancelled, choice.workspace == workspace else { return }
            defaults = loaded
            if choice.method.isEmpty, let saved = loaded?.saved {
                choice.method = saved.method
                choice.value = saved.value
            }
        }
    }
}
