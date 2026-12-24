import CoreImage
import Foundation
import ImageIO
import UIKit
import WanderKit
import simd

/// A finished scan on this phone, waiting to be sent or on its way.
struct Package: Codable, Identifiable, Sendable, Equatable {
    var id: String
    var name: String
    var frames: Int
    var made: Date
    var files: [Cloud.Piece]
    /// Its id in the account once sending has begun.
    var home: String?
    /// Whose account it is being sent to.
    var owner: String?

    var bytes: Int { files.reduce(0) { $0 + $1.bytes } }
    var folder: URL { Self.shelf.appending(path: id) }
    static let shelf = URL.applicationSupportDirectory.appending(path: "Scans")

    func save() throws { try JSONEncoder().encode(self).write(to: folder.appending(path: "package.json"), options: .atomic) }
    func delete() { try? FileManager.default.removeItem(at: folder) }

    static func all() -> [Package] {
        let folders = (try? FileManager.default.contentsOfDirectory(at: shelf, includingPropertiesForKeys: nil)) ?? []
        return folders.compactMap { f -> Package? in
            if let d = try? Data(contentsOf: f.appending(path: "package.json")), let p = try? JSONDecoder().decode(Package.self, from: d) { return p }
            // The app was closed in the middle of a scan. What was saved up to then is still good.
            guard let d = try? Data(contentsOf: f.appending(path: "scan.json")), let s = try? JSONDecoder().decode(ScanFile.self, from: d), s.frames.count >= 40 else {
                try? FileManager.default.removeItem(at: f)
                return nil
            }
            let names = ((try? FileManager.default.contentsOfDirectory(atPath: f.path)) ?? []).filter { $0.hasSuffix(".tar") }.sorted() + ["scan.json"]
            let files = names.map { Cloud.Piece(name: $0, bytes: ((try? FileManager.default.attributesOfItem(atPath: f.appending(path: $0).path)[.size]) as? Int) ?? 0) }
            let p = Package(id: f.lastPathComponent, name: "Unfinished scan", frames: s.frames.count, made: .now, files: files)
            try? p.save()
            return p
        }.sorted { $0.made > $1.made }
    }
}

/// Keeps the pictures worth keeping, with depth and an exact position for each.
final class Recorder: @unchecked Sendable {
    struct Progress: Sendable, Equatable {
        var pictures = 0
        /// Square metres of floor seen so far.
        var area: Float = 0
        var storeys = 1
        /// Which floor someone is on. The one they began on is 0.
        var storey = 0
        var climbing: Climber.Way?
        var fast = false
        var tracking: Shot.Tracking = .starting
        var full = false
    }
    static let most = 3000

    let id = UUID().uuidString
    var onProgress: (@Sendable (Progress) -> Void)?
    var onClimb: (@Sendable (Climber.News, Int) -> Void)?
    private let camera: Camera, stage: Stage
    private let folder: URL
    private let tar: TarParts
    private let began = Date.now
    private let writing = DispatchQueue(label: "wander.scan.writing", qos: .userInitiated)
    private let looking = DispatchQueue(label: "wander.scan.looking", qos: .utility)
    private let context = CIContext(options: [.cacheIntermediates: false])

    // Touched only on the camera's queue.
    private var picker = Picker(), climber = Climber(), storeys = Storeys(), progress = Progress()
    private var kept: [(t: Double, number: Int, lens: Lens, pin: UUID?, pose: simd_float4x4, alt: Double?)] = []
    private var anchor: (id: UUID, pose: simd_float4x4, used: Int)?
    private var spots: [(name: String, pin: UUID?, pose: simd_float4x4)] = []
    private var pending = 0, number = 0, slowSince = 0.0, told = 0.0, here: simd_float4x4?, depthSize = (w: 256, h: 192), paused = false
    // Touched only on the looking queue.
    private var finder = StairFinder(), floorCells = Set<SIMD3<Int32>>()
    private var looks = 0
    // Touched only on the writing queue.
    private var broken: (any Error)?

    init(camera: Camera, stage: Stage) throws {
        (self.camera, self.stage) = (camera, stage)
        folder = Package.shelf.appending(path: id)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var shelf = Package.shelf, values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? shelf.setResourceValues(values)
        tar = TarParts(folder: folder)
    }

    /// On the camera's queue.
    func take(_ shot: Shot) {
        let look = shot.look
        stage.show(look)
        (here, depthSize) = (look.pose, (look.depth.w, look.depth.h))
        progress.tracking = shot.tracking
        if shot.tracking == .good {
            if let news = climber.moved(to: look.pose.spot, at: look.time, climbed: look.climbed) {
                if case .ended(_, let metres, _) = news {
                    let now = storeys.climbed(metres)
                    (progress.storey, progress.storeys) = (now - (storeys.heights.firstIndex { abs($0) < 0.5 } ?? now), storeys.heights.count)
                }
                onClimb?(news, progress.storey)
            }
            progress.climbing = climber.way
            progress.full = number >= Self.most
            if !paused, !progress.full, pending < 6, picker.wants(look.pose, at: look.time) { keep(look) }
            if picker.speed < 1.1 { slowSince = look.time }
            progress.fast = look.time - slowSince > 0.8
        }
        if look.time - told > 0.2 || look.time < told {
            told = look.time
            onProgress?(progress)
        }
    }

