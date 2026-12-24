import CoreVideo
import Foundation
import simd
@testable import WanderKit

/// A room made of boxes, seen the way a phone's LiDAR would: 256 x 192, a little noisy, a little smeared.
struct Scene {
    struct Box { var lo, hi: SIMD3<Float> }
    var boxes: [Box] = []

    mutating func box(_ x: ClosedRange<Float>, _ y: ClosedRange<Float>, _ z: ClosedRange<Float>) { boxes.append(Box(lo: SIMD3(x.lowerBound, y.lowerBound, z.lowerBound), hi: SIMD3(x.upperBound, y.upperBound, z.upperBound))) }

    /// A hallway 4 m wide with a wall `back` metres ahead of the origin, looking along -z.
    static func hall(back: Float = 5, floorTo: Float? = nil) -> Scene {
        var s = Scene()
        s.box(-3...3, -0.1...0, -(floorTo ?? back)...4)
        s.box(-3...(-2), -4...4, -back...4)
        s.box(2...3, -4...4, -back...4)
        s.box(-3...3, -4...4, (-back - 0.1)...(-back))
        return s
    }
    static func stairsUp(_ d: Float, rise: Float = 0.185, run: Float = 0.27, steps: Int = 14, wide: Float = 0.5) -> Scene {
        var s = hall(back: d + Float(steps) * run + 1)
        for i in 0..<steps { s.box(-wide...wide, 0...(Float(i + 1) * rise), -(d + Float(steps) * run + 1)...(-(d + Float(i) * run))) }
        s.box(-3...(-wide), 0...4, -9...(-d - 0.05))
        s.box(wide...3, 0...4, -9...(-d - 0.05))
        return s
    }
    static func stairsDown(_ d: Float, rise: Float = 0.185, run: Float = 0.27, steps: Int = 14, wide: Float = 0.5) -> Scene {
        var s = hall(back: d + Float(steps) * run + 1.5, floorTo: d)
        for i in 0..<steps { s.box(-wide...wide, (-Float(i + 1) * rise - 0.1)...(-Float(i + 1) * rise), -(d + Float(i + 1) * run)...(-(d + Float(i) * run))) }
        s.box(-3...3, -4...(-Float(steps) * rise), -(d + Float(steps) * run + 1.5)...(-(d + Float(steps) * run)))
        s.box(-3...(-wide), -4...4, -12...(-d))
        s.box(wide...3, -4...4, -12...(-d))
        return s
    }

    /// The phone 1.35 m up at the origin, turned `yaw` to the right and tilted down by `tilt`.
    func look(yaw: Float = 0, tilt: Float = 0.4, up: Float = 1.35, seed: UInt64 = 1, t: Double = 0) -> Look {
        let ahead = SIMD3<Float>(sin(yaw) * cos(tilt), -sin(tilt), -cos(yaw) * cos(tilt))
        let right = SIMD3<Float>(cos(yaw), 0, sin(yaw))
        let top = simd_cross(right, ahead)
        // Held upright, the sensor's +x points down the phone and its +y to the right.
        let pose = simd_float4x4(SIMD4(-top, 0), SIMD4(right, 0), SIMD4(-ahead, 0), SIMD4(0, up, 0, 1))
        let lens = Lens(w: 1440, h: 1080, fx: 1072, fy: 1072, cx: 720, cy: 540)
        var rng = Dice(seed)
        var z = [Float](repeating: 0, count: 256 * 192)
        for j in 0..<192 { for i in 0..<256 {
            let c = lens.point((Float(i) + 0.5) / 256, (Float(j) + 0.5) / 192, 1)
            let dir = pose.turn * SIMD3(c.x, -c.y, -c.z)
            var best: Float = 99
            for b in boxes {
                let a = (b.lo - pose.spot) / dir, e = (b.hi - pose.spot) / dir
                let near = simd_reduce_max(simd_min(a, e)), far = simd_reduce_min(simd_max(a, e))
                if near < far, near > 0.05, near < best { best = near }
            }
            z[j * 256 + i] = best
        } }
        var mm = [UInt16](repeating: 0, count: z.count)
        for j in 1..<191 { for i in 1..<255 {
            var sum: Float = 0
            for q in -1...1 { for p in -1...1 { sum += z[(j + q) * 256 + i + p] } }
            let noise = (Float(rng.pick(2001)) - 1000) / 1000 * 0.012 * (sum / 9)
            let d = sum / 9 + noise
            if d < Depth.far { mm[j * 256 + i] = UInt16(d * 1000) }
        } }
        return Look(time: t, pose: pose, lens: lens, depth: Depth(w: 256, h: 192, mm: mm), image: Self.blank)
    }
    nonisolated(unsafe) static let blank: CVPixelBuffer = { var b: CVPixelBuffer?; CVPixelBufferCreate(nil, 8, 8, kCVPixelFormatType_32BGRA, nil, &b); return b! }()
}
