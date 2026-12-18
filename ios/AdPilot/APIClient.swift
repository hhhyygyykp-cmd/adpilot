import Foundation

enum ChatWaitReason: String {
    case hourlyLimit = "chat_hourly_limit"
    case dailyLimit = "chat_daily_limit"
    case burstLimit = "chat_burst_limit"
    case providerLimit = "provider_rate_limit"
    case spendingLimit = "local_test_budget"

    var isLegacyConversationLimit: Bool { self == .hourlyLimit || self == .dailyLimit }
}

enum APIError: LocalizedError {
    case message(String)
    case conversationMissing
    case unauthorized(String)
    case chatWait(message: String, retryAfter: TimeInterval?, reason: ChatWaitReason?)
    /// The live proxy answered with an HTML error page instead of JSON. Generation may still be running.
    case gateway(String)

    var errorDescription: String? {
        switch self {
        case .conversationMissing: return "Conversation not found"
        case .message(let text), .unauthorized(let text), .gateway(let text), .chatWait(let text, _, _): return text
        }
    }

    var isGateway: Bool {
        if case .gateway = self { return true }
        return false
    }
}

enum APIEnvironment {
    static var isLocalSimulator: Bool {
        #if targetEnvironment(simulator)
        true
        #else
        false
        #endif
    }

    static let baseURL: URL = {
        if isLocalSimulator { return URL(string: "http://127.0.0.1:3149")! }
        guard let host = Bundle.main.object(forInfoDictionaryKey: "ADPilotProductionHost") as? String,
              host.range(of: #"^[A-Za-z0-9.-]+$"#, options: .regularExpression) != nil,
              let url = URL(string: "https://\(host)"), url.host == host else {
            preconditionFailure("Invalid ADPILOT_PRODUCTION_HOST")
        }
        return url
    }()
}

struct LocalLiveBackend: Decodable {
    struct Budget: Decodable {
        let limitUsd: Double
        let remainingUsd: Double
    }
    struct Runtime: Decodable {
        struct ConversationBurst: Decodable {
            let maxTurns: Int
            let windowMs: Int
        }

        let assistantProtocol: Int
        let configured: Bool
        let marketingModel: String
        let imageModel: String?
        let conversationBurst: ConversationBurst?

        var isCanonical: Bool {
            assistantProtocol == 1 && configured &&
                marketingModel == "gpt-6-luna" && imageModel == "gpt-image-2.6-sunburst"
        }
    }
    let mode: String
    let budget: Budget?
    let runtime: Runtime?

    func retires(_ reason: ChatWaitReason?) -> Bool {
        guard reason?.isLegacyConversationLimit == true, mode == "full-live", budget?.limitUsd == 1,
              let runtime, runtime.isCanonical, let burst = runtime.conversationBurst else { return false }
        return burst.maxTurns > 0 && burst.windowMs > 0
    }
}

// A loopback development backend must never redirect requests or session credentials to another host.
private final class LocalBackendSessionDelegate: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

struct APIClient {
    var baseURL = APIEnvironment.baseURL
    var token: String?
    var csrf: String?
    private static let localSession = URLSession(configuration: .ephemeral, delegate: LocalBackendSessionDelegate(), delegateQueue: nil)
    var session = APIEnvironment.isLocalSimulator ? Self.localSession : .shared

