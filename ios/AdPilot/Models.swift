import Foundation

struct Customer: Decodable, Identifiable, Equatable {
    let id: String
    var email: String
    var name: String
    var preferredLanguage: String
    var accountType: String
    var paidGenerationApproved: Bool
    var isAdmin: Bool
    var createdAt: String

    var usesPersonalWorkspace: Bool { accountType == "individual" }

    enum CodingKeys: String, CodingKey {
        case id, email, name, preferredLanguage, accountType, isAdmin, createdAt, paidGenerationApproved
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        email = try c.decode(String.self, forKey: .email)
        name = try c.decode(String.self, forKey: .name)
        preferredLanguage = try c.decode(String.self, forKey: .preferredLanguage)
        accountType = (try c.decodeIfPresent(String.self, forKey: .accountType)) ?? "company"
        paidGenerationApproved = (try? c.decode(Bool.self, forKey: .paidGenerationApproved)) ?? false
        isAdmin = try c.decode(Bool.self, forKey: .isAdmin)
        createdAt = try c.decode(String.self, forKey: .createdAt)
    }
}

struct PublishedReel: Decodable, Identifiable {
    let id: String
    let kind: String
    let caption: String
    let advertiserId: String
    let advertiserName: String
    let orderUrl: URL?
    var liked: Bool?
    var likeCount: Int?
    var commentCount: Int?

    var shareURL: URL { APIEnvironment.baseURL.appendingPathComponent("reels").appendingPathComponent(id) }
}

struct ReelsPayload: Decodable { let reels: [PublishedReel]; let next: String? }
struct ReelLikePayload: Decodable { let liked: Bool; let likeCount: Int }
struct ReelComment: Decodable, Identifiable {
    let id: String
    let body: String
    let author: String
    let createdAt: String
}
struct ReelCommentsPayload: Decodable { let comments: [ReelComment]; let next: String?; let commentCount: Int }
struct AdvertiserPayload: Decodable {
    let name: String
    let isIndividual: Bool
    let orderUrl: URL?
    let products: [CatalogProduct]
    let reels: [PublishedReel]
    let next: String?
}

struct CatalogProduct: Decodable, Identifiable {
    let id: String
    let name: String
    let description: String
    let photoAssetId: String?
    let verifiedFacts: [String]?
}
struct CatalogPayload: Decodable { let storefrontUrl: String; let products: [CatalogProduct] }

struct AuthPayload: Decodable {
    var customer: Customer
    var token: String?
    var csrf: String?
}

struct MePayload: Decodable {
    var customer: Customer?
}

struct SavedAdPreview: Decodable, Identifiable {
    var campaignId: String
    var creativeId: String
    var id: String { creativeId }
}

struct ChatMessage: Decodable, Identifiable {
    let id: String
    var role: String
    var text: String
    var at: String
    var field: String?
    var skipped: Bool?
    var advertisements: [SavedAdPreview]?
    var reviewCampaignId: String?
}

// Resolve one destination before the chat becomes interactive. Never pick an
// unrelated conversation just because it was the last one updated on the server.
enum AssistantEntry: Equatable {
    case resume
    case starter(String)
    case requested(String)

    func resolve(current: AssistantConversation?, savedID: String?,
                 fetch: (String) async throws -> AssistantConversation,
                 create: () async throws -> AssistantConversation) async throws -> AssistantConversation? {
        switch self {
        case .starter: return try await create()
        case .requested(let id): return try await fetch(id)
        case .resume:
            guard let id = current?.id ?? savedID else { return nil }
            do { return try await fetch(id) }
            catch APIError.conversationMissing { return nil }
        }
    }
}

struct AssistantConversationSummary: Decodable, Identifiable {
    let id: String
    var title: String
    var campaignId: String?
    var archived: Bool
    var updatedAt: String
}

struct AssistantConversation: Decodable, Identifiable {
    let id: String
    var title: String
    var messages: [ChatMessage]
    var campaignId: String?
    var archived: Bool
}

