import Foundation
import simd

/// What the builder worked out about a home (home.json).
public struct Home: Codable, Sendable {
    public struct Floor: Codable, Sendable { public var level: Int; public var y: Float }
    public struct Stairs: Codable, Sendable { public var bottom, top: [Float]; public var steps: Int; public var width: Float? }
    public struct Room: Codable, Sendable { public var name: String; public var at: [Float]; public var level: Int; public var area: Float }
    public struct Thing: Codable, Sendable { public var name: String; public var at, size, stand: [Float]; public var level, room: Int }
    public struct Spot: Codable, Sendable { public var name: String; public var at: [Float]; public var level, room: Int }
    public var version: Int
    public var name: String
    public var floors: [Floor]
    public var stairs: [Stairs]
    public var rooms: [Room]
    public var things: [Thing]
    public var spots: [Spot]

    public struct Place: Identifiable, Hashable, Sendable {
        public enum Kind: Sendable { case room, spot, thing }
        public var id: String
        public var name: String
        /// "upstairs", or "in the Kitchen".
        public var about: String
        public var at: SIMD3<Float>
        public var kind: Kind
    }
    /// Everywhere someone can ask to be taken. Things that a room has several of are left out of the list: "a chair" is not a destination.
    public var places: [Place] {
        func at(_ v: [Float]) -> SIMD3<Float> { SIMD3(v[0], v[1], v[2]) }
        var out = rooms.enumerated().map { Place(id: "r\($0)", name: $1.name, about: floorName($1.level), at: at($1.at), kind: .room) }
        out += spots.enumerated().filter { s in !rooms.contains { $0.name.caseInsensitiveCompare(s.element.name) == .orderedSame } }
            .map { Place(id: "s\($0)", name: $1.name, about: room($1.room), at: at($1.at), kind: .spot) }
        let count = Dictionary(grouping: things, by: { "\($0.name) \($0.room)" }).mapValues(\.count)
        out += things.enumerated().filter { count["\($0.element.name) \($0.element.room)"] == 1 }
            .map { Place(id: "t\($0)", name: $1.name.prefix(1).uppercased() + $1.name.dropFirst(), about: room($1.room), at: at($1.stand), kind: .thing) }
        return out
    }
    func room(_ i: Int) -> String { rooms.indices.contains(i) ? "in the \(rooms[i].name)" : "" }
    public func floorName(_ level: Int) -> String {
        switch floors.count {
        case ..<2: ""
        case 2: level == 0 ? "downstairs" : "upstairs"
        default: level == 0 ? "lowest floor" : level == floors.count - 1 ? "top floor" : "floor \(level + 1)"
        }
    }
}

/// Where someone can stand, and the way between two places (walk.bin).
public struct Ground: Sendable {
    public struct Broken: Error {}
    public let cell: Float
    let x, z: [Int32]
    public let y: [Float]
    /// Metres to the nearest thing that is not floor.
    public let gap: [Float]
    public let level, room: [UInt8]
    public let stairs: [Bool]
    let links: [UInt8]
    private let columns: [Int64: [Int32]]
    static let around: [(Int32, Int32)] = [(1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)]
    public var count: Int { x.count }

