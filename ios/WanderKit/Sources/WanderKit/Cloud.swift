import Foundation

/// The account and its homes. Signing in goes through the website, which keeps the session in a cookie no other site or script can read.
public actor Cloud {
    public struct Refused: LocalizedError, Sendable {
        public var status: Int
        public var message: String
        public var errorDescription: String? { message }
        public init(status: Int, message: String) { (self.status, self.message) = (status, message) }
    }
    public struct User: Codable, Sendable, Equatable { public var email, name: String }
    public struct Home: Codable, Sendable, Identifiable, Hashable {
        public enum Status: String, Codable, Sendable { case uploading, waiting, building, ready, failed }
        public var id, name: String
        public var status: Status
        /// Rooms, floors and positioning are ready for this phone, even while the walkthrough is still being built.
        public var usable: Bool
        public var progress: Double
        public var note: String
        public var frames: Int
        public var createdAt, updatedAt: String
    }
    public struct File: Codable, Sendable { public var name: String; public var bytes: Int; public var url: URL }
    public struct Upload: Codable, Sendable { public var name: String; public var url: URL }
    public struct Piece: Codable, Sendable, Equatable {
        public var name: String
        public var bytes: Int
        public init(name: String, bytes: Int) { (self.name, self.bytes) = (name, bytes) }
    }
    private struct Session: Codable { var user: User?; var token: String?; var error: String? }

    private let site, api: URL
    private let net: URLSession
    private var pass: (token: String, until: Date)?

    public init(site: URL, api: URL, net: URLSession = .shared) { (self.site, self.api, self.net) = (site, api, net) }

    public func session() async throws -> User? {
        let s: Session = try await send(site.appending(path: "api/account/session"), "GET", nil as Empty?, nil)
        pass = s.token.map { ($0, .now + 600) }
        return s.user
    }
    public func signIn(_ email: String, _ password: String, new: Bool) async throws {
        let _: [String: String] = try await send(site.appending(path: "api/account/\(new ? "sign-up" : "sign-in")"), "POST", ["email": email, "password": password], nil)
        pass = nil
    }
    public func signOut() async throws {
        let _: [String: String] = try await send(site.appending(path: "api/account/sign-out"), "POST", [String: String](), nil)
        pass = nil
    }
    public func forgot(_ email: String) async throws {
        let _: [String: String] = try await send(site.appending(path: "api/account/forgot"), "POST", ["email": email], nil)
    }

    public func homes() async throws -> [Home] {
        struct R: Decodable { var homes: [Home] }
        return try await ask("GET", "homes", nil as Empty?, R.self).homes
    }
    public func open(_ id: String) async throws -> (Home, [File]) {
        struct R: Decodable { var home: Home; var files: [File] }
        let r = try await ask("GET", "homes/\(id)", nil as Empty?, R.self)
        return (r.home, r.files)
    }
    public func create(name: String, device: String, frames: Int, files: [Piece]) async throws -> (Home, [Upload]) {
        struct B: Encodable { var name, device: String; var frames: Int; var files: [Piece] }
        struct R: Decodable { var home: Home; var uploads: [Upload] }
        let r = try await ask("POST", "homes", B(name: name, device: device, frames: frames, files: files), R.self)
        return (r.home, r.uploads)
    }
    /// Fresh links for whatever has not arrived yet.
    public func missing(_ id: String) async throws -> [Upload] {
        struct R: Decodable { var uploads: [Upload] }
        return try await ask("POST", "homes/\(id)/uploads", Empty(), R.self).uploads
    }
    public func sent(_ id: String) async throws -> Home {
        struct R: Decodable { var home: Home }
        return try await ask("POST", "homes/\(id)/sent", Empty(), R.self).home
    }
    public func retry(_ id: String) async throws { _ = try await ask("POST", "homes/\(id)/retry", Empty(), Empty.self) }
    public func delete(_ id: String) async throws { _ = try await ask("DELETE", "homes/\(id)", nil as Empty?, Empty.self) }

    private struct Empty: Codable {}
    private func ask<R: Decodable>(_ method: String, _ path: String, _ body: (some Encodable)?, _ kind: R.Type) async throws -> R {
        for again in [false, true] {
            if pass == nil || pass!.until < .now {
                _ = try await session()
                guard pass != nil else { throw Refused(status: 401, message: "Sign in first.") }
            }
            do { return try await send(api.appending(path: path), method, body, pass!.token) } catch let e as Refused where e.status == 401 && !again { pass = nil }
        }
        throw Refused(status: 401, message: "Sign in first.")
    }
    private func send<R: Decodable>(_ url: URL, _ method: String, _ body: (some Encodable)?, _ token: String?) async throws -> R {
        var r = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
        r.httpMethod = method
        if let body {
            r.httpBody = try JSONEncoder().encode(body)
            r.setValue("application/json", forHTTPHeaderField: "content-type")
        }
        if let token { r.setValue("Bearer \(token)", forHTTPHeaderField: "authorization") }
        let (data, response) = try await net.data(for: r)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            throw Refused(status: status, message: (try? JSONDecoder().decode(Session.self, from: data))?.error ?? "Something went wrong. Try again in a moment.")
        }
        return try JSONDecoder().decode(R.self, from: data)
    }
}
