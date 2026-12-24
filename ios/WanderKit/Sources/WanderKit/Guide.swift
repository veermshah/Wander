import Foundation
import simd

/// Something to say. The highest rank wins when two come at once.
public struct Cue: Sendable, Equatable {
    public enum Rank: Int, Sendable, Comparable {
        case info, turn, hazard, stop
        public static func < (a: Self, b: Self) -> Bool { a.rawValue < b.rawValue }
    }
    public var text: String
    public var rank: Rank
    public init(_ text: String, _ rank: Rank = .info) { (self.text, self.rank) = (text, rank) }
}

/// Talks someone from where they are to a place in their home.
public final class Guide {
    public struct Event: Sendable, Equatable {
        public enum Kind: Sendable, Equatable { case turn(Float), stairs(up: Bool, steps: Int, until: Float), end }
        public var kind: Kind
        /// Metres along the way.
        public var s: Float
    }
    public let place: Home.Place
    public private(set) var arrived = false
    public private(set) var left: Float = 0
    public private(set) var way: [SIMD3<Float>] = []
    public private(set) var events: [Event] = []
    /// What comes next, for the screen.
    public private(set) var next = ""
    private let ground: Ground, home: Home, stride: Float
    private var along: [Float] = []
    private var i = 0
    private var said = Set<Int>()
    private var begun = false
    private var offSince: Double?, corrected = -Double.infinity, astraySince: Double?, spoke = -Double.infinity

    public init?(ground: Ground, home: Home, to place: Home.Place, from p: SIMD3<Float>, stride: Float = 0.65) {
        (self.ground, self.home, self.place, self.stride) = (ground, home, place, stride)
        guard plan(from: p) else { return nil }
    }

    private func plan(from p: SIMD3<Float>) -> Bool {
        guard let start = ground.below(p, wide: 1.2)?.node else { return false }
        let nodes = ground.path(from: start, to: ground.nearest(place.at))
        guard !nodes.isEmpty else { return false }
        var w = nodes.map(ground.at)
        for _ in 0..<6 { for k in w.indices.dropFirst().dropLast() {
            let q = (w[k - 1] + 2 * w[k] + w[k + 1]) / 4
            if ground.under(SIMD3(q.x, ground.y[nodes[k]], q.z)) != nil { w[k] = q }
        } }
        way = w
        along = [0]
        for k in w.indices.dropFirst() { along.append(along[k - 1] + hypot(w[k].x - w[k - 1].x, w[k].z - w[k - 1].z)) }
        events = Self.events(w, along, nodes.map { ground.stairs[$0] }, home)
        (i, said, left) = (0, [], along.last!)
        return true
    }

