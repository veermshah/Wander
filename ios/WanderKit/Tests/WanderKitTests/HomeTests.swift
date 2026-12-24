import Foundation
import Testing
import simd
@testable import WanderKit

func file(_ name: String) throws -> Data { try Data(contentsOf: Bundle.module.resourceURL!.appending(path: "Fixtures/\(name)")) }
struct Answers: Decodable {
    struct One: Decodable { var count: Int; var pose: [Float]; var agree: Int }
    struct D: Decodable { var sum: Int; var at: [[Int]] }
    var seen: [One], depth: D
}
func answers() throws -> Answers { try JSONDecoder().decode(Answers.self, from: file("answers.json")) }

@Suite struct Scans {
    @Test func depthIsReadAsTheBuilderReadsIt() throws {
        let raw = try file("depth.bin"), want = try answers().depth
        let d = try #require(Packed.depth(raw, w: 256, h: 192))
        #expect(d.mm.reduce(0) { $0 + Int($1) } == want.sum)
        for a in want.at { #expect(Int(d.mm[a[0] * 256 + a[1]]) == a[2]) }
        let again = Packed.depth(d)
        #expect(Packed.depth(again, w: 256, h: 192)?.mm == d.mm)
        #expect(again.count < 256 * 192)
        #expect(Packed.depth(Data(raw.dropLast(400)), w: 256, h: 192) == nil)
    }
    @Test func archivesOpenAnywhere() throws {
        let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let tar = TarParts(folder: dir, most: 60_000)
        var made: [String: Data] = [:]
        for i in 0..<9 {
            let a = Data((0..<(9000 + i * 511)).map { UInt8(truncatingIfNeeded: $0 &* 31 &+ i) }), b = Data(count: 512 * i)
            let names = (String(format: "frames/%05d.jpg", i), String(format: "depth/%05d.bin", i))
            try tar.add([(names.0, a), (names.1, b)])
            (made[names.0], made[names.1]) = (a, b)
        }
        try tar.close()
        #expect(tar.files.count > 1)
        for f in tar.files {
            #expect(f.bytes <= 60_000)
            #expect(try Data(contentsOf: dir.appending(path: f.name)).count == f.bytes)
            let p = Process()
            p.executableURL = URL(filePath: "/usr/bin/tar")
            p.arguments = ["-xf", dir.appending(path: f.name).path, "-C", dir.path]
            try p.run()
            p.waitUntilExit()
            #expect(p.terminationStatus == 0)
        }
        for (name, data) in made { #expect(try Data(contentsOf: dir.appending(path: name)) == data) }
    }
    @Test func keepsOnlyMomentsThatShowSomethingNew() {
        var p = Picker(), kept = 0
        func pose(_ x: Float, _ yaw: Float) -> simd_float4x4 { Shift(yaw: yaw, by: SIMD3(x, 1.4, 0))(matrix_identity_float4x4) }
        let first = p.wants(pose(0, 0), at: 0)
        #expect(first)
        for i in 1...120 { if p.wants(pose(0, 0), at: Double(i) / 30) { kept += 1 } }
        #expect(kept == 0, "standing still")
        for i in 1...300 { if p.wants(pose(Float(i) / 30 * 0.7, 0), at: 4 + Double(i) / 30) { kept += 1 } }
        #expect((24...33).contains(kept), "7 metres of walking gave \(kept)")
        kept = 0
        for i in 1...90 { if p.wants(pose(7, Float(i) / 30 * 0.5), at: 14 + Double(i) / 30) { kept += 1 } }
        #expect((4...7).contains(kept), "turning a quarter gave \(kept)")
        kept = 0
        for i in 1...6 { if p.wants(pose(7, 1.5 + Float(i) / 30 * 3), at: 17 + Double(i) / 30) { kept += 1 } }
        #expect(kept == 0, "a flick of the wrist")
    }
}

@Suite struct Positions {
    @Test func turnsAndShiftsUndoEachOther() {
        let s = Shift(yaw: 0.7, by: SIMD3(1, 2, 3)), m = Shift(yaw: -1.1, by: SIMD3(4, 1, -2))(matrix_identity_float4x4)
        #expect(simd_distance(s(m).spot, s(m.spot)) < 1e-5)
        #expect(abs(turnBetween(s(m).facing, m.facing) - 0.7) < 1e-4 || abs(turnBetween(s(m).facing, m.facing) + 0.7) < 1e-4)
        #expect(simd_float4x4(list: m.list) == m)
        // Facing -z is 0, facing +x is a quarter turn right.
        #expect(abs(Scene.hall().look(yaw: 0.6, tilt: 0.3).pose.facing - 0.6) < 0.01)
        #expect(abs(Scene.hall().look(yaw: -2, tilt: 1.35).pose.facing + 2) < 0.01)
        #expect(Scene.hall().look(tilt: 0.3).pose.quarterTurns == 1)
    }
    @Test func findsThePhoneLikeTheBuilderDoes() throws {
        let map = try PlaceMap(file("place.wmap"))
        for (i, a) in try answers().seen.enumerated() {
            let raw = try file("seen\(i).bin"), b = [UInt8](raw)
            let at = (0..<a.count).map { SIMD3(b.f32($0 * 12), b.f32($0 * 12 + 4), b.f32($0 * 12 + 8)) }
            let seen = Seen(at: at, prints: b[(a.count * 12)...].map { Float(Int8(bitPattern: $0)) / 127 })
            let truth = simd_float4x4(list: a.pose)!
            // The phone's own idea of where it is: right about down, wrong about everything else.
            let own = Shift(yaw: 1.9, by: SIMD3(-5, 1, 9))(truth)
            let got = try #require(map.locate(seen, pose: own))
            #expect(simd_distance(got.shift(own.spot), truth.spot) < 0.08, "\(i): \(got.shift(own.spot)) instead of \(truth.spot)")
            #expect(abs(turnBetween(got.shift(own).facing, truth.facing)) < 0.02)
            #expect(abs(got.count - a.agree) <= max(6, a.agree / 5), "\(got.count) agree here, \(a.agree) in the builder")
        }
        #expect(throws: (any Error).self) { try PlaceMap(Data("nonsense".utf8)) }
        #expect(throws: (any Error).self) { try PlaceMap(file("place.wmap").dropLast(5)) }
    }
    static func at(_ x: Float, _ yaw: Float = 0) -> simd_float4x4 { Shift(yaw: yaw, by: SIMD3(x, 1.3, 0))(matrix_identity_float4x4) }
    @Test func onePictureIsNeverBelieved() {
        var t = Tether()
        let right = Shift(yaw: 0.5, by: SIMD3(2, 0, 1)), wrong = Shift(yaw: 2.5, by: SIMD3(-4, 0, 1))
        func say(_ s: Shift, _ x: Float, _ time: Double, _ n: Int = 60) { t.walked(Self.at(x)); t.heard(.init(shift: s, count: n, clear: 3), pose: Self.at(x), at: time) { _ in true } }
        say(wrong, 0, 0)
        #expect(t.shift == nil)
        say(wrong, 0.02, 0.5)
        #expect(t.shift == nil, "the same picture twice proves nothing")
        say(right, 0.4, 1)
        say(right, 0.8, 1.5)
        say(right, 1.2, 2)
        #expect(t.shift.map { simd_distance($0(Self.at(1.2).spot), right(Self.at(1.2).spot)) < 0.05 } == true)
        // One convincing mistake later on changes nothing.
        say(wrong, 1.6, 2.5, 200)
        #expect(simd_distance(t.shift!(Self.at(1.6).spot), right(Self.at(1.6).spot)) < 0.05)
        // But being consistently elsewhere does: the phone lost track of itself.
        for i in 0..<6 { say(wrong, 2 + Float(i) * 0.4, 3 + Double(i) / 2) }
        #expect(simd_distance(t.shift!(Self.at(4).spot), wrong(Self.at(4).spot)) < 0.1)
        // Places nobody could stand in are not places.
        var u = Tether()
        for i in 0..<5 { u.heard(.init(shift: right, count: 80, clear: 5), pose: Self.at(Float(i)), at: Double(i)) { _ in false } }
        #expect(u.shift == nil)
    }
}

@Suite struct Ways {
    let ground: Ground, home: Home
    init() throws { (ground, home) = (try Ground(file("walk.bin")), try JSONDecoder().decode(Home.self, from: file("home.json"))) }
    func place(_ name: String) throws -> Home.Place { try #require(home.places.first { $0.name == name }) }

    @Test func everyRoomCanBeReachedFromEveryOther() throws {
        let rooms = home.places.filter { $0.kind == .room }
        #expect(rooms.count == 6)
        for a in rooms { for b in rooms where a != b {
            let way = ground.path(from: ground.nearest(a.at), to: ground.nearest(b.at))
            #expect(way.count > 5, "\(a.name) to \(b.name)")
            for (p, q) in zip(way, way.dropFirst()) { #expect(simd_distance(ground.at(p), ground.at(q)) < 0.35) }
        } }
        #expect(try place("Office").about == "upstairs")
        #expect(throws: (any Error).self) { try Ground(Data([1, 2, 3])) }
    }
    /// Someone who does as they are told, drifting a little from the middle of the way.
    func walk(_ a: String, _ b: String, stride: Float = 0.65) throws -> [String] {
        let from = try place(a).at + SIMD3(0, 1.3, 0)
        let g = try #require(Guide(ground: ground, home: home, to: place(b), from: from, stride: stride))
        var said: [String] = [], p = from, k = 0, t = 0.0
        while !g.arrived, t < 200 {
            let q = g.way[min(k + 4, g.way.count - 1)]
            said += g.tick(p, facing: atan2(q.x - p.x, -(q.z - p.z)), at: t).map(\.text)
            if t > 3 { k = min(k + 1, g.way.count - 1); p = g.way[k] + SIMD3(0.08 * Float(sin(t)), 1.3, 0.05) }
            t += 0.15
        }
        #expect(g.arrived)
        return said
    }
    @Test func tellsTheWayUpstairs() throws {
        let said = try walk("Living room", "Office")
        #expect(said.first?.hasPrefix("To Office, about ") == true)
        #expect(said.last == "You are at Office.")
        let stairs = said.filter { $0.contains("tair") }
        #expect(stairs.count == 3, "ahead, now and done: \(said)")
        #expect(stairs.first?.hasPrefix("Stairs going up in ") == true && stairs.first?.contains("15 stairs") == true)
        #expect(stairs.last?.hasPrefix("That was the last stair.") == true)
        #expect(said.count <= 14, "\(said)")
        #expect(Set(said).count >= said.count - 1, "nothing is said over and over: \(said)")
    }
    @Test func tellsTheWayDown() throws {
        let said = try walk("Bedroom", "Kitchen")
        #expect(said.contains { $0.hasPrefix("Stairs going down in ") } && said.contains("Stairs. 15 stairs down."), "\(said)")
        #expect(said.last == "You are at Kitchen.")
    }
    @Test func findsAnotherWayAfterAWrongTurn() throws {
        let start = try place("Kitchen").at + SIMD3(0, 1.3, 0)
        let g = try #require(Guide(ground: ground, home: home, to: place("Living room"), from: start))
        _ = g.tick(start, facing: 0, at: 0)
        let elsewhere = try place("Hallway").at + SIMD3(0, 1.3, 0)
        var said: [String] = []
        for i in 0..<40 { said += g.tick(elsewhere, facing: 0, at: 1 + Double(i) * 0.1).map(\.text) }
        #expect(simd_distance(SIMD2(g.way[0].x, g.way[0].z), SIMD2(elsewhere.x, elsewhere.z)) < 1.2 || said.isEmpty == false)
    }
    /// The way passes right overhead, so only the height gives it away.
    @Test func noticesTheWrongFloor() throws {
        let start = try place("Bedroom").at + SIMD3(0, 1.3, 0)
        let g = try #require(Guide(ground: ground, home: home, to: place("Office"), from: start))
        _ = g.tick(start, facing: 0, at: 0)
        #expect(!g.way.contains { ground.stairs[ground.nearest($0)] })
        let under = try #require(g.way.compactMap { w in ground.under(SIMD3(w.x, home.floors[0].y, w.z)) }.first)
        var said: [String] = []
        for k in 0..<30 { said += g.tick(ground.at(under) + SIMD3(0, 1.3, 0), facing: 0, at: 1 + Double(k) * 0.1).map(\.text) }
        #expect(said.first?.hasPrefix("New way.") == true, "\(said)")
        #expect(g.way.contains { ground.stairs[ground.nearest($0)] })
    }
}

@Suite struct Seeing {
    func sight(_ name: String, _ p: SIMD3<Float>, _ matters: Word.Matters = .much) -> ThingEye.Sight {
        ThingEye.Sight(word: Word(name: name, group: name, matters: matters), score: 0.8, box: (0, 0, 1, 1), distance: simd_length(p), at: p)
    }
    @Test func saysEachThingOnce() {
        var n = Notices(), said: [String] = []
        for i in 0..<60 {
            let t = Double(i) * 0.3
            n.saw([sight("chair", SIMD3(0.1, 0, -2)), sight("chair", SIMD3(0.9, 0, -2.2))] + (i == 5 ? [sight("bed", SIMD3(0, 0, -1))] : []), at: t)
            if let c = n.news(eye: .zero, facing: 0, at: t) { said.append(c.text) }
        }
        #expect(said == ["2 chairs ahead, 7 feet."], "\(said)")
        #expect(n.around(eye: .zero, facing: .pi, at: 18).hasPrefix("Chair behind you"))
    }
    @Test func hazardsComeFirst() {
        var n = Notices()
        for i in 0..<4 { n.saw([sight("picture", SIMD3(0, 0, -1), .some), sight("dog", SIMD3(-1, 0, -2.5)), sight("cup", SIMD3(0, 0, -0.5), .little)], at: Double(i) * 0.3) }
        let first = n.news(eye: .zero, facing: 0, at: 1), second = n.news(eye: .zero, facing: 0, at: 1.2)
        #expect(first?.text == "Dog ahead, slightly left, 9 feet.")
        #expect(second == nil, "one thing at a time")
    }
    @Test func seesWhatIsInTheWay() {
        #expect(Path.block(Scene.hall().look(tilt: 0.3), floor: 0) == nil)
        for d in [0.6, 1, 1.6] as [Float] {
            var s = Scene.hall()
            s.box(-0.2...0.3, 0...0.8, (-d - 0.4)...(-d))
            let b = Path.block(s.look(tilt: 0.35), floor: 0)
            #expect(b.map { abs($0.distance - d) < 0.15 && !$0.high && !$0.wall } == true, "\(d): \(String(describing: b))")
        }
        var shelf = Scene.hall()
        shelf.box(-0.5...0.5, 1.3...1.6, -1.4...(-1))
        #expect(Path.block(shelf.look(tilt: 0.1), floor: 0)?.high == true, "something at head height that a cane would miss")
        #expect(Path.block(Scene.hall(back: 1.2).look(tilt: 0.2), floor: 0)?.wall == true)
        for turn in [0.25, 0.5, -0.4] as [Float] { #expect(Path.block(Scene.hall(back: 1.2).look(yaw: turn, tilt: 0.2), floor: 0)?.wall == true, "turned \(turn)") }
        #expect(Path.block(Scene.hall().look(tilt: 0.6), floor: 0.02) == nil, "the floor itself")
    }
    @Test func namesAreSpokenProperly() {
        #expect(Word.all.count > 120)
        #expect(Word.all[173]?.name == "ladder" && Word.all[134]?.name == "refrigerator" && Word.all[1]?.name == "person")
        #expect(Say.a("oven") == "an oven" && Say.a("stairs") == "stairs" && Say.a("bed") == "a bed")
        #expect(Say.feet(0.3) == "1 foot" && Say.feet(2) == "7 feet")
        #expect(Say.turn(1.5) == "Turn right" && Say.turn(-3) == "Turn around")
    }
}
