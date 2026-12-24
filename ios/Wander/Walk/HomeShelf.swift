import Foundation
import WanderKit

/// A finished home, on this phone and ready to walk in, with or without internet.
struct HomeHere: Sendable {
    let id: String
    let home: Home
    let ground: Ground
    let map: PlaceMap
}

enum HomeShelf {
    static let needed = ["home.json", "walk.bin", "place.wmap"]
    private static let shelf = URL.applicationSupportDirectory.appending(path: "Homes")
    private static func folder(_ id: String) -> URL { shelf.appending(path: id) }

    /// The copy on the phone, brought up to date first when that is possible.
    static func open(_ home: Cloud.Home) async throws -> HomeHere {
        let to = folder(home.id), stamp = to.appending(path: "version")
        let fresh = (try? String(contentsOf: stamp, encoding: .utf8)) == home.updatedAt
        if !fresh {
            do { try await fetch(home, to: to); try home.updatedAt.write(to: stamp, atomically: true, encoding: .utf8) }
            catch { if let old = try? await read(home.id) { return old }; throw error }
        }
        return try await read(home.id)
    }
    private static func fetch(_ home: Cloud.Home, to: URL) async throws {
        let (_, files) = try await Service.cloud.open(home.id)
        try FileManager.default.createDirectory(at: to, withIntermediateDirectories: true)
        var shelf = shelf, values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? shelf.setResourceValues(values)
        try await withThrowingTaskGroup(of: Void.self) { group in
            for name in needed {
                guard let f = files.first(where: { $0.name == name }) else { throw Cloud.Refused(status: 404, message: "This home isn’t finished yet.") }
                group.addTask {
                    let (at, answer) = try await URLSession.shared.download(from: f.url)
                    guard (answer as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
                    _ = try FileManager.default.replaceItemAt(to.appending(path: name), withItemAt: at)
                }
            }
            try await group.waitForAll()
        }
    }
    @concurrent private static func read(_ id: String) async throws -> HomeHere {
        let at = folder(id)
        return HomeHere(id: id, home: try JSONDecoder().decode(Home.self, from: Data(contentsOf: at.appending(path: "home.json"))),
                        ground: try Ground(Data(contentsOf: at.appending(path: "walk.bin"))), map: try PlaceMap(Data(contentsOf: at.appending(path: "place.wmap"))))
    }
    static func forget(_ id: String) { try? FileManager.default.removeItem(at: folder(id)) }
    static func forgetAll() { try? FileManager.default.removeItem(at: shelf) }
}

/// The two networks. Loading them takes a moment the first time, so they are kept.
actor Eyes {
    static let shared = Eyes()
    private var spots: SpotEye?, things: ThingEye?
    func open(places: Bool) throws -> (SpotEye?, ThingEye) {
        if places, spots == nil { spots = try SpotEye(at("Spots")) }
        if things == nil { things = try ThingEye(at("Things")) }
        return (places ? spots : nil, things!)
    }
    private func at(_ name: String) throws -> URL {
        guard let u = Bundle.main.url(forResource: name, withExtension: "mlmodelc") else { throw CocoaError(.fileNoSuchFile) }
        return u
    }
}
