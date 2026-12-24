import ARKit
import CoreMotion
import Synchronization
import WanderKit
import simd

/// One frame, and whether the phone knew where it was at that moment.
struct Shot: Sendable {
    enum Tracking: Sendable, Equatable { case good, starting, dark, blurred, lost }
    var look: Look
    var tracking: Tracking
}

/// The camera, LiDAR and motion sensors, through ARKit.
final class Camera: NSObject, ARSessionDelegate, @unchecked Sendable {
    static var works: Bool {
        #if DEBUG && targetEnvironment(simulator)
        if Playback.folder != nil { return true }
        #endif
        return ARWorldTrackingConfiguration.supportsFrameSemantics(.sceneDepth)
    }

    /// Everything arrives here, about 30 times a second.
    let queue = DispatchQueue(label: "wander.camera", qos: .userInitiated)
    var onShot: (@Sendable (Shot) -> Void)?
    /// The phone's idea of the world started over: everything known about where it is has to be found again.
    var onReset: (@Sendable () -> Void)?
    private let session = ARSession()
    private let altimeter = CMAltimeter()
    private let climbed = Mutex<Double?>(nil)
    private var last = 0.0
    #if DEBUG && targetEnvironment(simulator)
    private var playback: Playback?
    #endif

    /// Asks for the camera the first time. False when the answer is no.
    static func allowed() async -> Bool {
        #if DEBUG && targetEnvironment(simulator)
        if Playback.folder != nil { return true }
        #endif
        return await AVCaptureDevice.requestAccess(for: .video)
    }

    func start(findDoors: Bool) {
        #if DEBUG && targetEnvironment(simulator)
        if let folder = Playback.folder {
            playback = Playback(folder: folder, queue: queue) { [weak self] in self?.onShot?($0) }
            playback?.start()
            return
        }
        #endif
        session.delegate = self
        session.delegateQueue = queue
        let c = ARWorldTrackingConfiguration()
        c.worldAlignment = .gravity
        c.frameSemantics = .sceneDepth
        c.isAutoFocusEnabled = true
        if findDoors, ARWorldTrackingConfiguration.supportsSceneReconstruction(.meshWithClassification) { c.sceneReconstruction = .meshWithClassification }
        // Thirty large pictures a second are plenty, and keep the phone cooler than sixty.
        let formats = ARWorldTrackingConfiguration.supportedVideoFormats.filter { $0.captureDeviceType == .builtInWideAngleCamera && $0.imageResolution.width * 3 == $0.imageResolution.height * 4 && $0.imageResolution.width >= 1440 }
        if let f = formats.min(by: { ($0.framesPerSecond, $0.imageResolution.width) < ($1.framesPerSecond, $1.imageResolution.width) }) { c.videoFormat = f }
        session.run(c, options: [.resetTracking, .removeExistingAnchors])
        steady()
        if CMAltimeter.isRelativeAltitudeAvailable() {
            altimeter.startRelativeAltitudeUpdates(to: OperationQueue()) { [self] d, _ in if let d { climbed.withLock { $0 = d.relativeAltitude.doubleValue } } }
        }
    }
    func stop() {
        #if DEBUG && targetEnvironment(simulator)
        playback?.stop()
        #endif
        session.pause()
        altimeter.stopRelativeAltitudeUpdates()
    }

    /// A shorter exposure trades a little noise indoors for pictures that are not smeared by walking.
    private func steady() {
        guard let device = ARWorldTrackingConfiguration.configurableCaptureDeviceForPrimaryCamera, (try? device.lockForConfiguration()) != nil else { return }
        let (least, most) = (device.activeFormat.minExposureDuration, device.activeFormat.maxExposureDuration)
        device.activeMaxExposureDuration = min(most, max(least, CMTime(value: 1, timescale: 60)))
        device.unlockForConfiguration()
    }

    /// Remembers a place in the room, which ARKit keeps correcting as it learns more.
    func pin(_ pose: simd_float4x4) -> UUID {
        let a = ARAnchor(name: "wander", transform: pose)
        session.add(anchor: a)
        return a.identifier
    }
    func pins() -> [UUID: simd_float4x4] {
        Dictionary((session.currentFrame?.anchors ?? []).filter { $0.name == "wander" }.map { ($0.identifier, $0.transform) }) { a, _ in a }
    }