    private func keep(_ look: Look) {
        // Every picture hangs off a nearby fixed point, so when ARKit straightens out the map the picture moves with it.
        #if !targetEnvironment(simulator)
        if anchor == nil || anchor!.used >= 8 || simd_distance(anchor!.pose.spot, look.pose.spot) > 1.2 { anchor = (camera.pin(look.pose), look.pose, 0) }
        anchor!.used += 1
        #endif
        let n = number
        number += 1
        pending += 1
        progress.pictures = number
        let lens = look.lens.scaled(to: 1440)
        kept.append((look.time, n, lens, anchor?.id, anchor.map { $0.pose.inverse * look.pose } ?? look.pose, look.climbed))
        writing.async { [self] in
            defer { camera.queue.async { self.pending -= 1 } }
            var image = CIImage(cvPixelBuffer: look.image)
            let k = CGFloat(lens.w) / image.extent.width
            if k != 1 { image = image.transformed(by: CGAffineTransform(scaleX: k, y: k), highQualityDownsample: true).cropped(to: CGRect(x: 0, y: 0, width: CGFloat(lens.w), height: CGFloat(lens.h).rounded())) }
            guard let jpeg = context.jpegRepresentation(of: image, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!, options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.78]) else { return }
            do { try tar.add([(String(format: "frames/%05d.jpg", n), jpeg), (String(format: "depth/%05d.bin", n), Packed.depth(look.depth))]) } catch { broken = broken ?? error }
        }
        looking.async { [self] in
            stage.keep(look)
            looks += 1
            guard looks % 2 == 0 else { return }
            _ = finder.find(look)
            guard let floor = finder.floor else { return }
            for p in StairFinder.level(look) where abs(p.y - floor) < 0.06 { floorCells.insert(SIMD3(Int32((p.x / 0.2).rounded(.down)), Int32((floor / 1.2).rounded()), Int32((p.z / 0.2).rounded(.down)))) }
            let area = Float(floorCells.count) * 0.04
            camera.queue.async { self.progress.area = area }
        }
        if n % 40 == 39 { try? save(name: "Unfinished scan", final: false) }
    }

    /// Remembers what this spot is called. Whoever is scanning is standing in it.
    func name(_ text: String) {
        camera.queue.async { [self] in
            guard let here else { return }
            #if targetEnvironment(simulator)
            spots.append((text, nil, here))
            #else
            spots.append((text, camera.pin(here), matrix_identity_float4x4))
            #endif
        }
    }
    func pause(_ on: Bool) { camera.queue.async { self.paused = on } }

    /// On the camera's queue.
    private func save(name: String, final: Bool) throws {
        let pins = camera.pins()
        func place(_ pin: UUID?, _ pose: simd_float4x4) -> simd_float4x4? {
            guard let pin else { return pose }
            return pins[pin].map { $0 * pose }
        }
        let frames = kept.compactMap { k in place(k.pin, k.pose).map { ScanFile.Frame(t: k.t, image: String(format: "frames/%05d.jpg", k.number), depth: String(format: "depth/%05d.bin", k.number), lens: k.lens, pose: $0, alt: k.alt) } }
        let named = spots.compactMap { s in place(s.pin, s.pose).map { ScanFile.Spot(name: s.name, at: $0.spot) } }
        let file = ScanFile(name: name, device: Self.device, createdAt: began, depth: depthSize, frames: frames, spots: named)
        let data = try JSONEncoder().encode(file), to = folder.appending(path: "scan.json")
        if final { try data.write(to: to, options: .atomic) } else { writing.async { try? data.write(to: to, options: .atomic) } }
    }

    func finish(name: String) async throws -> Package {
        try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, any Error>) in
            camera.queue.async { [self] in
                do { try save(name: name, final: true); done.resume() } catch { done.resume(throwing: error) }
            }
        }
        return try await withCheckedThrowingContinuation { done in
            writing.async { [self] in
                do {
                    try tar.close()
                    if let broken { throw broken }
                    let size = try FileManager.default.attributesOfItem(atPath: folder.appending(path: "scan.json").path)[.size] as? Int ?? 0
                    let p = Package(id: id, name: name, frames: number, made: .now, files: tar.files.map { Cloud.Piece(name: $0.name, bytes: $0.bytes) } + [Cloud.Piece(name: "scan.json", bytes: size)])
                    try p.save()
                    done.resume(returning: p)
                } catch { done.resume(throwing: error) }
            }
        }
    }
    func discard() { writing.async { [folder] in try? FileManager.default.removeItem(at: folder) } }

    static let device: String = {
        var s = utsname()
        uname(&s)
        return withUnsafeBytes(of: &s.machine) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
    }()
}