struct AssistantConversationPayload: Decodable { var conversation: AssistantConversation }
struct AssistantConversationsPayload: Decodable { var conversations: [AssistantConversationSummary] }

struct AssistantMemory: Decodable {
    var customerName: String
    var businessName: String
    var preferences: Preferences

    struct Preferences: Decodable {
        var preferredName: String?
        var audience: String?
        var objective: String?
        var voice: String?
        var noOffers: Bool?
    }
}

struct OnboardingState: Decodable {
    var messages: [ChatMessage]
    var awaiting: String?
    var marketingDraftId: String? = nil
}

struct AssetCounts: Decodable {
    var logo: Int?
    var productPhoto: Int?
}

struct AssetUploadPayload: Decodable {
    let assetId: String
}

struct Business: Decodable, Identifiable {
    let id: String
    var name: String
    var category: String
    var description: String
    var productsServices: String
    var targetCustomers: String
    var location: String
    var website: String
    var publicContact: String
    var brandPersonality: String
    var marketingGoals: String
    var isActive: Bool
    var personalWorkspace: Bool?
    var onboardingComplete: Bool
    var onboardingState: OnboardingState
    var assetCounts: AssetCounts?

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = c.str(.name)
        category = c.str(.category)
        description = c.str(.description)
        productsServices = c.str(.productsServices)
        targetCustomers = c.str(.targetCustomers)
        location = c.str(.location)
        website = c.str(.website)
        publicContact = c.str(.publicContact)
        brandPersonality = c.str(.brandPersonality)
        marketingGoals = c.str(.marketingGoals)
        personalWorkspace = try? c.decode(Bool.self, forKey: .personalWorkspace)
        isActive = (try? c.decode(Bool.self, forKey: .isActive)) ?? false
        onboardingComplete = (try? c.decode(Bool.self, forKey: .onboardingComplete)) ?? false
        onboardingState = (try? c.decode(OnboardingState.self, forKey: .onboardingState))
            ?? OnboardingState(messages: [], awaiting: "name")
        assetCounts = try? c.decode(AssetCounts.self, forKey: .assetCounts)
    }

    enum CodingKeys: String, CodingKey {
        case id, name, category, description, productsServices, targetCustomers, location
        case website, publicContact, brandPersonality, marketingGoals
        case personalWorkspace, isActive, onboardingComplete, onboardingState, assetCounts
    }
}

struct Concept: Decodable, Identifiable {
    let id: String
    var title: String
    var hook: String
    var headline: String
    var supportingCopy: String
    var coreMessage: String
    var audienceBenefit: String
    var creativeDirection: String
    var recommendedFormat: String
    var cta: String

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        title = c.str(.title)
        hook = c.str(.hook)
        headline = c.str(.headline)
        supportingCopy = c.str(.supportingCopy)
        coreMessage = c.str(.coreMessage)
        audienceBenefit = c.str(.audienceBenefit)
        creativeDirection = c.str(.creativeDirection)
        recommendedFormat = c.str(.recommendedFormat)
        cta = c.str(.cta)
    }

    enum CodingKeys: String, CodingKey {
        case id, title, hook, headline, supportingCopy, coreMessage, audienceBenefit, creativeDirection, recommendedFormat, cta
    }
}

struct ConceptSet: Decodable {
    var concepts: [Concept]
    var recommendedId: String?
    var recommendationReason: String
    var selectedId: String?
    var chosenBy: String?
}

struct Creative: Decodable, Identifiable {
    let id: String
    var kind: String
    var provider: String?
    var fidelityReviewed: Bool?
    var previewApproved: Bool?
    var note: String
    var mimeType: String
    var originalName: String

    var isAssistantPreview: Bool { provider == "reference-image-preview" || provider == "sunburst-text-preview" }
}

struct InsightValues: Decodable {
    var views: Int?
    var impressions: Int?
    var reach: Int?
    var likes: Int?
    var comments: Int?
    var shares: Int?
    var saves: Int?
}

