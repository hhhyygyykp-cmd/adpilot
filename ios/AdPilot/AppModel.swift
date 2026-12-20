import AuthenticationServices
import Foundation
import Security
import UIKit

@MainActor
final class AppModel: ObservableObject {
    @Published var customer: Customer?
    @Published var businesses: [Business] = []
    @Published var campaigns: [Campaign] = []
    @Published var campaign: Campaign?
    @Published var showCampaignDetail = false
    @Published var tab = 0
    @Published var assistantEntry: AssistantEntry = .resume
    @Published private(set) var assistantNavigationID = UUID()
    @Published var busy = false
    @Published var errorMessage: String?
    @Published var showAdmin = false
    @Published private(set) var adminLoading = false
    @Published private(set) var adminLoadFailed = false
    @Published private(set) var queueLoadFailed = false
    @Published var adminOverview: AdminOverview?
    @Published var adminCustomers: [AdminCustomer] = []
    @Published var adminCampaigns: [AdminCampaign] = []
    @Published var adminPromotions: [AdminPromotion] = []
    @Published var queue: [QueueItem] = []
    @Published var queueDestination: QueueDestination?
    @Published var agencyInstagram: AgencyInstagram?
    @Published var customerInstagram: CustomerInstagram?
    @Published var customerAnalysis: CustomerAnalysis?
    @Published var customerAds: [CustomerAd] = []
    @Published var adsLoading = false
    @Published var adsError: String?
    @Published var adsRefreshLimited = false
    @Published var adsRefreshSkipped = false
    @Published private(set) var backendError: String?
    var localTestMode: String? { APIEnvironment.isLocalSimulator ? "full-live" : nil }
    @Published private(set) var localTestRemainingUSD: Double?
    private var adsRefreshAttempted = false
    private var pendingInstagramState: String?
    private var pendingCustomerInstagram: (businessId: String, state: String)?
    private var instagramLoginSession: ASWebAuthenticationSession?
    private let instagramLoginPresenter = InstagramLoginPresenter()

    var api = APIClient()
    var language: String { customer?.preferredLanguage ?? "en" }
    var localTestLabel: String? {
        guard APIEnvironment.isLocalSimulator else { return nil }
        if backendError != nil {
            return Copy.text("Local · Backend unavailable", "محلي · الخادم غير متاح", language: language)
        }
        let title = Copy.text("Budget", "الميزانية", language: language)
        guard let remaining = localTestRemainingUSD else { return title }
        let units = Int((remaining * 1_000_000).rounded()) / 100
        let display = (Double(units) / 10_000).formatted(.currency(code: "USD").precision(.fractionLength(2...4)))
        return title + " · " + Copy.text("\(display) left", "المتبقي \(display)", language: language)
    }

    func refreshLocalTestMode() async {
        guard APIEnvironment.isLocalSimulator else { return }
        do {
            let status = try await api.liveBackendStatus(language: language)
            localTestRemainingUSD = status.budget?.remainingUsd
            backendError = nil
        } catch {
            localTestRemainingUSD = nil
            backendError = error.localizedDescription
        }
    }

    func restore() async {
        await refreshLocalTestMode()
        guard backendError == nil, let saved = Keychain.session else { return }
        api.token = saved.token
        api.csrf = saved.csrf
        do {
            let me: MePayload = try await api.send("GET", "/api/auth/me")
            customer = me.customer
            if me.customer == nil { signOutLocal() }
            else {
                await refreshLists()
                await finishPendingCustomerInstagram()
                if customer?.isAdmin == true {
                    await loadAdminDashboard()
                    await finishPendingInstagramConnect()
                }
            }
        } catch APIError.unauthorized {
            signOutLocal()
        } catch {
            // Keep the login across temporary transport failures or backend restarts.
            errorMessage = error.localizedDescription
        }
    }

    func register(name: String, email: String, password: String, language: String, accountType: String,
                  phone: String, licenseNumber: String, license: Data?) async {
        var body: [String: Any] = [
            "name": name, "email": email, "password": password,
            "language": language, "accountType": accountType
        ]
        if accountType == "company" {
            guard let license else { return }
            body["phone"] = phone
            body["licenseNumber"] = licenseNumber
            body["licenseFile"] = license.base64EncodedString()
        }
        await auth("POST", "/api/auth/register", body)
    }

    func login(email: String, password: String) async {
        await auth("POST", "/api/auth/login", ["email": email, "password": password])
    }

    func logout() async {
        busy = true
        defer { busy = false }
        _ = try? await api.data("POST", "/api/auth/logout")
        signOutLocal()
    }

