#if DEBUG && targetEnvironment(simulator)
import CoreImage
import Foundation
import WanderKit
import simd

/// The simulator has no camera, so it can walk through a recorded scan instead: set WANDER_REPLAY to its folder.
final class Playback: @unchecked Sendable {
    static let folder = ProcessInfo.processInfo.environment["WANDER_REPLAY"].map { URL(filePath: $0) }
    static let speed = ProcessInfo.processInfo.environment["WANDER_SPEED"].flatMap(Double.init) ?? 1

    private let folder: URL, queue: DispatchQueue, give: (Shot) -> Void
    private var on = false
    private let context = CIContext()
    init(folder: URL, queue: DispatchQueue, give: @escaping (Shot) -> Void) { (self.folder, self.queue, self.give) = (folder, queue, give) }

    func stop() { on = false }
    func start() {
        on = true
        Thread.detachNewThread { [self] in
            guard let data = try? Data(contentsOf: folder.appending(path: "scan.json")), let scan = try? JSONDecoder().decode(ScanFile.self, from: data) else { return }
            // As if the phone had woken up somewhere else: its world and the home's are not the same.
            let away = Shift(yaw: 1.2, by: SIMD3(2, 0.3, -4))
            let begun = Date.now
            for f in scan.frames where on {
                let wait = f.t / Self.speed - Date.now.timeIntervalSince(begun)
                if wait > 0 { Thread.sleep(forTimeInterval: wait) }
                guard let image = CIImage(contentsOf: folder.appending(path: f.image)), let raw = try? Data(contentsOf: folder.appending(path: f.depth)), let depth = Packed.depth(raw, w: scan.depth.w, h: scan.depth.h), let pose = simd_float4x4(list: f.pose) else { continue }
                var b: CVPixelBuffer?
                CVPixelBufferCreate(nil, Int(f.w), Int(f.h), kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [:], kCVPixelBufferMetalCompatibilityKey: true] as CFDictionary, &b)
                context.render(image, to: b!)
                let shot = Shot(look: Look(time: f.t, pose: away(pose), lens: Lens(w: f.w, h: f.h, fx: f.fx, fy: f.fy, cx: f.cx, cy: f.cy), depth: depth, image: b!, climbed: f.alt), tracking: .good)
                queue.sync { give(shot) }
            }
        }
    }
}
#endif
