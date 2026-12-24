import Accelerate
import Foundation
import simd

/// A turn about the vertical and a shift. Gravity settles everything else.
public struct Shift: Sendable, Equatable {
    public var yaw: Float
    public var by: SIMD3<Float>
    public init(yaw: Float, by: SIMD3<Float>) { (self.yaw, self.by) = (yaw, by) }
    public static let none = Shift(yaw: 0, by: .zero)
    public var inverse: Shift { Shift(yaw: -yaw, by: -Shift(yaw: -yaw, by: .zero)(by)) }
    public func callAsFunction(_ p: SIMD3<Float>) -> SIMD3<Float> {
        let c = cos(yaw), s = sin(yaw)
        return SIMD3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z) + by
    }
    public func callAsFunction(_ m: simd_float4x4) -> simd_float4x4 {
        let c = cos(yaw), s = sin(yaw)
        return simd_float4x4(SIMD4(c, 0, -s, 0), SIMD4(0, 1, 0, 0), SIMD4(s, 0, c, 0), SIMD4(by.x, by.y, by.z, 1)) * m
    }
}

/// Small distinctive spots seen in one picture.
public struct Seen: Sendable {
    /// Metres from the camera, y down and z ahead.
    public var at: [SIMD3<Float>]
    /// 64 numbers for each.
    public var prints: [Float]
    public init(at: [SIMD3<Float>], prints: [Float]) { (self.at, self.prints) = (at, prints) }
}

/// The positioning map of a home (place.wmap): where thousands of distinctive spots are, and what each looks like.
public struct PlaceMap: Sendable {
    public let at: [SIMD3<Float>]
    let prints: [Float]
    public init(_ data: Data) throws {
        let b = [UInt8](data)
        guard b.count >= 32, b[0..<4].elementsEqual("WMAP".utf8), b.u32(4) == 1, b.u32(12) == 64 else { throw Ground.Broken() }
        let n = Int(b.u32(8))
        guard b.count == 32 + n * 71, n > 8 else { throw Ground.Broken() }
        let o = SIMD3(b.f32(16), b.f32(20), b.f32(24)), step = b.f32(28)
        at = (0..<n).map { i in o + step * SIMD3(Float(b.i16(32 + i * 6)), Float(b.i16(34 + i * 6)), Float(b.i16(36 + i * 6))) }
        let start = 32 + n * 7
        // Laid out number by number instead of spot by spot, which is how they get multiplied.
        var p = [Float](repeating: 0, count: n * 64)
        for i in 0..<n { for k in 0..<64 { p[k * n + i] = Float(Int8(bitPattern: b[start + i * 64 + k])) / 127 } }
        prints = p
    }

    public struct Answer: Sendable {
        /// From the phone's own world to the home.
        public var shift: Shift
        /// How many spots agree.
        public var count: Int
        /// How many times better this is than the next best place.
        public var clear: Float
    }