    public init(_ data: Data) throws {
        let b = [UInt8](data)
        guard b.count >= 16, b[0..<4].elementsEqual("WALK".utf8), b.u32(4) == 1 else { throw Broken() }
        let n = Int(b.u32(8))
        guard b.count == 16 + n * 10, n > 0 else { throw Broken() }
        cell = Float(bitPattern: b.u32(12))
        var x = [Int32](), z = [Int32](), y = [Float](), gap = [Float](), level = [UInt8](), stairs = [Bool](), room = [UInt8](), links = [UInt8]()
        var columns: [Int64: [Int32]] = [:]
        for i in 0..<n {
            let at = 16 + i * 10
            x.append(Int32(b.i16(at)))
            z.append(Int32(b.i16(at + 2)))
            y.append(Float(b.i16(at + 4)) / 250)
            gap.append(Float(b[at + 6]) / 50)
            level.append(b[at + 7] & 127)
            stairs.append(b[at + 7] > 127)
            room.append(b[at + 8])
            links.append(b[at + 9])
            columns[Self.key(x[i], z[i]), default: []].append(Int32(i))
        }
        (self.x, self.z, self.y, self.gap, self.level, self.stairs, self.room, self.links, self.columns) = (x, z, y, gap, level, stairs, room, links, columns)
    }
    private static func key(_ x: Int32, _ z: Int32) -> Int64 { Int64(x) << 32 | Int64(UInt32(bitPattern: z)) }
    private func find(_ x: Int32, _ z: Int32, _ y: Float, _ reach: Float) -> Int? {
        columns[Self.key(x, z)]?.map(Int.init).filter { abs(self.y[$0] - y) < reach }.min { abs(self.y[$0] - y) < abs(self.y[$1] - y) }
    }
    public func at(_ i: Int) -> SIMD3<Float> { SIMD3((Float(x[i]) + 0.5) * cell, y[i], (Float(z[i]) + 0.5) * cell) }
    /// The floor under a point that is itself at floor height.
    public func under(_ p: SIMD3<Float>, reach: Float = 0.35) -> Int? { find(Int32((p.x / cell).rounded(.down)), Int32((p.z / cell).rounded(.down)), p.y, reach) }
    /// The closest floor below someone's hand, within `wide` metres to the side.
    public func below(_ p: SIMD3<Float>, wide: Float = 0.6) -> (node: Int, side: Float, drop: Float)? {
        let r = Int32((wide / cell).rounded(.up))
        let (cx, cz) = (Int32((p.x / cell).rounded(.down)), Int32((p.z / cell).rounded(.down)))
        var best: (node: Int, side: Float, drop: Float)?
        for dx in -r...r { for dz in -r...r {
            for i in columns[Self.key(cx + dx, cz + dz)] ?? [] {
                let q = at(Int(i))
                let side = hypot(q.x - p.x, q.z - p.z), drop = p.y - q.y
                guard side <= wide, drop > 0.4, drop < 2.3 else { continue }
                if best == nil || side + abs(drop - 1.25) * 0.3 < best!.side + abs(best!.drop - 1.25) * 0.3 { best = (Int(i), side, drop) }
            }
        } }
        return best
    }
    public func nearest(_ p: SIMD3<Float>, room: Float = 0.25) -> Int {
        (0..<count).min { score($0, p, room) < score($1, p, room) }!
    }
    private func score(_ i: Int, _ p: SIMD3<Float>, _ room: Float) -> Float {
        let q = at(i)
        return (q.x - p.x) * (q.x - p.x) + (q.z - p.z) * (q.z - p.z) + 9 * (q.y - p.y) * (q.y - p.y) + (gap[i] < room ? 1 : 0)
    }
    func next(_ i: Int, _ way: Int) -> Int? {
        links[i] & (1 << way) == 0 ? nil : find(x[i] + Self.around[way].0, z[i] + Self.around[way].1, y[i], 0.3)
    }

    /// The way to walk, down the middle of hallways. Empty when there is none.
    public func path(from: Int, to: Int) -> [Int] {
        var cost = [Float](repeating: .infinity, count: count), back = [Int32](repeating: -1, count: count), done = [Bool](repeating: false, count: count)
        let goal = at(to)
        func ahead(_ i: Int) -> Float { let p = at(i); return hypot(p.x - goal.x, p.z - goal.z) }
        var heap = Heap()
        cost[from] = 0
        heap.push(ahead(from), Int32(from))
        while let i = heap.pop().map(Int.init) {
            if done[i] { continue }
            done[i] = true
            if i == to { break }
            for w in 0..<8 {
                guard let j = next(i, w), !done[j] else { continue }
                let c = cost[i] + cell * (w < 4 ? 1 : 1.414) * (1 + 3 * max(0, 0.45 - gap[j]))
                if c < cost[j] {
                    (cost[j], back[j]) = (c, Int32(i))
                    heap.push(c + ahead(j), Int32(j))
                }
            }
        }
        if from != to, back[to] < 0 { return [] }
        var out = [to]
        while out.last! != from { out.append(Int(back[out.last!])) }
        return out.reversed()
    }
}

struct Heap {
    private var v: [(Float, Int32)] = []
    mutating func push(_ f: Float, _ i: Int32) {
        v.append((f, i))
        var k = v.count - 1
        while k > 0, v[(k - 1) / 2].0 > v[k].0 { v.swapAt(k, (k - 1) / 2); k = (k - 1) / 2 }
    }
    mutating func pop() -> Int32? {
        guard let top = v.first else { return nil }
        let last = v.removeLast()
        if !v.isEmpty {
            v[0] = last
            var k = 0
            while true {
                var c = 2 * k + 1
                if c >= v.count { break }
                if c + 1 < v.count, v[c + 1].0 < v[c].0 { c += 1 }
                if v[c].0 >= v[k].0 { break }
                v.swapAt(c, k)
                k = c
            }
        }
        return top.1
    }
}

extension [UInt8] {
    func u32(_ i: Int) -> UInt32 { UInt32(self[i]) | UInt32(self[i + 1]) << 8 | UInt32(self[i + 2]) << 16 | UInt32(self[i + 3]) << 24 }
    func i16(_ i: Int) -> Int16 { Int16(bitPattern: UInt16(self[i]) | UInt16(self[i + 1]) << 8) }
    func f32(_ i: Int) -> Float { Float(bitPattern: u32(i)) }
}