    static func events(_ w: [SIMD3<Float>], _ s: [Float], _ onStairs: [Bool], _ home: Home) -> [Event] {
        var out: [Event] = []
        // Stairs: a stretch marked as such that really changes height.
        var k = 0
        while k < w.count {
            guard onStairs[k] else { k += 1; continue }
            var e = k
            while e + 1 < w.count, onStairs[e + 1] || (e + 4 < w.count && onStairs[e + 2...min(w.count - 1, e + 4)].contains(true)) { e += 1 }
            let rise = w[e].y - w[k].y
            if abs(rise) > 0.3 {
                let (low, high) = rise > 0 ? (w[k], w[e]) : (w[e], w[k])
                let known = home.stairs.first { simd_distance(SIMD3($0.bottom[0], $0.bottom[1], $0.bottom[2]), low) < 1.4 && simd_distance(SIMD3($0.top[0], $0.top[1], $0.top[2]), high) < 1.4 }
                out.append(Event(kind: .stairs(up: rise > 0, steps: known?.steps ?? max(1, Int((abs(rise) / 0.185).rounded())), until: s[e]), s: s[k]))
            }
            k = e + 1
        }
        // Turns: where the way before and the way after point in clearly different directions.
        func spot(_ d: Float) -> SIMD3<Float> {
            let d = min(max(d, 0), s.last!)
            let j = max(1, s.firstIndex { $0 >= d } ?? s.count - 1)
            guard s.count > 1, s[j] > s[j - 1] else { return w[min(j, w.count - 1)] }
            return simd_mix(w[j - 1], w[j], SIMD3(repeating: (d - s[j - 1]) / (s[j] - s[j - 1])))
        }
        func heading(_ a: Float, _ b: Float) -> Float { let p = spot(a), q = spot(b); return atan2(q.x - p.x, -(q.z - p.z)) }
        var bends: [(s: Float, by: Float)] = []
        var d: Float = 0.45
        while d < s.last! - 0.35 {
            bends.append((d, turnBetween(heading(d - 0.7, d - 0.1), heading(d + 0.1, d + 0.7))))
            d += 0.1
        }
        while let top = bends.max(by: { abs($0.by) < abs($1.by) }), abs(top.by) > 0.6 {
            let onStep = out.contains { if case .stairs(_, _, let until) = $0.kind { top.s > $0.s + 0.3 && top.s < until - 0.3 } else { false } }
            if !onStep { out.append(Event(kind: .turn(top.by), s: top.s)) }
            bends.removeAll { abs($0.s - top.s) < 0.75 }
        }
        out.append(Event(kind: .end, s: s.last!))
        return out.sorted { $0.s < $1.s }
    }

    /// Metres of floor on the way, leaving out the stairs, which are counted on their own.
    private var flat: Float { events.reduce(along.last!) { if case .stairs(_, _, let until) = $1.kind { $0 - (until - $1.s) } else { $0 } } }
    private func onStairs(_ s: Float) -> String? {
        for e in events { if case .stairs(let up, let n, let until) = e.kind, s > e.s, s < until { return "\(n) stairs \(up ? "up" : "down")" } }
        return nil
    }
    private func steps(_ m: Float) -> String { Say.steps(m, stride: stride) }
    private func stairs(_ up: Bool, _ n: Int) -> String { "\(n) \(n == 1 ? "stair" : "stairs") \(up ? "up" : "down")" }

    /// "Straight on for 12 steps, then turn left."
    private func ahead(_ s: Float, saying: Bool = true) -> String {
        guard let k = events.indices.first(where: { k in
            // A corner someone is standing on still counts until they have been told to turn.
            if case .turn = events[k].kind, events[k].s > s - 0.5, !said.contains(k * 4 + 1) { return true }
            return events[k].s > s + 0.4
        }) else { return "\(place.name) is right here." }
        let e = events[k]
        if saying, e.s - s < 3.2 { said.insert(k * 4) }
        // At the top of the stairs the corner is often right there.
        if e.s - s < 0.7, case .turn(let by) = e.kind {
            guard saying else { return "\(Say.turn(by))." }
            said.insert(k * 4 + 1)
            return "\(Say.turn(by)), then \(ahead(e.s + 0.01).lowercasedFirst)"
        }
        let far = "Straight on for \(steps(e.s - s))"
        switch e.kind {
        case .turn(let by): return "\(far), then \(Say.turn(by).lowercased())."
        case .stairs(let up, let n, _): return "\(far), then \(stairs(up, n))."
        case .end: return "\(far) to \(place.name)."
        }
    }

