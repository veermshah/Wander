import Accelerate
import CoreImage
import CoreML
import CoreVideo
import simd

/// Finds distinctive spots in a picture with the same network the builder used, so both give a spot the same fingerprint.
public final class SpotEye: @unchecked Sendable {
    static let w = 480, h = 640
    private let net: MLModel
    private let buffer: CVPixelBuffer

    public init(_ model: URL) throws {
        let c = MLModelConfiguration()
        c.computeUnits = .cpuAndNeuralEngine
        net = try MLModel(contentsOf: model, configuration: c)
        var b: CVPixelBuffer?
        CVPixelBufferCreate(nil, Self.w, Self.h, kCVPixelFormatType_OneComponent8, [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &b)
        buffer = b!
    }

    /// Not safe to call from two places at once. Nil when the phone is held sideways, which the network was not shown.
    public func see(_ look: Look, most: Int = 700) throws -> Seen? {
        let turns = look.pose.quarterTurns
        guard turns % 2 == 1 else { return nil }
        prepare(look.image, turns: turns)
        let out = try net.prediction(from: MLDictionaryFeatureProvider(dictionary: ["picture": MLFeatureValue(pixelBuffer: buffer)]))
        guard let prints = out.featureValue(for: "prints")?.multiArrayValue, let peaks = out.featureValue(for: "peaks")?.multiArrayValue, let sure = out.featureValue(for: "sure")?.multiArrayValue else { return nil }
        let (w, h) = (Self.w, Self.h), (gw, gh) = (w / 8, h / 8)
        let heat = MLShapedArray<Float>(peaks).scalars, trust = MLShapedArray<Float>(sure).scalars, all = MLShapedArray<Float>(prints).scalars
        var found: [(score: Float, x: Int, y: Int)] = []
        for y in 0..<h { for x in 0..<w where heat[y * w + x] > 0.03 {
            let v = Self.sample(trust, 0, gw, gh, Float(x) / Float(w - 1), Float(y) / Float(h - 1))
            found.append((heat[y * w + x] * v, x, y))
        } }
        found.sort { $0.score > $1.score }
        var at: [SIMD3<Float>] = [], p: [Float] = []
        for f in found.prefix(1000) where at.count < most {
            let (a, b) = uprightToSensor((Float(f.x) + 0.5) / Float(w), (Float(f.y) + 0.5) / Float(h), turns: turns)
            guard let z = look.depth.at(a, b) else { continue }
            var v = (0..<64).map { Self.sample(all, $0 * gw * gh, gw, gh, Float(f.x) / Float(w - 1), Float(f.y) / Float(h - 1)) }
            let size = max(1e-6, sqrt(vDSP.sumOfSquares(v)))
            v = vDSP.divide(v, size)
            at.append(look.lens.point(a, b, z))
            p += v
        }
        return Seen(at: at, prints: p)
    }

    /// Between the network's cells, counting nothing beyond the edge, exactly as in the builder.
    private static func sample(_ v: [Float], _ start: Int, _ w: Int, _ h: Int, _ u: Float, _ t: Float) -> Float {
        let x = u * Float(w) - 0.5, y = t * Float(h) - 0.5
        let x0 = Int(x.rounded(.down)), y0 = Int(y.rounded(.down))
        let fx = x - Float(x0), fy = y - Float(y0)
        func at(_ i: Int, _ j: Int) -> Float { i < 0 || j < 0 || i >= w || j >= h ? 0 : v[start + j * w + i] }
        return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy
    }

    /// Brightness only, averaged down to 640 across, turned upright.
    private func prepare(_ image: CVPixelBuffer, turns: Int) {
        CVPixelBufferLockBaseAddress(image, .readOnly)
        CVPixelBufferLockBaseAddress(buffer, [])
        defer { CVPixelBufferUnlockBaseAddress(image, .readOnly); CVPixelBufferUnlockBaseAddress(buffer, []) }
        let planar = CVPixelBufferIsPlanar(image)
        let (w, h) = (CVPixelBufferGetWidth(image), CVPixelBufferGetHeight(image))
        let (sw, sh) = (Self.h, Self.w)
        var small = [UInt8](repeating: 0, count: sw * sh)
        if planar {
            Self.shrink(CVPixelBufferGetBaseAddressOfPlane(image, 0)!.assumingMemoryBound(to: UInt8.self), w, h, CVPixelBufferGetBytesPerRowOfPlane(image, 0), &small, sw, sh)
        } else {
            // Pictures from a file, when trying things out: blue, green, red, nothing.
            let p = CVPixelBufferGetBaseAddress(image)!.assumingMemoryBound(to: UInt8.self), r = CVPixelBufferGetBytesPerRow(image)
            let luma = [UInt8](unsafeUninitializedCapacity: w * h) { to, n in
                for y in 0..<h { for x in 0..<w {
                    let q = p + y * r + x * 4
                    to[y * w + x] = UInt8((Int(q[2]) * 19595 + Int(q[1]) * 38470 + Int(q[0]) * 7471 + 32768) >> 16)
                } }
                n = w * h
            }
            luma.withUnsafeBufferPointer { Self.shrink($0.baseAddress!, w, h, w, &small, sw, sh) }
        }
        small.withUnsafeMutableBytes { s in
            var from = vImage_Buffer(data: s.baseAddress!, height: vImagePixelCount(sh), width: vImagePixelCount(sw), rowBytes: sw)
            var to = vImage_Buffer(data: CVPixelBufferGetBaseAddress(buffer)!, height: vImagePixelCount(Self.h), width: vImagePixelCount(Self.w), rowBytes: CVPixelBufferGetBytesPerRow(buffer))
            vImageRotate90_Planar8(&from, &to, UInt8(turns == 1 ? kRotate90DegreesClockwise : kRotate270DegreesClockwise), 0, vImage_Flags(kvImageNoFlags))
        }
    }

    /// The average of everything under each new pixel, partial ones counted in part.
    static func shrink(_ p: UnsafePointer<UInt8>, _ w: Int, _ h: Int, _ row: Int, _ out: inout [UInt8], _ sw: Int, _ sh: Int) {
        func parts(_ n: Int, _ m: Int) -> [(start: Int, weights: [Float])] {
            let k = Float(n) / Float(m)
            return (0..<m).map { i in
                let a = Float(i) * k, b = min(Float(n), a + k)
                let lo = Int(a), hi = min(n, Int(b.rounded(.up)))
                return (lo, (lo..<hi).map { (min(b, Float($0 + 1)) - max(a, Float($0))) / k })
            }
        }
        let across = parts(w, sw), down = parts(h, sh)
        var line = [Float](repeating: 0, count: w)
        out.withUnsafeMutableBufferPointer { out in
            line.withUnsafeMutableBufferPointer { line in
                for y in 0..<sh {
                    for x in 0..<w { line[x] = 0 }
                    for (k, weight) in down[y].weights.enumerated() {
                        let q = p + (down[y].start + k) * row
                        for x in 0..<w { line[x] += weight * Float(q[x]) }
                    }
                    for x in 0..<sw {
                        var v: Float = 0.5
                        let c = across[x]
                        for k in c.weights.indices { v += c.weights[k] * line[c.start + k] }
                        out[y * sw + x] = UInt8(min(255, v))
                    }
                }
            }
        }
    }
}

/// Names what the camera sees: 365 kinds of things.
public final class ThingEye: @unchecked Sendable {
    public struct Sight: Sendable {
        public var word: Word
        public var score: Float
        /// 0-1 across and down the upright picture.
        public var box: (x0: Float, y0: Float, x1: Float, y1: Float)
        /// Metres from the camera, and where that is in the phone's own world.
        public var distance: Float
        public var at: SIMD3<Float>
    }
    private let net: MLModel
    private let context = CIContext(options: [.workingColorSpace: NSNull(), .cacheIntermediates: false])
    private let buffer: CVPixelBuffer