struct Publication: Decodable, Identifiable {
    let id: String
    var creativeId: String
    var kind: String
    var caption: String
    var requestedAt: String?
    var customerApprovedAt: String?
    var adminAuthorized: Bool
    var status: String
    var igMediaId: String?
    var permalink: String?
    var publishedAt: String?
    var lastError: String
    var insights: InsightValues?
    var insightsUnavailable: String?
}

struct QuoteLine: Decodable {
    var label: String
    var usd: Double
    var remaining: Int?
    var limit: Int?
    var seconds: Int?
}

struct ReferenceEditQuote: Decodable, Equatable {
    let model: String
    let label: String
    let usd: Double
    let available: Bool
    var illustrative: Bool?
}

struct MediaQuote: Decodable {
    var referenceEdit: ReferenceEditQuote?
    var textImage: ReferenceEditQuote?
    var imageBlocker: String?
    var keyConfigured: Bool
    var waitingForKey: Bool
    var wantsVideo: Bool
    var chargesStill: Bool?
    var chargesVideo: Bool?
    var totalUsd: Double
    var still: QuoteLine?
    var video: QuoteLine?
}

struct ReferenceRenderCopy: Decodable {
    var headline: String
    var supportingCopy: String
    var elements: Elements?
    var look: String?
    struct Elements: Decodable {
        var headline: Bool
        var support: Bool
        var cta: Bool
    }
}

struct AssistantBrief: Decodable {
    struct Subject: Decodable { var name: String }
    var subject: Subject?
    var headline: String
    var supportingCopy: String?
    var objective: String
    var audience: String
    var cta: String
}

struct DraftCalendar: Decodable {
    var strategyTitle: String
    var entries: [Entry]

    struct Entry: Decodable, Identifiable {
        var date: String
        var products: [String]
        var objective: String
        var format: String
        var concept: String
        var copyDirection: String
        var visualDirection: String
        var id: String { date }
    }
}