    /// Called several times a second with where the phone is in the home and which way it faces.
    public func tick(_ p: SIMD3<Float>, facing: Float, at t: Double) -> [Cue] {
        guard !arrived, way.count > 1 else {
            if !arrived { arrived = true; return [Cue("You are at \(place.name).", .stop)] }
            return []
        }
        follow(p)
        let s = along[i]
        left = along.last! - s
        if off(p, i) > 1.1 {
            astraySince = astraySince ?? t
            if t - astraySince! > 1.5 {
                astraySince = nil
                if plan(from: p) { begun = true; corrected = t; return [Cue("New way. \(turnFirst(p, facing))\(ahead(0))", .turn)] }
            }
        } else { astraySince = nil }

        let height = p.y - way.last!.y
        if left < 0.55 || (left < 1.2 && simd_distance(SIMD2(p.x, p.z), SIMD2(way.last!.x, way.last!.z)) < 0.6), height > 0.3, height < 2.3 {
            arrived = true
            next = "You are here"
            return [Cue("You are at \(place.name).", .stop)]
        }
        next = onStairs(s) ?? ahead(s, saying: false)
        if !begun {
            begun = true
            corrected = t
            return [Cue("To \(place.name), about \(steps(flat)). \(turnFirst(p, facing))\(ahead(s))", .turn)]
        }

        var out: [Cue] = []
        let climbing = onStairs(s) != nil
        for (k, e) in events.enumerated() {
            let d = e.s - s
            if climbing, case .turn = e.kind { continue }
            switch e.kind {
            case .turn(let by):
                if d < 0.55, d > -0.5, said.insert(k * 4 + 1).inserted { out.append(Cue("\(Say.turn(by)) now.", .turn)); corrected = t }
                else if d < 2.3, d > 1.1, !said.contains(k * 4 + 1), !crowded(k, s), said.insert(k * 4).inserted { out.append(Cue("In \(steps(d)), \(Say.turn(by).lowercased()).", .turn)) }
                else if d < -0.8, d > -2, said.contains(k * 4 + 1), said.insert(k * 4 + 2).inserted, !events.contains(where: { $0.s > s && $0.s < s + 1.4 }), !coming(s) { out.append(Cue(ahead(s), .info)) }
            case .stairs(let up, let n, let until):
                if d < 0.5, s < until - 0.3, said.insert(k * 4 + 1).inserted { out.append(Cue("Stairs. \(stairs(up, n)).", .stop)) }
                else if d < 2.6, d > 1, said.insert(k * 4).inserted { out.append(Cue("Stairs going \(up ? "up" : "down") in \(steps(d)). \(n) \(n == 1 ? "stair" : "stairs").", .hazard)) }
                else if s > until - 0.05, s < until + 1.5, said.contains(k * 4 + 1), said.insert(k * 4 + 2).inserted { out.append(Cue("That was the last stair. \(ahead(s))", .stop)) }
            case .end: break
            }
        }
        // Facing the wrong way for a moment is only looking around; for longer it needs a word.
        let off = turnBetween(facing, bearing(p))
        if abs(off) > (climbing ? 0.9 : 0.55) {
            offSince = offSince ?? t
            if t - offSince! > 0.7, t - corrected > 3, out.isEmpty {
                corrected = t
                out.append(Cue("\(Say.turn(off)).", .turn))
            }
        } else { offSince = nil }
        if !out.isEmpty { spoke = t }
        return out
    }

    /// Something else comes first, and one thing at a time is enough.
    private func crowded(_ k: Int, _ s: Float) -> Bool { events[..<k].contains { $0.s > s - 0.3 } }
    /// The next event has been announced already.
    private func coming(_ s: Float) -> Bool { events.firstIndex { $0.s > s + 0.2 }.map { said.contains($0 * 4) } ?? false }

    /// Which way to face to stay on the way, clockwise from -z.
    public func bearing(_ p: SIMD3<Float>) -> Float {
        let corner = events.first { if case .turn = $0.kind { $0.s > along[i] - 0.1 } else { false } }?.s ?? .infinity
        let aim = min(along[i] + 1.1, max(corner + 0.3, along[i] + 0.5))
        let q = way[along.firstIndex { $0 >= aim } ?? way.count - 1]
        return atan2(q.x - p.x, -(q.z - p.z))
    }
    private func turnFirst(_ p: SIMD3<Float>, _ facing: Float) -> String {
        let off = turnBetween(facing, bearing(p))
        return abs(off) > 0.55 ? "\(Say.turn(off)) first. " : ""
    }
    /// How far someone is from a point of the way. One floor below it is not on it.
    private func off(_ p: SIMD3<Float>, _ k: Int) -> Float {
        let drop = p.y - way[k].y
        return hypot(way[k].x - p.x, way[k].z - p.z) + (drop < 0.35 || drop > 2.2 ? 3 : 0)
    }
    private func follow(_ p: SIMD3<Float>) {
        func far(_ k: Int) -> Float { off(p, k) }
        let near = way.indices.filter { along[$0] > along[i] - 0.8 && along[$0] < along[i] + 2.2 }
        let best = near.min { far($0) < far($1) }!
        i = far(best) < 1.1 ? best : way.indices.min { far($0) < far($1) }!
    }
}