    func session(_ session: ARSession, didUpdate frame: ARFrame) {
        guard frame.timestamp - last > 0.028, let depth = frame.sceneDepth else { return }
        last = frame.timestamp
        let tracking: Shot.Tracking = switch frame.camera.trackingState {
        case .normal: .good
        case .limited(.initializing): .starting
        case .limited(.insufficientFeatures): .dark
        case .limited(.excessiveMotion): .blurred
        default: .lost
        }
        let k = frame.camera.intrinsics, size = frame.camera.imageResolution
        let look = Look(time: frame.timestamp, pose: frame.camera.transform,
                        lens: Lens(w: Float(size.width), h: Float(size.height), fx: k[0][0], fy: k[1][1], cx: k[2][0], cy: k[2][1]),
                        depth: Depth(depth.depthMap, depth.confidenceMap), image: frame.capturedImage, climbed: climbed.withLock { $0 })
        onShot?(Shot(look: look, tracking: tracking))
    }
    func sessionShouldAttemptRelocalization(_ session: ARSession) -> Bool { true }
    func session(_ session: ARSession, didFailWithError error: any Error) { onReset?() }

    /// Doors that the phone has recognised in the shape of the room, near a point.
    func doors(near p: SIMD3<Float>) -> [SIMD3<Float>] {
        var cells: [SIMD3<Int32>: (n: Int, sum: SIMD3<Float>)] = [:]
        for case let mesh as ARMeshAnchor in session.currentFrame?.anchors ?? [] where simd_distance(mesh.transform.spot, p) < 5 {
            let g = mesh.geometry
            guard let kinds = g.classification, g.faces.bytesPerIndex == 4 else { continue }
            let kind = kinds.buffer.contents() + kinds.offset, faces = g.faces.buffer.contents().assumingMemoryBound(to: UInt32.self), points = g.vertices.buffer.contents() + g.vertices.offset
            for f in 0..<g.faces.count where kind.load(fromByteOffset: f * kinds.stride, as: UInt8.self) == UInt8(ARMeshClassification.door.rawValue) {
                let v = (points + Int(faces[f * 3]) * g.vertices.stride).assumingMemoryBound(to: Float.self)
                let q = mesh.transform * SIMD4(v[0], v[1], v[2], 1)
                let at = SIMD3(q.x, q.y, q.z), c = SIMD3<Int32>((at / 0.9).rounded(.down))
                cells[SIMD3(c.x, 0, c.z), default: (0, .zero)].n += 1
                cells[SIMD3(c.x, 0, c.z)]!.sum += at
            }
        }
        // Neighbouring cells are the two halves of one door.
        var out: [(n: Int, at: SIMD3<Float>)] = []
        for c in cells.values.sorted(by: { $0.n > $1.n }) where c.n > 40 {
            let at = c.sum / Float(c.n)
            if !out.contains(where: { hypot($0.at.x - at.x, $0.at.z - at.z) < 1 }) { out.append((c.n, at)) }
        }
        return out.map(\.at)
    }
}

extension Depth {
    init(_ map: CVPixelBuffer, _ trust: CVPixelBuffer?) {
        CVPixelBufferLockBaseAddress(map, .readOnly)
        if let trust { CVPixelBufferLockBaseAddress(trust, .readOnly) }
        defer {
            CVPixelBufferUnlockBaseAddress(map, .readOnly)
            if let trust { CVPixelBufferUnlockBaseAddress(trust, .readOnly) }
        }
        let (w, h) = (CVPixelBufferGetWidth(map), CVPixelBufferGetHeight(map))
        let d = CVPixelBufferGetBaseAddress(map)!, dr = CVPixelBufferGetBytesPerRow(map)
        let t = trust.flatMap(CVPixelBufferGetBaseAddress), tr = trust.map(CVPixelBufferGetBytesPerRow) ?? 0
        self.init(w: w, h: h,
                  metres: { d.load(fromByteOffset: $0 / w * dr + $0 % w * 4, as: Float32.self) },
                  sure: { t?.load(fromByteOffset: $0 / w * tr + $0 % w, as: UInt8.self) ?? 1 })
    }
}
