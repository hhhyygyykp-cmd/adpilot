import Foundation

/// Completes the brief and requests media as one user action. Saving a brief is
/// an intermediate step, never the success result of a generation request.
@MainActor
struct CampaignGenerationFlow {
    let api: APIClient

    func run(
        campaign initial: Campaign,
        authorizePaid: Bool,
        maximumCost: Double,
        regenerateStill: Bool = false,
        contact: [String:Any] = [:],
        onUpdate: (Campaign) -> Void
    ) async throws -> GeneratePayload {
        var campaign = initial
        let path = "/api/campaigns/\(initial.id)"
        guard campaign.status == "brief_ready" || campaign.status == "confirmed" else {
            throw APIError.message("Complete the ad brief before generating.")
        }

        if campaign.status == "brief_ready" {
            if campaign.conceptSet?.selectedId == nil {
                guard let concepts = campaign.conceptSet, !concepts.concepts.isEmpty else {
                    throw APIError.message("No ad concepts are available. Refresh this ad and try again.")
                }
                let selected: CampaignPayload = try await api.send("POST", path + "/concept", body: ["useRecommended": true])
                campaign = selected.campaign
                onUpdate(campaign)
            }
            try validate(campaign, id: initial.id, authorizePaid: authorizePaid, maximumCost: maximumCost, regenerateStill: regenerateStill)
            let confirmed: CampaignPayload = try await api.send("POST", path + "/confirm", body: ["adContact": contact])
            campaign = confirmed.campaign
            onUpdate(campaign)
        }

        guard campaign.status == "confirmed" else {
            throw APIError.message("The brief could not be confirmed. Try generating again.")
        }
        try validate(campaign, id: initial.id, authorizePaid: authorizePaid, maximumCost: maximumCost, regenerateStill: regenerateStill)
        var body: [String:Any] = ["authorizePaid":authorizePaid,"video":campaign.mediaQuote?.wantsVideo ?? false,"regenerateStill":regenerateStill]
        if authorizePaid && maximumCost > 0 {
            body["revision"] = campaign.updatedAt
            let offer = try await api.mediaQuote(path + "/generate",body:body,price:maximumCost)
            body["quoteId"] = offer.quoteId
            body["maximumCost"] = offer.maximumCost
        }
        return try await api.send(
            "POST", path + "/generate",
            body: body,
            timeout: 600
        )
    }

    private func validate(_ campaign: Campaign, id: String, authorizePaid: Bool, maximumCost: Double, regenerateStill: Bool) throws {
        guard campaign.id == id, campaign.conceptSet?.selectedId != nil else {
            throw APIError.message("Choose an ad concept before generating.")
        }
        guard let quote = campaign.mediaQuote else {
            throw APIError.message("The cost estimate is unavailable. Refresh the ad before generating.")
        }
        let cost = regenerateStill ? (quote.still?.usd ?? quote.totalUsd) : quote.totalUsd
        if quote.keyConfigured && cost > 0 {
            guard authorizePaid else {
                throw APIError.message("Confirm the generation price before creating this ad.")
            }
            guard cost <= maximumCost + 0.000001 else {
                throw APIError.message("The generation estimate changed. Review the updated price and generate again.")
            }
        }
    }
}

struct ServerMediaQuote: Decodable {
    struct Balance: Decodable {
        let availableUsd: Double
        let adminExempt, paused: Bool?
        func covers(_ price: Double) -> Bool {
            paused != true && (adminExempt == true || availableUsd >= price)
        }
    }
    let quoteId: String
    let openingCost, mainCost: Double?
    let maximumCost: Double
    let budget: Balance
}

extension APIClient {
    func mediaQuote(_ path:String, body:[String:Any], price:Double) async throws -> ServerMediaQuote {
        var request = body
        request["quoteOnly"] = true
        request["authorizePaid"] = false
        let offer:ServerMediaQuote = try await send("POST",path,body:request)
        guard price == offer.maximumCost else { throw APIError.message("The price changed. Review the new quote.") }
        if offer.budget.paused == true { throw APIError.message("Paid generation is paused · التوليد المدفوع متوقف") }
        guard offer.budget.covers(price) else { throw APIError.message("Insufficient media balance · الرصيد المتاح لا يكفي") }
        return offer
    }
}