/// Watches the space someone is about to walk into.
public enum Path {
    public struct Block: Sendable, Equatable {
        public var distance: Float
        /// Left of the middle is negative. Metres.
        public var side: Float
        /// Nothing below the waist: a shelf, a branch, an open cupboard door.
        public var high: Bool
        public var wall: Bool
    }
    public static func block(_ look: Look, floor: Float, far: Float = 2.2) -> Block? {
        let eye = look.pose.spot, facing = look.pose.facing
        let f = SIMD2(sin(facing), -cos(facing)), side = SIMD2(-f.y, f.x)
        let d = look.depth
        var bins = [(n: Int, side: Float, low: Float, high: Float, left: Bool, right: Bool)](repeating: (0, 0, 9, 0, false, false), count: Int(far / 0.1) + 1)
        for j in stride(from: 0, to: d.h, by: 3) { for i in stride(from: 0, to: d.w, by: 3) {
            let mm = d.mm[j * d.w + i]
            guard mm > 0 else { continue }
            let p = look.pose.world(look.lens.point((Float(i) + 0.5) / Float(d.w), (Float(j) + 0.5) / Float(d.h), Float(mm) / 1000))
            let up = p.y - floor
            guard up > 0.14, up < 1.9 else { continue }
            let v = SIMD2(p.x - eye.x, p.z - eye.z)
            let a = simd_dot(v, f), s = simd_dot(v, side)
            guard a > 0.15, a < far, abs(s) < 0.75 else { continue }
            let k = Int(a / 0.1)
            if s < -0.5 { bins[k].left = true }
            if s > 0.5 { bins[k].right = true }
            guard abs(s) < 0.3 else { continue }
            bins[k].n += 1
            bins[k].side += s
            bins[k].low = min(bins[k].low, up)
            bins[k].high = max(bins[k].high, up)
        } }
        for k in bins.indices.dropLast() {
            let (a, b) = (bins[k], bins[k + 1])
            let n = a.n + b.n
            guard n >= 14 else { continue }
            let low = min(a.low, b.low), high = max(a.high, b.high)
            // A wall is tall and goes on to at least one side, though not at the same distance when someone comes at it from an angle.
            let around = bins[max(0, k - 4)...min(bins.count - 1, k + 5)]
            let wall = high - low > 0.9 && high > 1.2 && around.contains { $0.left || $0.right }
            return Block(distance: (Float(k) + 0.5 + Float(b.n) / Float(n)) * 0.1, side: (a.side + b.side) / Float(n), high: low > 1, wall: wall)
        }
        return nil
    }
}

/// Remembers what has been seen where, so each thing is said once and only when it is really there.
public struct Notices: Sendable {
    public struct Known: Sendable {
        public var word: Word
        public var at: SIMD3<Float>
        public var hits: Int
        public var first, seen: Double
        var said: Double?
    }
    public private(set) var known: [Known] = []
    private var spoke = -Double.infinity
    public init() {}