    func liveBackendStatus(language: String = "en") async throws -> LocalLiveBackend {
        // The health check is intentionally unauthenticated.
        let url = endpoint("/api/local-test-mode", query: [])
        let request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 4)
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw APIError.message(Copy.text(
                "Can’t connect to the local AD Pilot backend. Start it with the simulator launch command and try again.",
                "تعذّر الاتصال بخادم أدبايلوت المحلي. شغّل الخادم ثم أعد المحاولة.", language: language))
        }
        guard (response as? HTTPURLResponse)?.statusCode == 200,
              let status = try? JSONDecoder().decode(LocalLiveBackend.self, from: data),
              status.mode == "full-live", status.budget?.limitUsd == 1 else {
            throw APIError.message(Copy.text(
                "The local backend must be in Full Live mode with the existing spending ledger. Start it with the simulator launch command.",
                "شغّل خادم أدبايلوت بالوضع المباشر الكامل وبسجل الإنفاق الحالي.", language: language))
        }
        guard status.runtime?.isCanonical == true else {
            throw APIError.message(Copy.text(
                "The local server is out of date or its AI providers are not configured. Restart it with the AD Pilot launch command.",
                "الخادم المحلي قديم أو لم يتم إعداد مزوّدي الذكاء الاصطناعي. أعد تشغيله بأمر تشغيل أدبايلوت.", language: language))
        }
        return status
    }

    func send<T: Decodable>(
        _ method: String,
        _ path: String,
        body: [String: Any]? = nil,
        timeout: TimeInterval = 60,
        query: [URLQueryItem] = []
    ) async throws -> T {
        let data = try await data(method, path, body: body, timeout: timeout, query: query)
        do {
            return try JSONDecoder().decode(T.self, from: data)
        } catch {
            throw APIError.message("The server response could not be read.")
        }
    }

    func data(
        _ method: String,
        _ path: String,
        body: [String: Any]? = nil,
        timeout: TimeInterval = 60,
        query: [URLQueryItem] = []
    ) async throws -> Data {
        if APIEnvironment.isLocalSimulator { _ = try await liveBackendStatus() }
        var request = URLRequest(url: endpoint(path, query: query), timeoutInterval: timeout)
        request.httpMethod = method
        request.cachePolicy = .reloadIgnoringLocalCacheData
        let media = path.hasPrefix("/api/creatives/") || path.hasPrefix("/api/assets/")
        request.setValue(media ? "image/*,video/*,application/octet-stream" : "application/json", forHTTPHeaderField: "Accept")
        request.setValue("no-store", forHTTPHeaderField: "Cache-Control")
        if let token, !token.isEmpty {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        if let csrf, !csrf.isEmpty {
            request.setValue(csrf, forHTTPHeaderField: "X-CSRF-Token")
        }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        return try await perform(request)
    }

    func upload(path: String, kind: String, filename: String, mimeType: String, file: Data, timeout: TimeInterval = 60) async throws -> Data {
        if APIEnvironment.isLocalSimulator { _ = try await liveBackendStatus() }
        let boundary = "Boundary-\(UUID().uuidString)"
        var body = Data()
        func add(_ text: String) { body.append(Data(text.utf8)) }
        add("--\(boundary)\r\nContent-Disposition: form-data; name=\"kind\"\r\n\r\n\(kind)\r\n")
        add("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(filename)\"\r\nContent-Type: \(mimeType)\r\n\r\n")
        body.append(file)
        add("\r\n--\(boundary)--\r\n")
        var request = URLRequest(url: endpoint(path), timeoutInterval: timeout)
        request.httpMethod = "POST"
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        if let token, !token.isEmpty {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        if let csrf, !csrf.isEmpty {
            request.setValue(csrf, forHTTPHeaderField: "X-CSRF-Token")
        }
        request.httpBody = body
        return try await perform(request)
    }

    private func perform(_ request: URLRequest) async throws -> Data {
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            if let urlError = error as? URLError, urlError.code == .cancelled { throw CancellationError() }
            let timedOut = (error as? URLError)?.code == .timedOut
            if timedOut {
                throw APIError.gateway(appDataMessage)
            }
            throw APIError.message(
                "Cannot reach AdPilot at \(baseURL.absoluteString)."
            )
        }
        let http = response as? HTTPURLResponse
        let status = http?.statusCode ?? 0
        let type = http?.value(forHTTPHeaderField: "Content-Type") ?? ""
        if status == 429 {
            struct WaitPayload: Decodable { var error: String?; var code: String?; var retryAfterSec: Double? }
            let wait = try? JSONDecoder().decode(WaitPayload.self, from: data)
            let headerText = http?.value(forHTTPHeaderField: "Retry-After")
            let header = headerText.flatMap { text -> TimeInterval? in
                if let seconds = Double(text.trimmingCharacters(in: .whitespaces)) { return seconds }
                let format = DateFormatter()
                format.locale = Locale(identifier: "en_US_POSIX")
                format.dateFormat = "EEE, dd MMM yyyy HH:mm:ss 'GMT'"
                format.timeZone = TimeZone(secondsFromGMT: 0)
                return format.date(from: text)?.timeIntervalSinceNow
            }
            let retry = [wait?.retryAfterSec, header].compactMap { $0 }.first { $0.isFinite && $0 <= TimeInterval(Int.max / 2) }
            let reason = wait?.code.flatMap(ChatWaitReason.init(rawValue:))
            let seconds: TimeInterval? = reason == .spendingLimit ? nil : max(1, retry ?? 30)
            throw APIError.chatWait(message: wait?.error ?? "Please wait before trying again.", retryAfter: seconds, reason: reason)
        }
        if looksLikeGate(data) {
            throw APIError.message(
                "AD Pilot could not reach its app backend. Try again when the backend is available."
            )
        }
        if isJSON(data) {
            if status == 404, request.httpMethod == "GET",
               request.url?.deletingLastPathComponent().lastPathComponent == "conversations" {
                throw APIError.conversationMissing
            }
            if status == 401 {
                throw APIError.unauthorized(errorMessage(data) ?? "Please sign in")
            }
            if status >= 400 {
                throw APIError.message(errorMessage(data) ?? "Request failed (\(status))")
            }
            return data
        }
        if type.contains("text/html") || (500...599).contains(status) {
            throw APIError.gateway(appDataMessage)
        }
        if status == 401 {
            throw APIError.unauthorized(errorMessage(data) ?? "Please sign in")
        }
        if status >= 400 {
            throw APIError.message(errorMessage(data) ?? "Request failed (\(status))")
        }
        return data
    }

    private var appDataMessage: String {
        "AdPilot at \(baseURL.absoluteString) did not return app data."
    }

    private func endpoint(_ path: String, query: [URLQueryItem] = []) -> URL {
        var components = URLComponents(url: baseURL, resolvingAgainstBaseURL: false) ?? URLComponents()
        components.path = path.hasPrefix("/") ? path : "/" + path
        components.queryItems = query.isEmpty ? nil : query
        return components.url ?? baseURL
    }

    private func looksLikeGate(_ data: Data) -> Bool {
        guard let text = String(data: data, encoding: .utf8) else { return false }
        return text.contains("sign_in_required") || text.contains("apps-gate/authorize")
    }

    private func isJSON(_ data: Data) -> Bool {
        guard let text = String(data: data.prefix(64), encoding: .utf8) else { return false }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.hasPrefix("{") || trimmed.hasPrefix("[")
    }

    private func errorMessage(_ data: Data) -> String? {
        struct Body: Decodable { var error: String? }
        return (try? JSONDecoder().decode(Body.self, from: data))?.error
    }
}