struct Campaign: Decodable, Identifiable {
    let id: String
    var businessId: String
    var businessName: String?
    var status: String
    var originalPrompt: String
    var creativeSource: String?
    var productPhotoAssetId: String?
    var referenceAssetIds: [String]
    var productName: String?
    var offer: String?
    var objective: String?
    var conversation: [ChatMessage]
    var conceptSet: ConceptSet?
    var creatives: [Creative]
    var publications: [Publication]
    var suggestedCaption: String?
    var generationStatus: String
    var generationNote: String
    var hasSavedReference: Bool
    var mediaQuote: MediaQuote?
    var awaiting: String?
    var updatedAt: String?
    var contentCalendar: DraftCalendar?
    var assistantBrief: AssistantBrief?
    var contactLine: String?
    var referenceRenderCopy: ReferenceRenderCopy?
    var assistantProductIDs: [String]
    var pendingVisualRevision = false

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        businessId = c.str(.businessId)
        businessName = try? c.decode(String.self, forKey: .businessName)
        status = c.str(.status)
        originalPrompt = c.str(.originalPrompt)
        creativeSource = try? c.decode(String.self, forKey: .creativeSource)
        productPhotoAssetId = try? c.decode(String.self, forKey: .productPhotoAssetId)
        referenceAssetIds = (try? c.decode([String].self, forKey: .referenceAssetIds)) ?? productPhotoAssetId.map { [$0] } ?? []
        productName = try? c.decode(String.self, forKey: .productName)
        offer = try? c.decode(String.self, forKey: .offer)
        objective = try? c.decode(String.self, forKey: .objective)
        conversation = (try? c.decode([ChatMessage].self, forKey: .conversation)) ?? []
        conceptSet = try? c.decode(ConceptSet.self, forKey: .conceptSet)
        creatives = (try? c.decode([Creative].self, forKey: .creatives)) ?? []
        publications = (try? c.decode([Publication].self, forKey: .publications)) ?? []
        suggestedCaption = try c.decodeIfPresent(String.self, forKey: .suggestedCaption)
        generationStatus = c.str(.generationStatus)
        generationNote = c.str(.generationNote)
        hasSavedReference = (try? c.decode(Bool.self, forKey: .hasSavedReference)) ?? false
        mediaQuote = try? c.decode(MediaQuote.self, forKey: .mediaQuote)
        awaiting = try? c.decode(String.self, forKey: .awaiting)
        updatedAt = try? c.decode(String.self, forKey: .updatedAt)
        struct Preferences: Decodable {
            var productIds: [String]?
            var pendingVisualRevision: Bool?
        }
        struct Plan: Decodable {
            var contentCalendar: DraftCalendar?
            struct Contact: Decodable { let line: String }
            var adContact: Contact?
            var creativeBrief: AssistantBrief?
            var referenceRenderCopy: ReferenceRenderCopy?
            var campaignPreferences: Preferences?
        }
        let plan = try? c.decode(Plan.self, forKey: .marketingPlan)
        contentCalendar = plan?.contentCalendar
        assistantBrief = plan?.creativeBrief
        contactLine = plan?.adContact?.line
        referenceRenderCopy = plan?.referenceRenderCopy
        assistantProductIDs = plan?.campaignPreferences?.productIds ?? []
        pendingVisualRevision = plan?.campaignPreferences?.pendingVisualRevision == true
    }

    enum CodingKeys: String, CodingKey {
        case hasSavedReference, referenceAssetIds
        case id, businessId, businessName, status, originalPrompt, creativeSource, productPhotoAssetId, productName, offer, objective
        case conversation, conceptSet, creatives, publications, suggestedCaption, generationStatus, generationNote, mediaQuote, awaiting, updatedAt, marketingPlan
    }

    func localizedGenerationNote(language: String) -> String {
        guard language == "ar" else { return generationNote }
        switch generationStatus {
        case "review_required":
            return creatives.isEmpty ? "الصورة محفوظة. عدّل التنسيق لإكمال المعاينة." : "قارن الإعلان بالصور الأصلية قبل اعتماده."
        case "ready": return "الإعلان جاهز للمعاينة."
        case "generating": return "جارٍ تجهيز الإعلان…"
        case "failed": return "تعذر تجهيز الإعلان. راجع حالة الصورة والتكلفة قبل المحاولة مجدداً."
        default: return "راجع حالة الإعلان وحاول مجدداً."
        }
    }

    var title: String {
        let named = productName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return named.isEmpty ? originalPrompt : named
    }

    var displayName: String {
        if let subject = assistantBrief?.subject?.name, !subject.isEmpty { return subject }
        let named = productName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if !named.isEmpty { return named }
        let prompt = originalPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
        if prompt.count > 42 { return String(prompt.prefix(42)) + "…" }
        if !prompt.isEmpty { return prompt }
        let business = businessName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return business.isEmpty ? "Ad" : business
    }
}

struct QueueItem: Decodable, Identifiable {
    let id: String
    var creativeId: String
    var kind: String
    var caption: String
    var customerApprovedAt: String?
    var adminAuthorized: Bool
    var status: String
    var lastError: String
    var customerEmail: String
    var customerName: String
    var businessName: String
    var productName: String?

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        creativeId = c.str(.creativeId)
        kind = c.str(.kind)
        caption = c.str(.caption)
        customerApprovedAt = try? c.decode(String.self, forKey: .customerApprovedAt)
        adminAuthorized = (try? c.decode(Bool.self, forKey: .adminAuthorized)) ?? false
        status = c.str(.status)
        lastError = c.str(.lastError)
        customerEmail = c.str(.customerEmail)
        customerName = c.str(.customerName)
        businessName = c.str(.businessName)
        productName = try? c.decode(String.self, forKey: .productName)
        permalink = try? c.decode(String.self, forKey: .permalink)
        scheduledFor = try? c.decode(String.self, forKey: .scheduledFor)
        scheduleZone = try? c.decode(String.self, forKey: .scheduleZone)
        destinationUsername = try? c.decode(String.self, forKey: .destinationUsername)
        insights = try? c.decode(PublicationInsights.self, forKey: .insights)
    }

    var permalink: String?
    var verifiedPublication: Bool { status == "published" && !(permalink ?? "").isEmpty }
    var scheduledFor: String?
    var scheduleZone: String?
    var destinationUsername: String?
    var insights: PublicationInsights?

    enum CodingKeys: String, CodingKey {
        case id, creativeId, kind, caption, customerApprovedAt, adminAuthorized, status, lastError
        case customerEmail, customerName, businessName, productName
        case permalink, scheduledFor, scheduleZone, destinationUsername, insights
    }
}

