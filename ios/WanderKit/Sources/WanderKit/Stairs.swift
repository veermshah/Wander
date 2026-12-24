import Foundation
import simd

/// Finds stairs and drops ahead from depth alone, before anyone is on them.
public struct StairFinder: Sendable {
    public struct Found: Sendable, Equatable {
        public enum Kind: Sendable { case up, down, drop }
        public var kind: Kind
        /// Metres along the floor to the first step.
        public var distance: Float
        /// Steps in view. There may be more.
        public var steps: Int
        /// The middle of the first step's edge.
        public var at: SIMD3<Float>
        /// Which way they go, clockwise from -z.
        public var facing: Float
    }
    /// Height of the floor someone is standing on, as last seen.
    public private(set) var floor: Float?
    /// How high the phone is held above that floor.
    private var held: Float?
    private var doubted = 0
    private var looks: [Found?] = []
    public init() {}

    /// Something is reported once it has been seen twice in the last four looks.
    public mutating func look(_ look: Look) -> Found? {
        let one = find(look)
        looks.append(one)
        if looks.count > 4 { looks.removeFirst() }
        guard let one else { return nil }
        let same = looks.compactMap { $0 }.filter { ($0.kind == .up) == (one.kind == .up) && simd_distance($0.at, one.at) < 0.6 }
        return same.count >= 2 ? one : nil
    }

    /// What this one look shows, believed or not.
    public mutating func find(_ look: Look) -> Found? {
        let eye = look.pose.spot, d = look.depth
        guard d.w > 8 else { return nil }
        // The floor underfoot: the nearest level surface at about the right height below the hand.
        let near = Self.level(look).filter { let h = eye.y - $0.y; return h > 0.7 && h < 1.9 && hypot($0.x - eye.x, $0.z - eye.z) < 2.2 }
        stand(on: Self.levels(near, eye: eye), eye: eye.y)
        guard let floor, eye.y - floor > 0.6 else { return nil }
        var all: [SIMD3<Float>] = []
        all.reserveCapacity(d.w * d.h / 4)
        for j in stride(from: 0, to: d.h, by: 2) { for i in stride(from: 0, to: d.w, by: 2) {
            let mm = d.mm[j * d.w + i]
            guard mm > 0 else { continue }
            let p = look.pose.world(look.lens.point((Float(i) + 0.5) / Float(d.w), (Float(j) + 0.5) / Float(d.h), Float(mm) / 1000))
            all.append(SIMD3(p.x - eye.x, p.y - floor, p.z - eye.z))
        } }
        // How steeply down the bottom of the picture looks. Anything closer than that is out of view, not absent.
        let ends = [look.lens.point(0, 0.5, 1), look.lens.point(1, 0.5, 1), look.lens.point(0.5, 0, 1), look.lens.point(0.5, 1, 1)].map { look.pose.world($0) - eye }
        let lowest = ends.map { -$0.y / max(0.05, hypot($0.x, $0.z)) }.max()!
        // Someone may come at stairs from an angle, so look a little to each side too.
        var best: (found: Found, fit: Float)?
        for swing in [0, 0.3, -0.3, 0.6, -0.6] as [Float] {
            let facing = look.pose.facing + swing
            let f = SIMD2(sin(facing), -cos(facing)), side = SIMD2(-f.y, f.x)
            var strip: [SIMD3<Float>] = []
            for p in all {
                let s = p.x * side.x + p.z * side.y
                if abs(s) < 0.3 { strip.append(SIMD3(p.x * f.x + p.z * f.y, p.y, s)) }
            }
            for up in [true, false] {
                guard let got = Self.flight(strip, up: up, eye: eye.y - floor, lowest: lowest) else { continue }
                let fit = got.rough + abs(swing) * 0.03
                if best == nil || fit < best!.fit {
                    best = (Found(kind: got.sure ? (up ? .up : .down) : .drop, distance: got.edge, steps: got.sure ? got.steps : 0,
                                  at: SIMD3(eye.x + f.x * got.edge, floor, eye.z + f.y * got.edge), facing: facing), fit)
                }
            }
        }
        return best?.found ?? Self.ledge(all, eye: eye, floor: floor, facing: look.pose.facing)
    }