    public init(_ model: URL) throws {
        let c = MLModelConfiguration()
        // The Neural Engine cannot run this one and its fallback gives worse answers.
        c.computeUnits = .cpuAndGPU
        net = try MLModel(contentsOf: model, configuration: c)
        var b: CVPixelBuffer?
        CVPixelBufferCreate(nil, 640, 640, kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [:], kCVPixelBufferMetalCompatibilityKey: true] as CFDictionary, &b)
        buffer = b!
    }

    /// Not safe to call from two places at once.
    public func see(_ look: Look, least: Float = 0.42) throws -> [Sight] {
        let turns = look.pose.quarterTurns
        var image = CIImage(cvPixelBuffer: look.image).oriented([.up, .right, .down, .left][turns])
        image = image.transformed(by: CGAffineTransform(scaleX: 640 / image.extent.width, y: 640 / image.extent.height))
        context.render(image, to: buffer, bounds: CGRect(x: 0, y: 0, width: 640, height: 640), colorSpace: nil)
        let out = try net.prediction(from: MLDictionaryFeatureProvider(dictionary: ["picture": MLFeatureValue(pixelBuffer: buffer)]))
        guard let s = out.featureValue(for: "scores")?.multiArrayValue, let k = out.featureValue(for: "kinds")?.multiArrayValue, let b = out.featureValue(for: "boxes")?.multiArrayValue else { return [] }
        let scores = MLShapedArray<Float>(s).scalars, kinds = MLShapedArray<Int32>(k).scalars, boxes = MLShapedArray<Float>(b).scalars
        var sights: [Sight] = []
        for i in scores.indices.sorted(by: { scores[$0] > scores[$1] }) {
            guard scores[i] >= least else { break }
            guard let word = Word.all[Int(kinds[i])] else { continue }
            let (cx, cy, w, h) = (boxes[i * 4], boxes[i * 4 + 1], boxes[i * 4 + 2], boxes[i * 4 + 3])
            let box = (x0: max(0, cx - w / 2), y0: max(0, cy - h / 2), x1: min(1, cx + w / 2), y1: min(1, cy + h / 2))
            // The same thing under two names, such as a chair that might be an armchair.
            guard !sights.contains(where: { Self.overlap($0.box, box) > 0.6 && ($0.word.group == word.group || Self.overlap($0.box, box) > 0.85) }) else { continue }
            guard let d = Self.distance(look, box, turns) else { continue }
            let (a, c) = uprightToSensor((box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2, turns: turns)
            sights.append(Sight(word: word, score: scores[i], box: box, distance: d, at: look.pose.world(look.lens.point(a, c, d))))
        }
        return sights
    }
    /// The near side of whatever fills the middle of the box, so the wall behind a chair does not count.
    static func distance(_ look: Look, _ b: (x0: Float, y0: Float, x1: Float, y1: Float), _ turns: Int) -> Float? {
        var v: [Float] = []
        for j in 0..<11 { for i in 0..<11 {
            let u = b.x0 + (b.x1 - b.x0) * (0.2 + 0.06 * Float(i)), t = b.y0 + (b.y1 - b.y0) * (0.2 + 0.06 * Float(j))
            let (a, c) = uprightToSensor(u, t, turns: turns)
            let mm = look.depth.mm[min(look.depth.h - 1, Int(c * Float(look.depth.h))) * look.depth.w + min(look.depth.w - 1, Int(a * Float(look.depth.w)))]
            if mm > 0 { v.append(Float(mm) / 1000) }
        } }
        guard v.count > 20 else { return nil }
        v.sort()
        return v[v.count * 3 / 10]
    }
    static func overlap(_ a: (x0: Float, y0: Float, x1: Float, y1: Float), _ b: (x0: Float, y0: Float, x1: Float, y1: Float)) -> Float {
        let w = min(a.x1, b.x1) - max(a.x0, b.x0), h = min(a.y1, b.y1) - max(a.y0, b.y0)
        guard w > 0, h > 0 else { return 0 }
        let i = w * h
        return i / ((a.x1 - a.x0) * (a.y1 - a.y0) + (b.x1 - b.x0) * (b.y1 - b.y0) - i)
    }
}