struct PublicationInsights: Decodable {
    var views: Int?
    var impressions: Int?
    var reach: Int?
    var likes: Int?
    var comments: Int?
    var shares: Int?
    var saves: Int?
}

struct AdminOverview: Decodable {
    struct Counts: Decodable {
        var customers: Int
        var businesses: Int
        var campaigns: Int
        var pendingPublications: Int
        var promotionRequests: Int
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            customers = (try? c.decode(Int.self, forKey: .customers)) ?? 0
            businesses = (try? c.decode(Int.self, forKey: .businesses)) ?? 0
            campaigns = (try? c.decode(Int.self, forKey: .campaigns)) ?? 0
            pendingPublications = (try? c.decode(Int.self, forKey: .pendingPublications)) ?? 0
            promotionRequests = (try? c.decode(Int.self, forKey: .promotionRequests)) ?? 0
        }
        enum CodingKeys: String, CodingKey {
            case customers, businesses, campaigns, pendingPublications, promotionRequests
        }
    }
    var counts: Counts
}

struct AdminCustomer: Decodable, Identifiable {
    let id: String
    var email: String
    var name: String
    var isAdmin: Bool
    var paidGenerationApproved: Bool
}

struct AdminCampaign: Decodable, Identifiable {
    let id: String
    var status: String
    var productName: String?
    var customerEmail: String
    var businessName: String
    var updatedAt: String
    var creativeId: String?

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        status = c.str(.status)
        productName = try? c.decode(String.self, forKey: .productName)
        customerEmail = c.str(.customerEmail)
        businessName = c.str(.businessName)
        updatedAt = c.str(.updatedAt)
        creativeId = try? c.decode(String.self, forKey: .creativeId)
    }

    enum CodingKeys: String, CodingKey {
        case id, status, productName, customerEmail, businessName, updatedAt, creativeId
    }
}

struct AdminCustomersPayload: Decodable { var customers: [AdminCustomer] }
struct AdminCampaignsPayload: Decodable { var campaigns: [AdminCampaign] }
struct AdminPromotionsPayload: Decodable { var promotions: [AdminPromotion] }
struct PaidGenerationPayload: Decodable { var paidGenerationApproved: Bool }
struct PromotionActionPayload: Decodable { var promotion: AdminPromotion }

struct AdminPromotion: Decodable, Identifiable {
    let id: String
    var customerEmail: String
    var businessName: String
    var productName: String?
    var objective: String
    var geo: String
    var durationDays: Int
    var budgetAmount: Double
    var budgetCurrency: String
    var budgetMode: String
    var status: String
    var metaCampaignId: String?
}

struct QueueDestination: Decodable {
    var username: String?
    var igUserId: String?
    var targetUsername: String?
}

struct QueuePayload: Decodable {
    var publications: [QueueItem]
    var destination: QueueDestination?
}

