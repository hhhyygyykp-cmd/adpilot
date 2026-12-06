import Foundation

enum APIError: LocalizedError {
    case message(String)
    /// The live proxy answered with an HTML error page instead of JSON. Generation may still be running.
    case gateway(String)

    var errorDescription: String? {
        switch self {
        case .message(let text), .gateway(let text): return text
        }
    }

    var isGateway: Bool {
        if case .gateway = self { return true }
        return false
    }
}

enum APIEnvironment {
    /// Xcode Run talks to the live AdPilot server so Instagram linking and the agency queue match the connected account.
    static let baseURL = URL(string: "https://adpilot.apps.grok.bot")!
}

struct APIClient {
    var baseURL = APIEnvironment.baseURL
    var token: String?
    var csrf: String?
    var session = URLSession.shared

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
        var request = URLRequest(url: endpoint(path, query: query), timeoutInterval: timeout)
        request.httpMethod = method
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.setValue("application/json", forHTTPHeaderField: "Accept")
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
        if looksLikeGate(data) {
            throw APIError.message(
                "This request did not reach AdPilot. Open ios/AdPilot.xcodeproj in Xcode and press Run."
            )
        }
        if isJSON(data) {
            if status == 401 {
                throw APIError.message(errorMessage(data) ?? "Please sign in")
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
            throw APIError.message(errorMessage(data) ?? "Please sign in")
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