    func refreshLists() async {
        do {
            let businesses: BusinessListPayload = try await api.send("GET", "/api/businesses")
            let campaigns: CampaignListPayload = try await api.send("GET", "/api/campaigns")
            self.businesses = businesses.businesses
            self.campaigns = campaigns.campaigns
        } catch is CancellationError {
            return
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func startBusiness() async -> String? {
        busy = true
        defer { busy = false }
        do {
            let payload: BusinessPayload = try await api.send("POST", "/api/businesses", body: [:])
            await refreshLists()
            return payload.business.id
        } catch {
            errorMessage = error.localizedDescription
            return nil
        }
    }

    func updateBusinessProfile(_ id: String, fields: [String: String]) async -> Business? {
        guard !fields.isEmpty else { return businesses.first { $0.id == id } }
        var body: [String: Any] = [:]
        for (key, value) in fields { body[key] = value }
        do {
            let payload: BusinessPayload = try await api.send("PATCH", "/api/businesses/\(id)", body: body)
            await refreshLists()
            return payload.business
        } catch {
            errorMessage = error.localizedDescription
            return nil
        }
    }

    func assistantBusiness(_ id: String) async throws -> Business {
        let payload: BusinessPayload = try await api.send("GET", "/api/businesses/\(id)")
        return payload.business
    }

    func assistantCatalog(_ id: String) async throws -> [CatalogProduct] {
        let payload: CatalogPayload = try await api.send("GET", "/api/businesses/\(id)/catalog")
        return payload.products
    }

    func sendBusiness(_ id: String, text: String = "", productID: String? = nil, photoID: String? = nil) async throws -> Business {
        await refreshLocalTestMode()
        defer { if localTestMode == "full-live" { Task { await refreshLocalTestMode() } } }
        var body: [String: Any] = ["text": text]
        if let productID { body["productId"] = productID }
        if let photoID { body["productPhotoAssetId"] = photoID }
        let payload: BusinessPayload = try await api.send("POST", "/api/businesses/\(id)/conversation", body: body)
        if let index = businesses.firstIndex(where: { $0.id == id }) {
            businesses[index] = payload.business
        }
        return payload.business
    }

    func startAssistant(with draft: String) {
        assistantEntry = .starter(draft)
        assistantNavigationID = UUID()
        tab = 3
    }

    func assistantConversations(_ businessID: String, matching search: String = "") async throws -> [AssistantConversationSummary] {
        let query = search.isEmpty ? [] : [URLQueryItem(name: "q", value: String(search.prefix(120)))]
        let result: AssistantConversationsPayload = try await api.send("GET", "/api/businesses/\(businessID)/conversations", query: query)
        return result.conversations
    }

    func assistantConversation(_ businessID: String, _ id: String) async throws -> AssistantConversation {
        let result: AssistantConversationPayload = try await api.send("GET", "/api/businesses/\(businessID)/conversations/\(id)")
        return result.conversation
    }

    func createAssistantConversation(_ businessID: String, campaignID: String? = nil) async throws -> AssistantConversation {
        let body: [String: Any] = campaignID.map { ["campaignId": $0] } ?? [:]
        let result: AssistantConversationPayload = try await api.send("POST", "/api/businesses/\(businessID)/conversations", body: body)
        return result.conversation
    }

    func editAssistantConversation(_ businessID: String, _ id: String, _ body: [String: Any]) async throws -> AssistantConversation {
        let result: AssistantConversationPayload = try await api.send("PATCH", "/api/businesses/\(businessID)/conversations/\(id)", body: body)
        return result.conversation
    }

    func deleteAssistantConversation(_ businessID: String, _ id: String) async throws {
        _ = try await api.data("DELETE", "/api/businesses/\(businessID)/conversations/\(id)")
    }

    func assistantMemory(_ businessID: String, patch: [String: Any]? = nil) async throws -> AssistantMemory {
        try await api.send(patch == nil ? "GET" : "PATCH", "/api/businesses/\(businessID)/memory", body: patch)
    }

    func assistantSend(_ businessID: String, threadID: String, text: String = "", productID: String? = nil,
                       photoID: String? = nil) async throws -> AssistantConversation {
        defer { if localTestMode == "full-live" { Task { await refreshLocalTestMode() } } }
        var body: [String: Any] = ["text": text, "conversationId": threadID]
        if let productID { body["productId"] = productID }
        if let photoID { body["productPhotoAssetId"] = photoID }
        let result: AssistantConversationPayload = try await api.send("POST", "/api/businesses/\(businessID)/conversation", body: body)
        return result.conversation
    }

    func openCampaignInAssistant(_ campaign: Campaign) async {
        do {
            let result = try await createAssistantConversation(campaign.businessId, campaignID: campaign.id)
            if customer?.usesPersonalWorkspace != true && activeBusiness?.id != campaign.businessId {
                _ = try await api.data("POST", "/api/businesses/\(campaign.businessId)/activate", body: [:])
            }
            await refreshLists()
            showCampaignDetail = false
            assistantEntry = .requested(result.id)
            assistantNavigationID = UUID()
            tab = 3
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func assistantCampaign(_ id: String) async throws -> Campaign {
        let payload: CampaignPayload = try await api.send("GET", "/api/campaigns/\(id)")
        return payload.campaign
    }

    func assistantCampaignAction(_ id: String, action: String, body: [String: Any] = [:]) async throws -> Campaign {
        defer { if localTestMode == "full-live" && action == "generate" { Task { await refreshLocalTestMode() } } }
        let payload: GeneratePayload = try await api.send("POST", "/api/campaigns/\(id)/\(action)", body: body, timeout: 240)
        if let status = payload.generation?.status, status == "not_started" || status == "failed" {
            throw APIError.message(payload.generation?.note ?? "The ad could not be prepared.")
        }
        return payload.campaign
    }

    func assistantAsset(_ id: String) async throws -> Data {
        try await api.data("GET", "/api/assets/\(id)")
    }

    func activateBusiness(_ id: String) async {
        do {
            let _: BusinessPayload = try await api.send("POST", "/api/businesses/\(id)/activate")
            await refreshLists()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func uploadProductPhoto(businessId: String, data: Data, filename: String) async throws -> String {
        let lower = filename.lowercased()
        let mime = lower.hasSuffix(".png") ? "image/png" : "image/jpeg"
        let response = try await api.upload(
            path: "/api/businesses/\(businessId)/assets",
            kind: "product_photo",
            filename: filename,
            mimeType: mime,
            file: data
        )
        return try JSONDecoder().decode(AssetUploadPayload.self, from: response).assetId
    }

    func uploadLogo(businessId: String, data: Data) async throws {
        _ = try await api.upload(path: "/api/businesses/\(businessId)/assets", kind: "logo", filename: "logo.png", mimeType: "image/png", file: data)
        await refreshLists()
    }

    /// Reads the hidden workspace for an individual account. A missing id means it has not been created yet.
    func fetchPersonalWorkspace() async throws -> String? {
        let payload: PersonalWorkspacePayload = try await api.send("GET", "/api/account/personal-workspace")
        return payload.workspaceID
    }

    /// Creates the hidden workspace when the account does not have one yet, and returns its id.
    func ensurePersonalWorkspace(unnamed: Bool = false) async throws -> String {
        let payload: PersonalWorkspacePayload = try await api.send("POST", "/api/account/personal-workspace", body: unnamed ? ["unnamed": true] : [:])
        guard let id = payload.workspaceID else {
            throw APIError.message(Copy.text("Couldn’t open your workspace. Try again.", "تعذّر فتح مساحة عملك. حاول مرة أخرى.", language: language))
        }
        return id
    }

    @discardableResult
    func startCampaign(prompt: String, businessId: String, productPhotoAssetId: String? = nil) async -> Bool {
        errorMessage = nil
        do {
            busy = true
            defer { busy = false }
            var body: [String: Any] = [
                "prompt": prompt,
                "businessId": businessId,
            ]
            if let productPhotoAssetId { body["productPhotoAssetId"] = productPhotoAssetId }
            let payload: CampaignPayload = try await api.send("POST", "/api/campaigns", body: body)
            campaign = payload.campaign
            tab = 0
            await refreshLists()
            return true
        } catch {
            errorMessage = error.localizedDescription
            return false
        }
    }

    func openCampaign(_ id: String) async {
        errorMessage = nil
        do {
            let payload: CampaignPayload = try await api.send("GET", "/api/campaigns/\(id)")
            campaign = payload.campaign
            showCampaignDetail = true
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func refreshCampaign(_ id: String) async {
        do {
            let payload: CampaignPayload = try await api.send("GET", "/api/campaigns/\(id)")
            guard campaign?.id == id else { return }
            campaign = payload.campaign
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func publishedReels(advertiser: String? = nil, before: String? = nil) async throws -> ReelsPayload {
        var query: [URLQueryItem] = []
        if let advertiser { query.append(URLQueryItem(name: "advertiser", value: advertiser)) }
        if let before { query.append(URLQueryItem(name: "before", value: before)) }
        return try await api.send("GET", "/api/reels", query: query)
    }

    func reelData(_ id: String) async throws -> Data {
        try await api.data("GET", "/api/reels/\(id)/media")
    }

    func advertiserProfile(_ id: String) async throws -> AdvertiserPayload {
        try await api.send("GET", "/api/reels/advertisers/\(id)")
    }

    func setReelLike(_ id: String, liked: Bool) async throws -> ReelLikePayload {
        try await api.send("PUT", "/api/reels/\(id)/like", body: ["liked": liked])
    }

    func reelComments(_ id: String, before: String? = nil) async throws -> ReelCommentsPayload {
        let query = before.map { [URLQueryItem(name: "before", value: $0)] } ?? []
        return try await api.send("GET", "/api/reels/\(id)/comments", query: query)
    }

    func postReelComment(_ id: String, commentID: UUID, text: String) async throws -> ReelCommentsPayload {
        try await api.send("POST", "/api/reels/\(id)/comments", body: ["commentId": commentID.uuidString, "text": text])
    }

    func sendCampaign(text: String) async throws {
        defer { if localTestMode == "full-live" { Task { await refreshLocalTestMode() } } }
        guard let id = campaign?.id else { return }
        let payload: CampaignPayload = try await api.send("POST", "/api/campaigns/\(id)/message", body: ["text": text])
        guard campaign?.id == id else { return }
        campaign = payload.campaign
        if let index = campaigns.firstIndex(where: { $0.id == id }) {
            campaigns[index] = payload.campaign
        }
    }

    func chooseConcept(id conceptId: String?, recommended: Bool) async {
        guard let id = campaign?.id else { return }
        errorMessage = nil
        busy = true
        defer { busy = false }
        var body: [String: Any] = [:]
        if let conceptId { body["conceptId"] = conceptId }
        if recommended { body["useRecommended"] = true }
        do {
            let payload: CampaignPayload = try await api.send("POST", "/api/campaigns/\(id)/concept", body: body)
            campaign = payload.campaign
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func confirmCampaign(contact: [String: Any]) async {
        guard let id = campaign?.id else { return }
        errorMessage = nil
        busy = true
        defer { busy = false }
        do {
            let payload: CampaignPayload = try await api.send("POST", "/api/campaigns/\(id)/confirm", body: ["adContact": contact])
            campaign = payload.campaign
            await refreshLists()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func approveCreative(id creativeId: String, caption: String, requestedAt: String?) async {
        guard let id = campaign?.id else { return }
        errorMessage = nil
        do {
            busy = true
            defer { busy = false }
            var body: [String: Any] = ["creativeId": creativeId, "caption": caption]
            if let requestedAt, !requestedAt.isEmpty { body["requestedAt"] = requestedAt }
            let payload: CampaignPayload = try await api.send("POST", "/api/campaigns/\(id)/approve", body: body)
            campaign = payload.campaign
            await refreshLists()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func withdrawPublication(_ publicationId: String) async {
        guard let id = campaign?.id else { return }
        errorMessage = nil
        busy = true
        defer { busy = false }
        do {
            let payload: CampaignPayload = try await api.send("POST", "/api/campaigns/\(id)/publication", body: [
                "action": "withdraw",
                "publicationId": publicationId,
            ])
            campaign = payload.campaign
            await refreshLists()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func generate(authorizePaid: Bool, regenerateStill: Bool = false, maximumCost: Double? = nil, contact: [String:Any] = [:]) async {
        guard !busy, let id = campaign?.id else { return }
        errorMessage = nil
        let previous = campaign
        let approvedCost = maximumCost ?? (regenerateStill ? previous?.mediaQuote?.still?.usd : previous?.mediaQuote?.totalUsd) ?? 0
        busy = true
        defer { busy = false }
        if await resumeInFlightGeneration(id, previous: previous) { return }
        do {
            guard let current = campaign, current.id == id else { return }
            let payload = try await CampaignGenerationFlow(api: api).run(
                campaign: current, authorizePaid: authorizePaid, maximumCost: approvedCost,
                regenerateStill: regenerateStill, contact: contact, onUpdate: { self.campaign = $0 }
            )
            campaign = payload.campaign
            await refreshLists()
        } catch {
            guard let apiError = error as? APIError, apiError.isGateway else {
                errorMessage = error.localizedDescription
                return
            }
            // The live proxy returns an HTML page at about 30 seconds. The ad can still finish after that.
            await applyGenerationWatch(id, previous: previous, fallbackError: apiError.localizedDescription)
        }
    }

    private func resumeInFlightGeneration(_ id: String, previous: Campaign?) async -> Bool {
        guard let payload: CampaignPayload = try? await api.send("GET", "/api/campaigns/\(id)") else { return false }
        campaign = payload.campaign
        guard generationIsInFlight(payload.campaign) else { return false }
        await applyGenerationWatch(id, previous: previous, fallbackError: "This ad is still generating. It will show here when AdPilot finishes it.")
        return true
    }

    private func applyGenerationWatch(_ id: String, previous: Campaign?, fallbackError: String) async {
        let beforeCount = previous?.creatives.count ?? 0
        guard let latest = await waitForGeneration(id, previous: previous) else {
            errorMessage = fallbackError
            return
        }
        campaign = latest
        await refreshLists()
        if latest.generationStatus == "generating" && latest.creatives.count <= beforeCount {
            errorMessage = "This ad is still generating. It will show here when AdPilot finishes it."
        } else if latest.generationStatus == "failed" && latest.creatives.count <= beforeCount && latest.generationNote.isEmpty {
            errorMessage = "AdPilot could not finish this ad."
        } else {
            errorMessage = nil
        }
    }

    private func waitForGeneration(_ id: String, previous: Campaign?) async -> Campaign? {
        let beforeCount = previous?.creatives.count ?? 0
        var sawGenerating = false
        var latestSeen: Campaign?
        for attempt in 0..<75 {
            try? await Task.sleep(nanoseconds: attempt == 0 ? 2_000_000_000 : 4_000_000_000)
            guard let payload: CampaignPayload = try? await api.send("GET", "/api/campaigns/\(id)") else { continue }
            let latest = payload.campaign
            latestSeen = latest
            if latest.creatives.count > beforeCount {
                campaign = latest
            }
            if latest.generationStatus == "generating" {
                sawGenerating = true
                continue
            }
            if latest.generationStatus == "ready" || latest.generationStatus == "failed" || latest.creatives.count > beforeCount {
                campaign = latest
                return latest
            }
            if !sawGenerating && attempt >= 2 {
                return nil
            }
        }
        guard let latestSeen else { return nil }
        if sawGenerating || latestSeen.creatives.count > beforeCount {
            campaign = latestSeen
            return latestSeen
        }
        return nil
    }

    private func generationIsInFlight(_ campaign: Campaign) -> Bool {
        guard campaign.generationStatus == "generating" else { return false }
        guard let raw = campaign.updatedAt, let date = Self.serverDate(raw) else { return true }
        return Date().timeIntervalSince(date) < 12 * 60
    }

    private static func serverDate(_ value: String) -> Date? {
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = fractional.date(from: value) { return date }
        let plain = ISO8601DateFormatter()
        plain.formatOptions = [.withInternetDateTime]
        return plain.date(from: value)
    }

    func saveProfile(name: String) async {
        do {
            let payload: AuthPayload = try await api.send("PATCH", "/api/account", body: ["name": name])
            customer = payload.customer
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func saveLanguage(_ language: String) async {
        do {
            let payload: AuthPayload = try await api.send("PATCH", "/api/account", body: ["language": language])
            customer = payload.customer
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func changePassword(current: String, new: String) async {
        do {
            let _: AuthPayload = try await api.send("PATCH", "/api/account", body: [
                "currentPassword": current,
                "newPassword": new,
            ])
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func creativeData(_ id: String) async throws -> Data {
        try await api.data("GET", "/api/creatives/\(id)")
    }

    func loadAdminDashboard() async {
        guard let owner = customer, owner.isAdmin, !adminLoading else { return }
        adminLoading = true
        adminLoadFailed = false
        defer { adminLoading = false }
        await loadAgencyQueue()
        guard customer?.id == owner.id else { return }
        do {
            let overview: AdminOverview = try await api.send("GET", "/api/admin/overview")
            let customers: AdminCustomersPayload = try await api.send("GET", "/api/admin/customers")
            let campaigns: AdminCampaignsPayload = try await api.send("GET", "/api/admin/campaigns")
            let promotions: AdminPromotionsPayload = try await api.send("GET", "/api/admin/instagram/promotions")
            guard customer?.id == owner.id, customer?.isAdmin == true else { return }
            adminOverview = overview
            adminCustomers = customers.customers
            adminCampaigns = campaigns.campaigns
            adminPromotions = promotions.promotions
        } catch {
            if customer?.id == owner.id && !Task.isCancelled { adminLoadFailed = true }
        }
    }

    func publishApproved(_ id: String, caption: String) async -> String? {
        guard customer?.isAdmin == true, !busy, agencyInstagram?.canPublish == true else { return nil }
        busy = true
        defer { busy = false }
        errorMessage = nil
        var issue: String?
        do {
            let payload: PublicationActionPayload = try await api.send(
                "POST", "/api/admin/instagram/publications/\(id)",
                body: ["action": "publish", "caption": caption], timeout: 190
            )
            let saved = payload.publication
            if saved.id != id || saved.status != "published" || (saved.igMediaId ?? "").isEmpty || (saved.permalink ?? "").isEmpty {
                issue = Copy.text("Instagram has not confirmed a link. Check the queue before trying again.",
                                  "لم يؤكد إنستغرام رابط المنشور. راجع قائمة النشر قبل المحاولة مجدداً.", language: language)
            }
        } catch { issue = error.localizedDescription }
        await loadAgencyQueue()
        return issue
    }

    func reviewPublication(_ id: String, action: String, caption: String? = nil) async {
        guard customer?.isAdmin == true else { return }
        guard action != "publish" && action != "approve_and_publish" else { return }
        errorMessage = nil
        var body: [String: Any] = ["action": action]
        if let caption { body["caption"] = caption }
        do {
            busy = true
            defer { busy = false }
            let _: PublicationActionPayload = try await api.send(
                "POST",
                "/api/admin/instagram/publications/\(id)",
                body: body
            )
            await loadAdminDashboard()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func setPaidGeneration(customerId: String, approved: Bool) async {
        guard customer?.isAdmin == true else { return }
        do {
            busy = true
            defer { busy = false }
            let _: PaidGenerationPayload = try await api.send(
                "PATCH",
                "/api/admin/customers/\(customerId)/paid-generation",
                body: ["approved": approved]
            )
            await loadAdminDashboard()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func reviewPromotion(_ id: String, action: String) async {
        guard customer?.isAdmin == true, action == "approve" || action == "cancel" else { return }
        do {
            busy = true
            defer { busy = false }
            let _: PromotionActionPayload = try await api.send(
                "POST",
                "/api/admin/instagram/promotions/\(id)",
                body: ["action": action]
            )
            await loadAdminDashboard()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func cancelPromotion(_ id: String) async {
        guard customer?.isAdmin == true else { return }
        do {
            busy = true
            defer { busy = false }
            let _: PromotionActionPayload = try await api.send(
                "POST",
                "/api/admin/instagram/promotions/\(id)",
                body: ["action": "cancel"]
            )
            await loadAdminDashboard()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func loadAgencyQueue() async {
        guard let owner = customer, owner.isAdmin else { return }
        do {
            let instagram: AgencyInstagramPayload = try await api.send("GET", "/api/admin/instagram")
            let payload: QueuePayload = try await api.send("GET", "/api/admin/instagram/publications")
            guard customer?.id == owner.id, customer?.isAdmin == true else { return }
            agencyInstagram = instagram.instagram
            queue = payload.publications
            queueDestination = payload.destination
            queueLoadFailed = false
        } catch {
            if customer?.id == owner.id && !Task.isCancelled { queueLoadFailed = true }
        }
    }

    func connectInstagram() async {
        guard customer?.isAdmin == true else { return }
        do {
            busy = true
            defer { busy = false }
            let payload: ConnectPayload = try await api.send("POST", "/api/admin/instagram/connect", body: [:])
            guard let url = URL(string: payload.url) else {
                errorMessage = "Meta did not return a login URL."
                return
            }
            openInstagramLogin(url)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func disconnectInstagram() async {
        guard customer?.isAdmin == true else { return }
        do {
            busy = true
            defer { busy = false }
            let payload: AgencyInstagramPayload = try await api.send(
                "POST",
                "/api/admin/instagram",
                body: ["action": "disconnect"]
            )
            agencyInstagram = payload.instagram
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func refreshInstagram() async {
        guard customer?.isAdmin == true else { return }
        do {
            busy = true
            defer { busy = false }
            let payload: AgencyInstagramPayload = try await api.send(
                "POST",
                "/api/admin/instagram",
                body: ["action": "refresh"]
            )
            agencyInstagram = payload.instagram
            await loadAgencyQueue()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func openInstagramLogin(_ url: URL, ephemeral: Bool = false) {
        let session = ASWebAuthenticationSession(url: url, callbackURLScheme: "adpilot") { [weak self] callback, error in
            Task { @MainActor in
                guard let self else { return }
                self.instagramLoginSession = nil
                if let callback {
                    self.handleIncomingURL(callback)
                    return
                }
                let nsError = error as NSError?
                if nsError?.domain == ASWebAuthenticationSessionError.errorDomain,
                   nsError?.code == ASWebAuthenticationSessionError.canceledLogin.rawValue {
                    return
                }
                self.errorMessage = "Instagram login was not completed. You can try Connect Instagram again."
            }
        }
        session.presentationContextProvider = instagramLoginPresenter
        session.prefersEphemeralWebBrowserSession = ephemeral
        instagramLoginSession = session
        if !session.start() {
            instagramLoginSession = nil
            errorMessage = "Instagram login could not open inside the app."
        }
    }

    func handleIncomingURL(_ url: URL) {
        guard url.scheme == "adpilot" else { return }
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        if url.host == "instagram-customer" {
            tab = 3
            let state = items.first(where: { $0.name == "state" })?.value
            let businessId = items.first(where: { $0.name == "business" })?.value
            let error = items.first(where: { $0.name == "error" })?.value
            if let error, !error.isEmpty { errorMessage = error }
            if let state, !state.isEmpty, let businessId, !businessId.isEmpty {
                pendingCustomerInstagram = (businessId, state)
                Task { await finishPendingCustomerInstagram() }
            }
            return
        }
        guard url.host == "instagram" else { return }
        if customer?.isAdmin == true { tab = 4 }
        let status = items.first(where: { $0.name == "instagram" })?.value
        let error = items.first(where: { $0.name == "error" })?.value
        let state = items.first(where: { $0.name == "state" })?.value
        if status == "pending", let state, !state.isEmpty {
            pendingInstagramState = state
            errorMessage = nil
            Task { await finishPendingInstagramConnect() }
            return
        }
        if status == "connected" {
            errorMessage = nil
        } else if let error, !error.isEmpty {
            errorMessage = error
        }
        Task { await loadAgencyQueue() }
    }

    func customerInstagramProfile(_ businessId: String) async -> CustomerInstagramPayload? {
        try? await api.send("GET", "/api/businesses/\(businessId)/instagram")
    }

    func loadCustomerInstagram(_ businessId: String) async {
        let owner = customer?.id
        customerInstagram = nil
        customerAnalysis = nil
        do {
            let payload: CustomerInstagramPayload = try await api.send("GET", "/api/businesses/\(businessId)/instagram")
            guard !Task.isCancelled, customer?.id == owner else { return }
            customerInstagram = payload.instagram
            customerAnalysis = payload.analysis
        } catch is CancellationError {
            return
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func connectCustomerInstagram(_ businessId: String) async {
        do {
            busy = true
            defer { busy = false }
            let payload: ConnectPayload = try await api.send("POST", "/api/businesses/\(businessId)/instagram/connect", body: [:])
            guard let url = URL(string: payload.url), isCustomerAnalysisLogin(url) else {
                errorMessage = "This connection has to open Meta’s business login for analysis. It is not the publishing account."
                return
            }
            openInstagramLogin(url, ephemeral: true)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    /// Customer connect opens the analysis configuration. Agency publishing uses a different configuration.
    func isCustomerAnalysisLogin(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == "https",
              url.host?.lowercased() == "www.facebook.com",
              url.path == "/v22.0/dialog/oauth"
        else { return false }
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        guard items.contains(where: { $0.name == "config_id" && ($0.value?.isEmpty == false) }) else { return false }
        if items.contains(where: { $0.name == "scope" }) { return false }
        let raw = url.absoluteString.lowercased()
        if raw.contains("instagram.com/oauth") || raw.contains("/api/admin/instagram") { return false }
        return true
    }

    func completeCustomerInstagram(_ businessId: String, state: String) async {
        do {
            busy = true
            defer { busy = false }
            let payload: CustomerInstagramPayload = try await api.send(
                "POST",
                "/api/businesses/\(businessId)/instagram/complete",
                body: ["state": state]
            )
            customerInstagram = payload.instagram
            customerAnalysis = payload.analysis
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func analyzeCustomerInstagram(_ businessId: String) async {
        do {
            busy = true
            defer { busy = false }
            let payload: CustomerInstagramPayload = try await api.send(
                "POST",
                "/api/businesses/\(businessId)/instagram",
                body: ["action": "analyze"]
            )
            customerInstagram = payload.instagram
            customerAnalysis = payload.analysis
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func confirmCustomerInstagram(_ businessId: String, analysisId: String, inferred: InferredInsights) async {
        do {
            busy = true
            defer { busy = false }
            let payload: CustomerInstagramPayload = try await api.send(
                "POST",
                "/api/businesses/\(businessId)/instagram",
                body: ["action": "confirm", "analysisId": analysisId, "inferred": inferred.asBody()]
            )
            customerInstagram = payload.instagram
            customerAnalysis = payload.analysis
            await refreshLists()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func disconnectCustomerInstagram(_ businessId: String) async {
        do {
            busy = true
            defer { busy = false }
            let payload: CustomerInstagramPayload = try await api.send(
                "POST",
                "/api/businesses/\(businessId)/instagram",
                body: ["action": "disconnect"]
            )
            customerInstagram = payload.instagram
            customerAnalysis = payload.analysis
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func finishPendingCustomerInstagram() async {
        guard let pending = pendingCustomerInstagram else { return }
        pendingCustomerInstagram = nil
        await completeCustomerInstagram(pending.businessId, state: pending.state)
        await loadCustomerInstagram(pending.businessId)
    }

    func completeInstagramConnect(_ state: String) async {
        guard customer?.isAdmin == true else { return }
        do {
            busy = true
            defer { busy = false }
            let payload: AgencyInstagramPayload = try await api.send(
                "POST",
                "/api/admin/instagram/complete",
                body: ["state": state]
            )
            agencyInstagram = payload.instagram
            await loadAgencyQueue()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func finishPendingInstagramConnect() async {
        guard customer?.isAdmin == true, let state = pendingInstagramState, !state.isEmpty else { return }
        pendingInstagramState = nil
        await completeInstagramConnect(state)
    }

    func authorizeQueueItem(_ id: String, caption: String) async {
        guard customer?.isAdmin == true else { return }
        errorMessage = nil
        do {
            busy = true
            defer { busy = false }
            let _: PublicationActionPayload = try await api.send(
                "POST",
                "/api/admin/instagram/publications/\(id)",
                body: ["action": "authorize", "caption": caption]
            )
            await loadAgencyQueue()
        } catch {
            let publishError = error.localizedDescription
            await loadAgencyQueue()
            errorMessage = publishError
        }
    }

    var activeBusiness: Business? {
        businesses.first { $0.isActive } ?? businesses.first
    }

    private func auth(_ method: String, _ path: String, _ body: [String: Any]) async {
        Keyboard.dismiss()
        busy = true
        defer { busy = false }
        do {
            let payload: AuthPayload = try await api.send(method, path, body: body)
            guard let token = payload.token, let csrf = payload.csrf, !token.isEmpty, !csrf.isEmpty else {
                errorMessage = "The server did not start a phone session."
                return
            }
            api.token = token
            api.csrf = csrf
            Keychain.session = StoredSession(token: token, csrf: csrf)
            customer = payload.customer
            await refreshLists()
            await finishPendingCustomerInstagram()
            if customer?.isAdmin == true {
                await loadAgencyQueue()
                await finishPendingInstagramConnect()
            }
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func openAdsDashboard() async {
        await loadAds(refresh: false)
        if !adsRefreshAttempted {
            await loadAds(refresh: true)
        }
    }

    func loadAds(refresh: Bool) async {
        if customerAds.isEmpty { adsLoading = true }
        defer { adsLoading = false }
        do {
            let payload: AdsDashboardPayload
            if refresh {
                payload = try await api.send("POST", "/api/ads/dashboard/refresh", timeout: 55)
                adsRefreshAttempted = true
            } else {
                payload = try await api.send("GET", "/api/ads/dashboard")
            }
            customerAds = payload.ads
            adsRefreshLimited = payload.refreshLimited
            adsRefreshSkipped = payload.refreshSkipped
            adsError = nil
        } catch {
            adsError = error.localizedDescription
        }
    }

    private func signOutLocal() {
        api.token = nil
        api.csrf = nil
        Keychain.session = nil
        customer = nil
        showAdmin = false
        adminOverview = nil
        adminCustomers = []
        adminCampaigns = []
        adminPromotions = []
        adminLoadFailed = false
        queueLoadFailed = false
        businesses = []
        campaigns = []
        campaign = nil
        assistantEntry = .resume
        queue = []
        queueDestination = nil
        agencyInstagram = nil
        customerInstagram = nil
        customerAnalysis = nil
        customerAds = []
        adsLoading = false
        adsError = nil
        adsRefreshLimited = false
        adsRefreshSkipped = false
        adsRefreshAttempted = false
        pendingInstagramState = nil
        pendingCustomerInstagram = nil
        tab = 0
    }
}

struct StoredSession: Codable {
    var token: String
    var csrf: String
}

private struct PersonalWorkspacePayload: Decodable {
    var id: String?

    var workspaceID: String? {
        let trimmed = id?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return trimmed.isEmpty ? nil : trimmed
    }
}

final class InstagramLoginPresenter: NSObject, ASWebAuthenticationPresentationContextProviding {
    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        let scene = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .first { $0.activationState == .foregroundActive }
        return scene?.windows.first { $0.isKeyWindow } ?? scene?.windows.first ?? ASPresentationAnchor()
    }
}

enum Keychain {
    private static let service = "app.adpilot.ios"
    private static let account: String = {
        if APIEnvironment.isLocalSimulator { return "local-full-live-session" }
        let host = APIEnvironment.baseURL.host?.lowercased() ?? ""
        return host == "adpilot.apps.grok.bot" ? "session" : "session." + host
    }()

    static var session: StoredSession? {
        get {
            let query: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: service,
                kSecAttrAccount as String: account,
                kSecReturnData as String: true,
                kSecMatchLimit as String: kSecMatchLimitOne,
            ]
            var item: CFTypeRef?
            guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
                  let data = item as? Data else { return nil }
            return try? JSONDecoder().decode(StoredSession.self, from: data)
        }
        set {
            let base: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: service,
                kSecAttrAccount as String: account,
            ]
            SecItemDelete(base as CFDictionary)
            guard let newValue, let data = try? JSONEncoder().encode(newValue) else { return }
            var query = base
            query[kSecValueData as String] = data
            SecItemAdd(query as CFDictionary, nil)
        }
    }
}