    /// Where a phone is, from one picture. `pose` only has to be right about which way is down.
    public func locate(_ seen: Seen, pose: simd_float4x4, most: Int = 700, least: Float = 0.72) -> Answer? {
        let n = min(most, seen.at.count), m = at.count
        guard n >= 12 else { return nil }
        // Up to four candidates each, because kitchens have more than one identical cupboard door.
        var pairs: [(like: Float, a: Int32, b: Int32)] = []
        let chunk = 128
        var like = [Float](repeating: 0, count: chunk * m)
        for start in stride(from: 0, to: n, by: chunk) {
            let rows = min(chunk, n - start)
            seen.prints.withUnsafeBufferPointer { q in
                vDSP_mmul(q.baseAddress! + start * 64, 1, prints, 1, &like, 1, vDSP_Length(rows), vDSP_Length(m), 64)
            }
            like.withUnsafeBufferPointer { like in
                for r in 0..<rows {
                    var top: [(Float, Int32)] = []
                    let row = like.baseAddress! + r * m
                    var floor = least
                    for j in 0..<m where row[j] > floor {
                        let k = top.firstIndex { $0.0 < row[j] } ?? top.count
                        top.insert((row[j], Int32(j)), at: k)
                        if top.count > 4 { top.removeLast() }
                        if top.count == 4 { floor = top[3].0 }
                    }
                    for t in top { pairs.append((t.0, Int32(start + r), t.1)) }
                }
            }
        }
        guard pairs.count >= 10 else { return nil }
        pairs.sort { $0.like > $1.like }
        pairs = Array(pairs.prefix(1200))
        let level = pose.turn
        let a = pairs.map { p in let v = seen.at[Int(p.a)]; return level * SIMD3(v.x, -v.y, -v.z) }
        let b = pairs.map { at[Int($0.b)] }
        let slack = pairs.map { 0.04 + 0.02 * seen.at[Int($0.a)].z }
        guard let got = Rigid.ransac(a, b, slack, tries: 3000, seed: 1) else { return nil }
        func spots(_ keep: (Int) -> Bool) -> Int { Set(pairs.indices.filter(keep).map { pairs[$0].a }).count }
        let count = spots { got.inside[$0] }
        // Two identical doors fit the same view equally well, so look for a second answer among the matches left over.
        let rest = pairs.indices.filter { !got.inside[$0] }
        var second = 0
        if rest.count > 10, let other = Rigid.ransac(rest.map { a[$0] }, rest.map { b[$0] }, rest.map { slack[$0] }, tries: 2000, seed: 2) {
            second = Set(rest.indices.filter { other.inside[$0] }.map { pairs[rest[$0]].a }).count
        }
        let s = got.shift
        return Answer(shift: Shift(yaw: s.yaw, by: s(-pose.spot)), count: count, clear: Float(count) / Float(max(1, second)))
    }
}

enum Rigid {
    static func fit(_ a: [SIMD3<Float>], _ b: [SIMD3<Float>], _ w: [Float]) -> Shift {
        let sum = w.reduce(0, +)
        var ca = SIMD3<Float>.zero, cb = SIMD3<Float>.zero
        for i in a.indices { ca += a[i] * w[i]; cb += b[i] * w[i] }
        ca /= sum; cb /= sum
        var s: Float = 0, c: Float = 0
        for i in a.indices {
            let p = a[i] - ca, q = b[i] - cb
            s += w[i] * (q.x * p.z - q.z * p.x)
            c += w[i] * (q.x * p.x + q.z * p.z)
        }
        let yaw = atan2(s, c)
        return Shift(yaw: yaw, by: cb - Shift(yaw: yaw, by: .zero)(ca))
    }

    /// Two matches are enough for a guess when both sides know which way is down.
    static func ransac(_ a: [SIMD3<Float>], _ b: [SIMD3<Float>], _ slack: [Float], tries: Int, seed: UInt64) -> (shift: Shift, inside: [Bool])? {
        let n = a.count
        guard n >= 4 else { return nil }
        var rng = Dice(seed)
        var best = 0
        var guess = Shift.none
        a.withUnsafeBufferPointer { a in b.withUnsafeBufferPointer { b in slack.withUnsafeBufferPointer { slack in
            for _ in 0..<tries {
                let i = rng.pick(n), j = rng.pick(n)
                let da = a[j] - a[i], db = b[j] - b[i], loose = slack[i] + slack[j]
                guard abs(simd_length(da) - simd_length(db)) < loose, abs(da.y - db.y) < loose, min(hypot(da.x, da.z), hypot(db.x, db.z)) > 0.25 else { continue }
                let yaw = atan2(db.x * da.z - db.z * da.x, db.x * da.x + db.z * da.z)
                let turned = Shift(yaw: yaw, by: .zero)
                let by = b[i] - turned(a[i])
                let c = cos(yaw), s = sin(yaw)
                var count = 0
                for k in 0..<n {
                    let p = a[k]
                    let d = SIMD3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z) + by - b[k]
                    count += simd_length_squared(d) < slack[k] * slack[k] ? 1 : 0
                }
                if count > best { (best, guess) = (count, Shift(yaw: yaw, by: by)) }
            }
        } } }
        guard best >= 3 else { return nil }
        func agree(_ s: Shift) -> [Bool] { (0..<n).map { simd_distance(s(a[$0]), b[$0]) < slack[$0] } }
        var inside = agree(guess)
        for _ in 0..<3 {
            let k = inside.indices.filter { inside[$0] }
            guard k.count >= 3 else { return nil }
            guess = fit(k.map { a[$0] }, k.map { b[$0] }, k.map { 1 / (slack[$0] * slack[$0]) })
            inside = agree(guess)
        }
        return (guess, inside)
    }
}