struct AgencyInstagram: Decodable {
    var configured: Bool
    var publishingEnabled: Bool
    private var serverAllowsPublishing: Bool
    var status: String
    var username: String?
    var igUserId: String?
    var permissions: [String]
    var lastError: String
    var targetUsername: String?

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        configured = (try? c.decode(Bool.self, forKey: .configured)) ?? false
        publishingEnabled = (try? c.decode(Bool.self, forKey: .publishingEnabled)) ?? false
        serverAllowsPublishing = (try? c.decode(Bool.self, forKey: .canPublish)) ?? false
        status = c.str(.status)
        username = try? c.decode(String.self, forKey: .username)
        igUserId = try? c.decode(String.self, forKey: .igUserId)
        permissions = (try? c.decode([String].self, forKey: .permissions)) ?? []
        lastError = c.str(.lastError)
        targetUsername = try? c.decode(String.self, forKey: .targetUsername)
    }

    enum CodingKeys: String, CodingKey {
        case configured, publishingEnabled, canPublish
        case status, username, igUserId, permissions, lastError, targetUsername
    }

    var handle: String {
        let raw = (username ?? targetUsername ?? "adpilot.ae").trimmingCharacters(in: .whitespacesAndNewlines)
        if raw.isEmpty { return "@adpilot.ae" }
        return raw.hasPrefix("@") ? raw : "@\(raw)"
    }

    var canPublish: Bool {
        serverAllowsPublishing && status == "connected" && permissions.contains("instagram_content_publish")
    }
}

struct AgencyInstagramPayload: Decodable { var instagram: AgencyInstagram }
struct PublicationActionPayload: Decodable { var publication: Publication }
struct OfficialIntakePayload: Decodable {
    var publication: Publication
    var published: Bool
    var permalink: String?
}
struct ConnectPayload: Decodable { var url: String }

struct CustomerInstagram: Decodable {
    var status: String
    var username: String?
    var name: String?
    var biography: String?
    var lastError: String
    var accessNote: String
    var appReviewNote: String
    var canPublish: Bool

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        status = c.str(.status)
        username = try? c.decode(String.self, forKey: .username)
        name = try? c.decode(String.self, forKey: .name)
        biography = try? c.decode(String.self, forKey: .biography)
        lastError = c.str(.lastError)
        accessNote = c.str(.accessNote)
        appReviewNote = c.str(.appReviewNote)
        canPublish = (try? c.decode(Bool.self, forKey: .canPublish)) ?? false
    }

    enum CodingKeys: String, CodingKey {
        case status, username, name, biography, lastError, accessNote, appReviewNote, canPublish
    }
}

struct InstagramInsightsNote: Decodable {
    var available: Bool?
    var note: String?
}

struct InstagramRetrieved: Decodable {
    var insights: InstagramInsightsNote?
}

struct InferredInsights: Decodable {
    var overview: String
    var productsServices: String
    var brandPersonality: String
    var visualIdentity: String
    var contentThemes: String
    var audience: String
    var opportunities: String
    var recommendedApproaches: String
    var confidence: String
    var preliminary: Bool
    var visionUsed: Bool

    init(
        overview: String,
        productsServices: String,
        brandPersonality: String,
        visualIdentity: String,
        contentThemes: String,
        audience: String,
        opportunities: String,
        recommendedApproaches: String,
        confidence: String,
        preliminary: Bool,
        visionUsed: Bool
    ) {
        self.overview = overview
        self.productsServices = productsServices
        self.brandPersonality = brandPersonality
        self.visualIdentity = visualIdentity
        self.contentThemes = contentThemes
        self.audience = audience
        self.opportunities = opportunities
        self.recommendedApproaches = recommendedApproaches
        self.confidence = confidence
        self.preliminary = preliminary
        self.visionUsed = visionUsed
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        overview = c.str(.overview)
        productsServices = c.str(.productsServices)
        brandPersonality = c.str(.brandPersonality)
        visualIdentity = c.str(.visualIdentity)
        contentThemes = c.str(.contentThemes)
        audience = c.str(.audience)
        opportunities = c.str(.opportunities)
        recommendedApproaches = c.str(.recommendedApproaches)
        confidence = c.str(.confidence)
        preliminary = (try? c.decode(Bool.self, forKey: .preliminary)) ?? false
        visionUsed = (try? c.decode(Bool.self, forKey: .visionUsed)) ?? false
    }

