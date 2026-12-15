// macOS: swiftc ios/AdPilot/APIClient.swift scripts/ios-chat-retry-tests.swift -o /tmp/adpilot-chat-retry-tests
import Foundation

// Keep this test independent of the SwiftUI app target.
enum Copy {
    static func text(_ en: String, _ ar: String, language: String) -> String { language == "ar" ? ar : en }
}

private final class OfflineChatServer: URLProtocol {
    static let health = """
        {"mode":"full-live","budget":{"limitUsd":1,"remainingUsd":0.55},"runtime":{
        "assistantProtocol":1,"configured":true,"marketingModel":"gpt-6-luna","imageModel":"gpt-image-2.6-sunburst",
        "conversationBurst":{"maxTurns":20,"windowMs":1000}}}
        """

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let url = request.url!
        let health = url.path == "/api/local-test-mode"
        let response = HTTPURLResponse(url: url, statusCode: health ? 200 : 429, httpVersion: nil,
                                       headerFields: ["Content-Type": "application/json", "Retry-After": "17"])!
        if health {
            precondition(request.value(forHTTPHeaderField: "Authorization") == nil)
        }
        let body = health ? Self.health : """
            {"error":"Wait","code":"\(url.lastPathComponent)"}
            """
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

@main
enum ChatRetryTests {
    static func main() async throws {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [OfflineChatServer.self]
        var api = APIClient(baseURL: URL(string: "http://127.0.0.1:3149")!, token: "offline-test-token")
        api.session = URLSession(configuration: configuration)
        let health = try await api.liveBackendStatus()
        let cases: [(String, ChatWaitReason?, Bool)] = [
            ("chat_hourly_limit", .hourlyLimit, true),
            ("chat_daily_limit", .dailyLimit, true),
            ("chat_burst_limit", .burstLimit, false),
            ("provider_rate_limit", .providerLimit, false),
            ("local_test_budget", .spendingLimit, false),
            ("chat_wait", nil, false),
        ]
        for (code, expectedReason, retired) in cases {
            do {
                _ = try await api.data("POST", "/test/\(code)")
                preconditionFailure("Expected a 429")
            } catch APIError.chatWait(_, let seconds, let reason) {
                precondition(reason == expectedReason)
                precondition(seconds == (reason == .spendingLimit ? nil : 17))
                precondition(health.retires(reason) == retired)
            }
        }
        let oldHealth = OfflineChatServer.health.replacingOccurrences(
            of: ",\n\"conversationBurst\":{\"maxTurns\":20,\"windowMs\":1000}", with: "")
        let previousServer = try JSONDecoder().decode(LocalLiveBackend.self, from: Data(oldHealth.utf8))
        precondition(previousServer.runtime?.conversationBurst == nil)
        precondition(!previousServer.retires(.dailyLimit))
        print("Only confirmed Full Live policy retires the legacy hourly and daily chat waits.")
    }
}