/// Dice that always roll the same, so the same picture always gives the same answer.
struct Dice {
    private var s: UInt64
    init(_ seed: UInt64) { s = seed &* 0x9E3779B97F4A7C15 }
    mutating func pick(_ n: Int) -> Int {
        s = s &+ 0x9E3779B97F4A7C15
        var z = s
        z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9
        z = (z ^ (z >> 27)) &* 0x94D049BB133111EB
        return Int((z ^ (z >> 31)) % UInt64(n))
    }
}

/// Holds the phone's own sense of movement in place on the home's map.
///
/// The phone knows how it moved, second by second, but not where it started, and it drifts. A picture says where
/// it is outright, but once in a while it is fooled by something that looks the same elsewhere. So one picture is never
/// believed by itself: pictures taken from different spots have to agree with each other about how the two fit together.
public struct Tether: Sendable {
    public struct Fix: Sendable { var shift: Shift; var from: SIMD3<Float>; var facing: Float; var count: Int; var clear: Float; var t: Double }
    public private(set) var shift: Shift?
    /// Metres walked since a picture last confirmed the position.
    public private(set) var sinceSure: Float = 0
    private var recent: [Fix] = []
    private var last: SIMD3<Float>?
    public init() {}

    /// About how far off the position could be, in metres.
    public var doubt: Float { 0.05 + 0.03 * sinceSure }

    public mutating func walked(_ pose: simd_float4x4) {
        if let last { sinceSure += min(1, simd_distance(last, pose.spot)) }
        last = pose.spot
    }
    public mutating func lost() { (shift, recent, sinceSure) = (nil, [], 0) }

    /// `stands` says whether a position in the home is one a person could be in.
    @discardableResult
    public mutating func heard(_ a: PlaceMap.Answer, pose: simd_float4x4, at t: Double, stands: (SIMD3<Float>) -> Bool) -> Bool {
        guard a.count >= 14, a.clear >= 1.3, stands(a.shift(pose.spot)) else { return false }
        let fix = Fix(shift: a.shift, from: pose.spot, facing: pose.facing, count: a.count, clear: a.clear, t: t)
        recent.removeAll { t - $0.t > 25 }
        recent.append(fix)
        if recent.count > 12 { recent.removeFirst() }
        func same(_ s: Shift, _ o: Shift, _ far: Float) -> Bool { abs(turnBetween(s.yaw, o.yaw)) < 0.09 && simd_distance(s(pose.spot), o(pose.spot)) < far }
        if let now = shift, same(now, fix.shift, 0.25 + 0.06 * sinceSure) {
            // Lean on the new picture more the further the phone has walked on its own.
            let k = min(0.8, 0.25 + 0.15 * sinceSure)
            let yaw = now.yaw + turnBetween(now.yaw, fix.shift.yaw) * k
            let here = simd_mix(now(pose.spot), fix.shift(pose.spot), SIMD3(repeating: k))
            shift = Shift(yaw: yaw, by: here - Shift(yaw: yaw, by: .zero)(pose.spot))
            sinceSure = 0
            return true
        }
        let friends = recent.filter { same($0.shift, fix.shift, 0.3) }
        // Two pictures from the same spot make the same mistake.
        let apart = friends.contains { a in friends.contains { b in simd_distance(a.from, b.from) > 0.25 || abs(turnBetween(a.facing, b.facing)) > 0.35 } }
        let strength = friends.reduce(0) { $0 + min(60, $1.count) }
        let needed = shift == nil ? 2 : 3
        guard friends.count >= needed, apart, strength >= 60, friends.count * 2 > recent.suffix(6).count else { return false }
        let w = friends.map { Float($0.count) }, sum = w.reduce(0, +)
        let yaw = fix.shift.yaw + zip(friends, w).reduce(0) { $0 + turnBetween(fix.shift.yaw, $1.0.shift.yaw) * $1.1 } / sum
        let here = zip(friends, w).reduce(SIMD3<Float>.zero) { $0 + $1.0.shift(pose.spot) * $1.1 } / sum
        shift = Shift(yaw: yaw, by: here - Shift(yaw: yaw, by: .zero)(pose.spot))
        recent = friends
        sinceSure = 0
        return true
    }
}