    enum CodingKeys: String, CodingKey {
        case overview, productsServices, brandPersonality, visualIdentity, contentThemes
        case audience, opportunities, recommendedApproaches, confidence, preliminary, visionUsed
    }

    func asBody() -> [String: Any] {
        [
            "overview": overview,
            "productsServices": productsServices,
            "brandPersonality": brandPersonality,
            "visualIdentity": visualIdentity,
            "contentThemes": contentThemes,
            "audience": audience,
            "opportunities": opportunities,
            "recommendedApproaches": recommendedApproaches,
        ]
    }
}

struct CustomerAnalysis: Decodable {
    var id: String?
    var status: String
    var inferred: InferredInsights?
    var retrieved: InstagramRetrieved?
    var visionUsed: Bool
    var mediaCount: Int
    var lastError: String

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try? c.decode(String.self, forKey: .id)
        status = c.str(.status)
        inferred = try? c.decode(InferredInsights.self, forKey: .inferred)
        retrieved = try? c.decode(InstagramRetrieved.self, forKey: .retrieved)
        visionUsed = (try? c.decode(Bool.self, forKey: .visionUsed)) ?? false
        mediaCount = (try? c.decode(Int.self, forKey: .mediaCount)) ?? 0
        lastError = c.str(.lastError)
    }

    enum CodingKeys: String, CodingKey {
        case id, status, inferred, retrieved, visionUsed, mediaCount, lastError
    }
}

struct CustomerInstagramPayload: Decodable {
    var instagram: CustomerInstagram
    var analysis: CustomerAnalysis?
}

struct MeasuredMetric: Decodable {
    var available: Bool
    var value: Int?

    var count: Int? {
        guard available, let value, value >= 0 else { return nil }
        return value
    }

    init(available: Bool, value: Int?) {
        self.available = available
        self.value = value
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        available = (try? c.decode(Bool.self, forKey: .available)) ?? false
        value = try? c.decode(Int.self, forKey: .value)
    }

    enum CodingKeys: String, CodingKey { case available, value }

    static let unavailable = MeasuredMetric(available: false, value: nil)
}

struct AdMetricSet: Decodable {
    var views: MeasuredMetric
    var clicks: MeasuredMetric
    var reach: MeasuredMetric
    var saves: MeasuredMetric
    var shares: MeasuredMetric
    var likes: MeasuredMetric
    var comments: MeasuredMetric
    var impressions: MeasuredMetric

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        views = (try? c.decode(MeasuredMetric.self, forKey: .views)) ?? .unavailable
        clicks = (try? c.decode(MeasuredMetric.self, forKey: .clicks)) ?? .unavailable
        reach = (try? c.decode(MeasuredMetric.self, forKey: .reach)) ?? .unavailable
        saves = (try? c.decode(MeasuredMetric.self, forKey: .saves)) ?? .unavailable
        shares = (try? c.decode(MeasuredMetric.self, forKey: .shares)) ?? .unavailable
        likes = (try? c.decode(MeasuredMetric.self, forKey: .likes)) ?? .unavailable
        comments = (try? c.decode(MeasuredMetric.self, forKey: .comments)) ?? .unavailable
        impressions = (try? c.decode(MeasuredMetric.self, forKey: .impressions)) ?? .unavailable
    }

    enum CodingKeys: String, CodingKey {
        case views, clicks, reach, saves, shares, likes, comments, impressions
    }
}

struct AdDates: Decodable {
    var createdAt: String?
    var requestedAt: String?
    var approvedAt: String?
    var publishedAt: String?

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        createdAt = try c.decodeIfPresent(String.self, forKey: .createdAt)
        requestedAt = try c.decodeIfPresent(String.self, forKey: .requestedAt)
        approvedAt = try c.decodeIfPresent(String.self, forKey: .approvedAt)
        publishedAt = try c.decodeIfPresent(String.self, forKey: .publishedAt)
    }

    enum CodingKeys: String, CodingKey {
        case createdAt, requestedAt, approvedAt, publishedAt
    }
}

