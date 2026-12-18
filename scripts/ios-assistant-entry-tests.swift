// swiftc ios/AdPilot/{APIClient,Models}.swift scripts/ios-assistant-entry-tests.swift -o /tmp/assistant-entry
import Foundation

enum Copy {
    static func text(_ en: String, _ ar: String, language: String) -> String { language == "ar" ? ar : en }
}

@main
enum AssistantEntryTests {
    static func main() async throws {
        var reads: [String] = []
        var creations = 0
        func thread(_ id: String) -> AssistantConversation {
            AssistantConversation(id: id, title: id, messages: [], campaignId: nil, archived: false)
        }
        func resolve(_ entry: AssistantEntry, _ saved: String?, _ current: AssistantConversation? = nil) async throws -> String? {
            try await entry.resolve(current: current, savedID: saved, fetch: { id in
                reads.append(id)
                if id == "deleted" { throw APIError.conversationMissing }
                if id == "offline" { throw URLError(.notConnectedToInternet) }
                return thread(id)
            }, create: {
                creations += 1
                return thread("new")
            })?.id
        }
        let empty = try await resolve(.resume, nil)
        precondition(empty == nil && reads.isEmpty && creations == 0)
        let starter = try await resolve(.starter("I want new ad"), "old", thread("prior"))
        precondition(starter == "new" && creations == 1 && reads.isEmpty)
        let requested = try await resolve(.requested("selected"), "old", thread("prior"))
        precondition(requested == "selected" && reads == ["selected"])
        let restored = try await resolve(.resume, "saved")
        precondition(restored == "saved")
        let active = try await resolve(.resume, "old", thread("live"))
        precondition(active == "live")
        let removed = try await resolve(.resume, "deleted")
        precondition(removed == nil)
        do {
            _ = try await resolve(.requested("deleted"), "old")
            fatalError("A missing explicit selection should show an error")
        } catch APIError.conversationMissing {}
        do {
            _ = try await resolve(.resume, "offline")
            fatalError("A transport failure must not open another thread")
        } catch let e as URLError { precondition(e.code == .notConnectedToInternet) }
        precondition(!reads.contains("old") && creations == 1)
        print("8 assistant entry checks passed")
    }
}