    /// The floor stops and what lies beyond is lower, but not evenly: a ledge, or stairs seen at an awkward angle.
    static func ledge(_ all: [SIMD3<Float>], eye: SIMD3<Float>, floor: Float, facing: Float) -> Found? {
        let f = SIMD2(sin(facing), -cos(facing)), side = SIMD2(-f.y, f.x), tall = eye.y - floor
        var here: [Float] = [], through: [Float] = []
        for p in all where abs(p.x * side.x + p.z * side.y) < 0.25 {
            let a = p.x * f.x + p.z * f.y
            if abs(p.y) < 0.07 { here.append(a) }
            // Where the line of sight went through the height of the floor.
            else if p.y < -0.25 { through.append(a * tall / (tall - p.y)) }
        }
        guard through.count > 40, here.count > 40 else { return nil }
        here.sort(); through.sort()
        let edge = here[here.count * 97 / 100], hole = through[through.count / 10]
        guard hole > edge - 0.15, hole < edge + 0.5, edge < 3 else { return nil }
        return Found(kind: .drop, distance: edge, steps: 0, at: SIMD3(eye.x + f.x * edge, floor, eye.z + f.y * edge), facing: facing)
    }

    /// Stairs seen from the side are a slope: the higher (or deeper) you look, the farther away it is, evenly.
    /// A wall is equally far all the way up, a table or couch jumps once, and no ramp in a home is this steep.
    /// Points are metres ahead, above the floor, and to the side.
    static func flight(_ points: [SIMD3<Float>], up: Bool, eye: Float, lowest: Float) -> (edge: Float, steps: Int, rough: Float, sure: Bool)? {
        let size: Float = 0.04, least: Float = up ? 0.06 : 0.1
        func fronts(_ keep: (SIMD3<Float>) -> Bool) -> [(h: Float, x: Float)] {
            var bins = [[Float]](repeating: [], count: 40)
            for p in points where keep(p) {
                let h = up ? p.y : -p.y
                guard h > least, p.x > 0.1, p.x < 4 else { continue }
                let k = Int((h - least) / size)
                if k < bins.count { bins[k].append(p.x) }
            }
            var out: [(h: Float, x: Float)] = []
            var empty = 0
            for (k, var b) in bins.enumerated() {
                guard b.count >= 4 else { empty += 1; if empty > (up ? 4 : 7) { break }; continue }
                b.sort()
                let x = b[b.count / 8]
                if x < (eye - (up ? 1 : -1) * (least + Float(k) * size)) / max(0.1, lowest) + 0.08 { continue }
                // Where the slope ends: a landing, the wall behind it, or something in front.
                if let l = out.last, x - l.x > 0.45 || x < l.x - 0.12 { break }
                out.append((least + (Float(k) + 0.5) * size, x))
                empty = 0
            }
            return out
        }
        func line(_ v: [(h: Float, x: Float)]) -> (start: Float, lean: Float, rough: Float, tall: Float)? {
            guard v.count >= (up ? 5 : 3), v[0].h < (up ? 0.55 : 0.4) else { return nil }
            let n = Float(v.count), mh = v.reduce(0) { $0 + $1.h } / n, mx = v.reduce(0) { $0 + $1.x } / n
            let hh = v.reduce(0) { $0 + ($1.h - mh) * ($1.h - mh) }, hx = v.reduce(0) { $0 + ($1.h - mh) * ($1.x - mx) }
            let lean = hx / hh, start = mx - lean * mh
            let rough = sqrt(v.reduce(0) { let e = $1.x - start - lean * $1.h; return $0 + e * e } / n)
            return (start, lean, rough, v.last!.h - v[0].h)
        }
        let v = fronts { _ in true }
        guard let all = line(v), all.lean > 0.85, all.lean < 2.4, all.rough < 0.11, all.tall > (up ? 0.44 : 0.28) else { return nil }
        // The whole width has to climb together, or it is a chair at an angle.
        for half in [fronts { $0.z < -0.03 }, fronts { $0.z > 0.03 }] {
            guard let l = line(half), l.lean > 0.6, l.lean < 2.8, abs((l.start + l.lean * 0.4) - (all.start + all.lean * 0.4)) < 0.3 else { return nil }
        }
        // The bottom may be out of the picture already, so carry the slope down to the first riser.
        // Going down, the floor's edge hides the near side of the first stair.
        let edge = max(0, up ? all.start + all.lean * 0.0925 : min(all.start + all.lean * 0.185, v[0].h < 0.3 ? v[0].x * eye / (eye + v[0].h) : .infinity))
        // From too far back only the line of sight over the edge shows. That is surely a drop, but maybe not stairs.
        let sight = edge / eye
        let sure = up || all.lean > sight * 1.12 || sight < 0.9
        return (edge, max(2, Int((v.last!.h / 0.185).rounded())), all.rough, sure)
    }

