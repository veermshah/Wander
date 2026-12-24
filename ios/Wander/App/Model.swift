import SwiftUI
import WanderKit

@MainActor @Observable
final class Model {
    /// nil until the first answer.
    private(set) var checked = false
    private(set) var user: Cloud.User?
    private(set) var homes: [Cloud.Home]?
    private(set) var problem = ""
    let sender = Sender()

    init() {
        if let d = UserDefaults.standard.data(forKey: "homes") { homes = try? JSONDecoder().decode([Cloud.Home].self, from: d) }
        if let d = UserDefaults.standard.data(forKey: "user") { user = try? JSONDecoder().decode(Cloud.User.self, from: d) }
        sender.load()
        sender.arrived = { [weak self] in await self?.refresh() }
    }

    func refresh() async {
        do {
            let now = try await Service.cloud.session()
            (user, checked) = (now, true)
            remember(now, "user")
            guard let now else { homes = nil; remember(nil as [Cloud.Home]?, "homes"); return }
            homes = try await Service.cloud.homes()
            remember(homes, "homes")
            problem = ""
            sender.resume(as: now)
        } catch {
            // Without internet the homes already on the phone still work.
            checked = true
            problem = Service.words(error)
        }
    }
    private func remember(_ it: (some Encodable)?, _ key: String) {
        UserDefaults.standard.set(it.flatMap { try? JSONEncoder().encode($0) }, forKey: key)
    }
    func signIn(_ email: String, _ password: String, new: Bool) async throws {
        try await Service.cloud.signIn(email, password, new: new)
        await refresh()
    }
    func signOut() async {
        try? await Service.cloud.signOut()
        (user, homes) = (nil, nil)
        remember(nil as Cloud.User?, "user")
        remember(nil as [Cloud.Home]?, "homes")
        // Someone else may use this phone next.
        HomeShelf.forgetAll()
    }
    func delete(_ home: Cloud.Home) async {
        do {
            try await Service.cloud.delete(home.id)
            HomeShelf.forget(home.id)
            homes?.removeAll { $0.id == home.id }
        } catch { problem = Service.words(error) }
    }
    func retry(_ home: Cloud.Home) async {
        do { try await Service.cloud.retry(home.id); await refresh() } catch { problem = Service.words(error) }
    }
    var moving: Bool { homes?.contains { [.waiting, .building, .uploading].contains($0.status) } ?? false }
}
