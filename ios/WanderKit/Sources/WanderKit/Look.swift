import CoreVideo
import Foundation
import simd

/// One moment from the camera: the picture, how far everything in it is, and where the phone was.
public struct Look: @unchecked Sendable {
    /// Seconds.
    public var time: Double
    /// Camera to world, the way ARKit gives it: y up, looking along -z, +x down the phone when it is held upright.
    public var pose: simd_float4x4
    public var lens: Lens
    public var depth: Depth
    /// As it comes off the sensor, sideways when the phone is upright.
    public var image: CVPixelBuffer
    /// Metres climbed since the start, from the barometer.
    public var climbed: Double?

    public init(time: Double, pose: simd_float4x4, lens: Lens, depth: Depth, image: CVPixelBuffer, climbed: Double? = nil) {
        (self.time, self.pose, self.lens, self.depth, self.image, self.climbed) = (time, pose, lens, depth, image, climbed)
    }
}

public struct Lens: Sendable, Equatable {
    /// Size of the picture the other numbers belong to.
    public var w, h: Float
    public var fx, fy, cx, cy: Float
    public init(w: Float, h: Float, fx: Float, fy: Float, cx: Float, cy: Float) {
        (self.w, self.h, self.fx, self.fy, self.cx, self.cy) = (w, h, fx, fy, cx, cy)
    }
    public func scaled(to width: Float) -> Lens {
        let k = width / w
        return Lens(w: width, h: h * k, fx: fx * k, fy: fy * k, cx: cx * k, cy: cy * k)
    }
    /// Metres from the camera (+x right, +y down, +z ahead, in the sensor's own picture) of a point 0-1 across and down, `z` away.
    public func point(_ a: Float, _ b: Float, _ z: Float) -> SIMD3<Float> {
        SIMD3((a * w - cx) / fx * z, (b * h - cy) / fy * z, z)
    }
}

/// Millimetres along the view, 0 where the sensor was not sure.
public struct Depth: Sendable {
    public static let far: Float = 5
    public var w, h: Int
    public var mm: [UInt16]
    public init(w: Int, h: Int, mm: [UInt16]) {
        precondition(mm.count == w * h)
        (self.w, self.h, self.mm) = (w, h, mm)
    }
    public static let none = Depth(w: 1, h: 1, mm: [0])

    /// From LiDAR metres and how sure it is of each (0, 1 or 2). Readings it half trusts are kept only up close.
    public init(w: Int, h: Int, metres: (Int) -> Float, sure: (Int) -> UInt8) {
        var mm = [UInt16](repeating: 0, count: w * h)
        for i in 0..<(w * h) {
            let d = metres(i)
            let s = sure(i)
            if d.isFinite, d > 0.15, d < Depth.far, s == 2 || (s == 1 && d < 2.5) { mm[i] = UInt16((d * 1000).rounded()) }
        }
        self.init(w: w, h: h, mm: mm)
    }

    /// Metres at a point 0-1 across and down, or nil on an edge, where it could be either surface.
    public func at(_ a: Float, _ b: Float, near: Float = 0.25) -> Float? {
        let x = min(max(Int(a * Float(w)), 1), w - 2), y = min(max(Int(b * Float(h)), 1), h - 2)
        guard w > 2, h > 2 else { return nil }
        var v = [Float](repeating: 0, count: 9)
        for j in 0..<3 { for i in 0..<3 { v[j * 3 + i] = Float(mm[(y + j - 1) * w + x + i - 1]) / 1000 } }
        v.sort()
        return v[0] > near && v[8] < Depth.far && v[8] - v[0] < 0.04 + 0.06 * v[4] ? v[4] : nil
    }
}

public extension simd_float4x4 {
    var spot: SIMD3<Float> { SIMD3(columns.3.x, columns.3.y, columns.3.z) }
    var turn: simd_float3x3 { simd_float3x3(SIMD3(columns.0.x, columns.0.y, columns.0.z), SIMD3(columns.1.x, columns.1.y, columns.1.z), SIMD3(columns.2.x, columns.2.y, columns.2.z)) }
    /// Turns a point from `Lens.point` (y down, z ahead) into the world.
    func world(_ p: SIMD3<Float>) -> SIMD3<Float> { turn * SIMD3(p.x, -p.y, -p.z) + spot }

    /// Which way someone holding the phone is facing, clockwise from -z, as seen from above.
    /// Works for a phone held upright, tilted down at the floor, or nearly flat.
    var facing: Float {
        let ahead = -columns.2
        // Pointing at the floor, "ahead" is where the top of the phone points. The top is -x, because +x runs down the phone.
        let top = -columns.0
        let flat = hypot(ahead.x, ahead.z)
        let blend = min(1, max(0, (flat - 0.25) / 0.35))
        let v = ahead * blend + top * (1 - blend) * (ahead.y < 0 ? 1 : -1)
        return atan2(v.x, -v.z)
    }
    /// How many quarter turns clockwise stand the sensor's picture upright. 1 when the phone is held normally.
    var quarterTurns: Int {
        let d = turn.transpose * SIMD3<Float>(0, -1, 0)
        let down = SIMD2(d.x, -d.y)
        if abs(down.x) > abs(down.y) { return down.x > 0 ? 1 : 3 }
        return down.y > 0 ? 0 : 2
    }
}

/// Where a point of the upright picture is on the sensor, both 0-1 across and down.
public func uprightToSensor(_ u: Float, _ v: Float, turns: Int) -> (Float, Float) {
    switch turns {
    case 1: (v, 1 - u)
    case 2: (1 - u, 1 - v)
    case 3: (1 - v, u)
    default: (u, v)
    }
}

/// The difference between two directions, from -pi to pi.
public func turnBetween(_ a: Float, _ b: Float) -> Float { atan2(sin(b - a), cos(b - a)) }