    /// Points on surfaces that face up: floors, treads and tabletops.
    public static func level(_ look: Look) -> [SIMD3<Float>] {
        let d = look.depth
        guard d.w > 8 else { return [] }
        let step = 2
        let (cols, rows) = (d.w / step, d.h / step)
        var world = [SIMD3<Float>?](repeating: nil, count: cols * rows)
        for j in 0..<rows { for i in 0..<cols {
            let mm = d.mm[j * step * d.w + i * step]
            guard mm > 0 else { continue }
            world[j * cols + i] = look.pose.world(look.lens.point((Float(i * step) + 0.5) / Float(d.w), (Float(j * step) + 0.5) / Float(d.h), Float(mm) / 1000))
        } }
        var out: [SIMD3<Float>] = []
        let r = 2
        for j in r..<(rows - r) { for i in r..<(cols - r) {
            guard let p = world[j * cols + i], let l = world[j * cols + i - r], let t = world[(j - r) * cols + i], let m = world[j * cols + i + r], let b = world[(j + r) * cols + i] else { continue }
            let n = simd_cross(m - l, b - t)
            let size = simd_length(n)
            guard size > 1e-7, abs(n.y) / size > 0.85, max(simd_distance(l, m), simd_distance(t, b)) < 0.35 else { continue }
            out.append(p)
        } }
        return out
    }

    /// Heights at which there is something level nearby, and how much of it.
    static func levels(_ p: [SIMD3<Float>], eye: SIMD3<Float>) -> [(y: Float, weight: Float)] {
        guard p.count > 60 else { return [] }
        var bins: [Int: (n: Float, sum: Float)] = [:]
        for q in p {
            let k = Int((q.y / 0.04).rounded())
            // Nearer floor is more likely to be the floor underfoot.
            let w = 1 / (0.4 + hypot(q.x - eye.x, q.z - eye.z))
            bins[k, default: (0, 0)].n += w
            bins[k]!.sum += w * q.y
        }
        return bins.keys.sorted().compactMap { k in
            let near = (-1...1).compactMap { bins[k + $0] }, n = near.reduce(0) { $0 + $1.n }
            guard bins[k]!.n >= max(bins[k - 1]?.n ?? 0, bins[k + 1]?.n ?? 0), n > 20 else { return nil }
            return (near.reduce(0) { $0 + $1.sum } / n, n)
        }
    }
    /// When the floor itself is out of the picture, the first stair looks like a floor too. But a floor does not
    /// come closer to the hand unless the hand went down.
    private mutating func stand(on levels: [(y: Float, weight: Float)], eye: Float) {
        guard let old = floor, let held else {
            if let l = levels.max(by: { $0.weight < $1.weight }) { (floor, self.held) = (l.y, eye - l.y) }
            return
        }
        // Either the floor stayed where it was, or it rose or fell with the person, on stairs.
        func likely(_ y: Float) -> Bool { abs(y - old) < 0.07 || abs(eye - held - y) < 0.07 }
        let best = levels.filter { likely($0.y) }.max { $0.weight < $1.weight }
        let any = levels.max { $0.weight < $1.weight }
        if let best, best.weight * 4 > any!.weight {
            floor = best.y
            self.held = held + (eye - best.y - held) * 0.3
            doubted = 0
        } else if let any {
            doubted += 1
            if doubted > 14 { (floor, self.held, doubted) = (any.y, eye - any.y, 0) }
        }
    }
}