struct CustomerAd: Decodable, Identifiable {
    let id: String
    var campaignId: String
    var title: String
    var workspace: String
    var businessName: String?
    var status: String
    var format: String?
    var dates: AdDates
    var instagramPost: String?
    var metrics: AdMetricSet
    var metricsNote: String?
    var clicksNote: String?

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        campaignId = try c.decode(String.self, forKey: .campaignId)
        title = try c.decode(String.self, forKey: .title)
        workspace = (try? c.decode(String.self, forKey: .workspace)) ?? "business"
        businessName = try c.decodeIfPresent(String.self, forKey: .businessName)
        status = try c.decode(String.self, forKey: .status)
        format = try c.decodeIfPresent(String.self, forKey: .format)
        dates = (try? c.decode(AdDates.self, forKey: .dates)) ?? AdDates.empty
        instagramPost = try c.decodeIfPresent(String.self, forKey: .instagramPost)
        metrics = (try? c.decode(AdMetricSet.self, forKey: .metrics)) ?? AdMetricSet.empty
        metricsNote = try c.decodeIfPresent(String.self, forKey: .metricsNote)
        clicksNote = try c.decodeIfPresent(String.self, forKey: .clicksNote)
    }

    enum CodingKeys: String, CodingKey {
        case id, campaignId, title, workspace, businessName, status, format, dates, instagramPost, metrics, metricsNote, clicksNote
    }
}

private extension AdDates {
    static let empty = AdDates(createdAt: nil, requestedAt: nil, approvedAt: nil, publishedAt: nil)

    init(createdAt: String?, requestedAt: String?, approvedAt: String?, publishedAt: String?) {
        self.createdAt = createdAt
        self.requestedAt = requestedAt
        self.approvedAt = approvedAt
        self.publishedAt = publishedAt
    }
}

private extension AdMetricSet {
    static let empty = AdMetricSet(
        views: .unavailable,
        clicks: .unavailable,
        reach: .unavailable,
        saves: .unavailable,
        shares: .unavailable,
        likes: .unavailable,
        comments: .unavailable,
        impressions: .unavailable
    )

    init(
        views: MeasuredMetric,
        clicks: MeasuredMetric,
        reach: MeasuredMetric,
        saves: MeasuredMetric,
        shares: MeasuredMetric,
        likes: MeasuredMetric,
        comments: MeasuredMetric,
        impressions: MeasuredMetric
    ) {
        self.views = views
        self.clicks = clicks
        self.reach = reach
        self.saves = saves
        self.shares = shares
        self.likes = likes
        self.comments = comments
        self.impressions = impressions
    }
}

struct AdsDashboardPayload: Decodable {
    var ads: [CustomerAd]
    var refreshLimited: Bool
    var refreshSkipped: Bool

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        ads = try c.decode([CustomerAd].self, forKey: .ads)
        refreshLimited = (try? c.decode(Bool.self, forKey: .refreshLimited)) ?? false
        refreshSkipped = (try? c.decode(Bool.self, forKey: .refreshSkipped)) ?? false
    }

    enum CodingKeys: String, CodingKey { case ads, refreshLimited, refreshSkipped }
}

struct BusinessListPayload: Decodable { var businesses: [Business] }
struct BusinessPayload: Decodable { var business: Business }
struct CampaignListPayload: Decodable { var campaigns: [Campaign] }
struct CampaignPayload: Decodable { var campaign: Campaign }
struct GeneratePayload: Decodable {
    var campaign: Campaign
    var generation: GenerationNote?
}
struct GenerationNote: Decodable {
    var status: String?
    var note: String?
}

private extension KeyedDecodingContainer {
    func str(_ key: Key) -> String {
        (try? decodeIfPresent(String.self, forKey: key)) ?? ""
    }
}