    public mutating func saw(_ sights: [ThingEye.Sight], at t: Double) {
        for s in sights {
            let reach: Float = max(0.6, s.distance * 0.25)
            if let i = known.indices.filter({ known[$0].word.group == s.word.group && simd_distance(known[$0].at, s.at) < reach }).min(by: { simd_distance(known[$0].at, s.at) < simd_distance(known[$1].at, s.at) }) {
                known[i].at = simd_mix(known[i].at, s.at, SIMD3(repeating: 0.35))
                known[i].hits += 1
                known[i].seen = t
                if s.score > 0.6 { known[i].word = s.word }
            } else {
                known.append(Known(word: s.word, at: s.at, hits: 1, first: t, seen: t, said: nil))
            }
        }
        // One glimpse that never came back was a mistake.
        known.removeAll { ($0.hits < 3 && t - $0.seen > 4) || t - $0.seen > 600 }
    }
    /// Doors and windows come from the phone's own sense of walls and are already certain.
    public mutating func found(_ name: String, at p: SIMD3<Float>, _ t: Double) {
        if let i = known.firstIndex(where: { $0.word.name == name && simd_distance($0.at, p) < 0.8 }) { (known[i].at, known[i].seen) = (p, t) }
        else { known.append(Known(word: Word(name: name, group: name, matters: .some), at: p, hits: 5, first: t, seen: t, said: nil)) }
    }

    /// The most useful new thing nearby, if there is one and it has been quiet for a moment.
    public mutating func news(eye: SIMD3<Float>, facing: Float, at t: Double, least: Word.Matters = .some) -> Cue? {
        guard t - spoke > 2.6 else { return nil }
        var near = known.indices.filter { i in
            let k = known[i]
            guard k.hits >= 3, k.word.matters >= least, t - k.seen < 1.6, k.said.map({ t - $0 > 60 }) ?? true else { return false }
            return flat(k.at, eye) < (k.word.matters == .much ? 4 : 3.2) && abs(k.at.y - eye.y) < 2 && abs(off(k.at, eye, facing)) < 1.2
        }
        near.sort { (known[$0].word.matters.rawValue, -flat(known[$0].at, eye)) > (known[$1].word.matters.rawValue, -flat(known[$1].at, eye)) }
        guard let first = near.first else { return nil }
        spoke = t
        // Four chairs around a table are one piece of news.
        let same = near.filter { known[$0].word.name == known[first].word.name && simd_distance(known[$0].at, known[first].at) < 2.2 }
        for i in same { known[i].said = t }
        let k = known[first]
        let name = same.count > 1 ? "\(same.count) \(Self.many(k.word.name))" : k.word.name
        return Cue("\(name.prefix(1).uppercased() + name.dropFirst()) \(Say.side(off(k.at, eye, facing))), \(Say.feet(flat(k.at, eye))).", .info)
    }

    /// Everything around, nearest first, for when someone asks.
    public func around(eye: SIMD3<Float>, facing: Float, at t: Double) -> String {
        let near = known.filter { $0.hits >= 2 && t - $0.seen < 12 && flat($0.at, eye) < 5 && abs($0.at.y - eye.y) < 2.2 }.sorted { flat($0.at, eye) < flat($1.at, eye) }
        guard !near.isEmpty else { return "I don’t recognize anything nearby. Move the phone slowly from side to side." }
        return near.prefix(6).map { "\($0.word.name.prefix(1).uppercased() + $0.word.name.dropFirst()) \(Say.side(off($0.at, eye, facing))), \(Say.feet(flat($0.at, eye)))." }.joined(separator: " ")
    }
    private func flat(_ p: SIMD3<Float>, _ eye: SIMD3<Float>) -> Float { hypot(p.x - eye.x, p.z - eye.z) }
    private func off(_ p: SIMD3<Float>, _ eye: SIMD3<Float>, _ facing: Float) -> Float { turnBetween(facing, atan2(p.x - eye.x, -(p.z - eye.z))) }
    static func many(_ n: String) -> String { n == "person" ? "people" : n.hasSuffix("s") ? n : n.hasSuffix("ch") || n.hasSuffix("sh") || n.hasSuffix("x") ? n + "es" : n + "s" }
}

extension String {
    var lowercasedFirst: String { prefix(1).lowercased() + dropFirst() }
}