/// Knows when someone is going up or down, without being told, from how the phone rises as it moves along.
public struct Climber: Sendable {
    public enum Way: Sendable { case up, down }
    public enum News: Sendable, Equatable {
        case started(Way)
        /// Metres climbed (negative going down), and how many steps that is.
        case ended(Way, metres: Float, steps: Int)
    }
    public private(set) var way: Way?
    private var trail: [(t: Double, p: SIMD3<Float>, along: Float, baro: Double?)] = []
    private var start: (y: Float, baro: Double?) = (0, nil)
    private var along: Float = 0
    private var flatSince: (along: Float, y: Float)?
    public init() {}

    public mutating func moved(to p: SIMD3<Float>, at t: Double, climbed: Double? = nil) -> News? {
        if let l = trail.last {
            guard t - l.t > 0.09 else { return nil }
            along += hypot(p.x - l.p.x, p.z - l.p.z)
        }
        trail.append((t, p, along, climbed))
        trail.removeAll { t - $0.t > 3.2 }
        guard let old = trail.first else { return nil }
        guard let way else {
            // Stairs lift someone while they move along. Raising a hand, sitting down and riding an elevator do not.
            var rise: Float = 0, run: Float = 0, long = 0.0, from = old
            for x in trail where x.t - from.t >= 0.35 {
                let (up, on) = (x.p.y - from.p.y, x.along - from.along)
                if abs(up) > 0.05, on > abs(up) * 0.65, abs(up) > on * 0.3 { (rise, run, long) = (rise + up, run + on, long + x.t - from.t) }
                from = x
            }
            guard abs(rise) > 0.42, long > 1, abs(rise) / run > 0.33 else { return nil }
            let w: Way = rise > 0 ? .up : .down
            way = w
            start = (old.p.y, old.baro)
            flatSince = nil
            return .started(w)
        }
        // Over when a stretch as long as three treads has not gone up or down by even one.
        if let f = flatSince {
            if abs(p.y - f.y) > 0.14 { flatSince = (along, p.y) }
            else if along - f.along > 0.8 {
                let total = p.y - start.y
                self.way = nil
                trail.removeAll()
                flatSince = nil
                if let a = start.baro, let b = climbed, abs(total) > 1.5, (b - a) / Double(total) < 0.3 { return nil }
                return .ended(total == 0 ? way : total > 0 ? .up : .down, metres: total, steps: Int((abs(total) / 0.185).rounded()))
            }
        } else { flatSince = (along, p.y) }
        return nil
    }
}

/// Keeps count of the floors of a home that has no map yet.
public struct Storeys: Sendable {
    public private(set) var heights: [Float] = [0]
    public private(set) var now = 0
    public init() {}
    /// Adds a climb and says which floor that is. A landing halfway is not a floor of its own.
    public mutating func climbed(_ metres: Float) -> Int {
        let y = heights[now] + metres
        if let i = heights.indices.min(by: { abs(heights[$0] - y) < abs(heights[$1] - y) }), abs(heights[i] - y) < 1.0 { now = i } else {
            heights.append(y)
            heights.sort()
            now = heights.firstIndex(of: y)!
        }
        return now
    }
}
