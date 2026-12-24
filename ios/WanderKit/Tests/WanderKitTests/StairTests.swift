import Foundation
import Testing
import simd
@testable import WanderKit

@Suite struct Stairs {
    /// Someone walks up to it from 3 m away. Returns when it was first reported, and every report after that.
    func approach(_ scene: (Float) -> Scene, yaw: Float, tilt: Float) -> [(d: Float, f: StairFinder.Found)] {
        var f = StairFinder(), out: [(d: Float, f: StairFinder.Found)] = []
        _ = f.look(Scene.hall().look(yaw: yaw, tilt: 0.6))
        for (i, d) in stride(from: 3 as Float, to: 0.45, by: -0.2).enumerated() {
            let sway = 0.06 * sin(Float(i) * 1.9)
            if let x = f.look(scene(d).look(yaw: yaw + sway, tilt: tilt + sway / 2, seed: UInt64(i) + 7)) { out.append((d, x)) }
        }
        return out
    }
    static let shapes: [(rise: Float, run: Float)] = [(0.185, 0.27), (0.2, 0.24), (0.16, 0.3)]

    @Test(arguments: [0, 0.25, -0.4] as [Float], [0.2, 0.35, 0.5] as [Float]) func upIsSeen(_ yaw: Float, _ tilt: Float) {
        for (rise, run) in Self.shapes {
            let seen = approach({ .stairsUp($0, rise: rise, run: run) }, yaw: yaw, tilt: tilt)
            #expect((seen.first?.d ?? 0) >= 1.15, "rise \(rise): first told \(seen.first?.d ?? 0) m away")
            #expect(seen.allSatisfy { $0.f.kind == .up }, "rise \(rise): \(seen.map(\.f.kind))")
            #expect(seen.filter { abs($0.f.distance - $0.d) > 0.3 }.count <= seen.count / 5, "rise \(rise): \(seen.map { "\($0.d) read \($0.f.distance)" })")
        }
    }
    @Test(arguments: [0, 0.25, -0.4] as [Float], [0.35, 0.5, 0.65] as [Float]) func downIsSeen(_ yaw: Float, _ tilt: Float) {
        for (rise, run) in Self.shapes {
            let seen = approach({ .stairsDown($0, rise: rise, run: run) }, yaw: yaw, tilt: tilt)
            // The steeper the stairs, the longer the floor hides them.
            #expect((seen.first?.d ?? 0) >= (rise / run > 0.8 ? 0.95 : 1.15), "rise \(rise): first told \(seen.first?.d ?? 0) m away")
            #expect(seen.allSatisfy { $0.f.kind != .up }, "rise \(rise): \(seen.map(\.f.kind))")
            #expect(seen.contains { $0.f.kind == .down }, "rise \(rise): never sure they are stairs")
            #expect(seen.filter { abs($0.f.distance - $0.d) > 0.35 }.count <= seen.count / 5, "rise \(rise): \(seen.map { "\($0.d) read \($0.f.distance)" })")
        }
    }

    static func furniture(_ name: String, _ d: Float) -> Scene {
        var s = Scene.hall(back: d + 2.2)
        switch name {
        case "wall": s = Scene.hall(back: d)
        case "couch": s.box(-1...1, 0...0.42, (-d - 0.9)...(-d)); s.box(-1...1, 0...0.85, (-d - 0.95)...(-d - 0.65))
        case "chair": s.box(-0.22...0.22, 0.4...0.46, (-d - 0.45)...(-d)); s.box(-0.22...0.22, 0.46...0.95, (-d - 0.48)...(-d - 0.42))
        case "table": s.box(-0.7...0.7, 0.7...0.75, (-d - 0.9)...(-d)); s.box(-0.7...(-0.62), 0...0.7, (-d - 0.1)...(-d - 0.02)); s.box(0.62...0.7, 0...0.7, (-d - 0.1)...(-d - 0.02))
        case "counter": s.box(-1.5...1.5, 0...0.9, (-d - 0.6)...(-d)); s.box(-1.5...1.5, 1.4...2.1, (-d - 0.6)...(-d - 0.27))
        case "bed": s.box(-0.8...0.8, 0...0.55, (-d - 2)...(-d)); s.box(-0.8...0.8, 0.55...0.7, (-d - 2)...(-d - 1.5))
        case "shelf": s.box(-0.5...0.5, 0...1.9, (-d - 0.35)...(-d))
        case "ramp": for i in 0..<60 { s.box(-0.6...0.6, 0...(Float(i + 1) * 0.004), (-d - 2.2)...(-d - Float(i) * 0.036)) }
        case "one step": s.box(-2...2, 0...0.18, (-d - 2.2)...(-d))
        case "boxes": s.box(-0.3...0.3, 0...0.3, (-d - 0.4)...(-d)); s.box(-0.25...0.2, 0.3...0.55, (-d - 0.4)...(-d - 0.05))
        case "side table and couch": s.box(-0.3...0.3, 0...0.4, (-d - 0.4)...(-d)); s.box(-1...1, 0...0.45, (-d - 1.7)...(-d - 0.8)); s.box(-1...1, 0...0.85, (-d - 1.7)...(-d - 1.4))
        default: break
        }
        return s
    }
    @Test(arguments: ["empty", "wall", "couch", "chair", "table", "counter", "bed", "shelf", "ramp", "one step", "boxes", "side table and couch"])
    func furnitureIsNotStairs(_ name: String) {
        for d in [0.6, 1, 1.5, 2.2] as [Float] {
            for yaw in [0, 0.35, -0.6] as [Float] {
                for tilt in [0.25, 0.55] as [Float] {
                    var f = StairFinder()
                    let found = f.find(Self.furniture(name, d).look(yaw: yaw, tilt: tilt))
                    #expect(found == nil, "\(name) \(d) m away, turned \(yaw), tilted \(tilt), taken for \(String(describing: found))")
                }
            }
        }
    }
    @Test func aLedgeIsADrop() {
        var s = Scene.hall(back: 6, floorTo: 1.2)
        s.box(-3...3, -1.3...(-1.2), -6...0)
        var f = StairFinder()
        let found = f.find(s.look(tilt: 0.55))
        #expect(found?.kind == .drop, "\(String(describing: found))")
    }

    // Going up and down without being told.
    func walk(_ legs: [(Double, SIMD3<Float>)], bob: Float = 0.02) -> [Climber.News] {
        var c = Climber(), p = SIMD3<Float>(0, 1.3, 0), t = 0.0, out: [Climber.News] = []
        for (seconds, v) in legs {
            for _ in 0..<Int(seconds * 20) {
                t += 0.05
                p += v * 0.05
                if let n = c.moved(to: p + SIMD3(0, bob * Float(sin(t * 11)), 0), at: t) { out.append(n) }
            }
        }
        return out
    }
    @Test func knowsUpAndDown() {
        let flat = SIMD3<Float>(0, 0, -0.8), up = SIMD3<Float>(0, 0.34, -0.5), down = SIMD3<Float>(0, -0.34, -0.5)
        let a = walk([(4, flat), (8, up), (4, flat)])
        #expect(a.count == 2 && a[0] == .started(.up))
        if case .ended(let w, let m, let n)? = a.last { #expect(w == .up && abs(m - 2.72) < 0.15 && abs(n - 15) <= 1) } else { Issue.record("never ended: \(a)") }
        let b = walk([(4, flat), (8, down), (4, flat)])
        #expect(b.count == 2 && b[0] == .started(.down))
        // Half a flight, a landing to turn around on, and the other half.
        let c = walk([(4, flat), (4, up), (2.5, SIMD3(0.7, 0, 0)), (4, SIMD3(0, 0.34, 0.5)), (4, -flat)])
        #expect(c.count == 4 && c[2] == .started(.up), "\(c)")
    }
    @Test func handsAndChairsAreNotStairs() {
        let flat = SIMD3<Float>(0, 0, -0.8)
        #expect(walk([(4, flat), (1, SIMD3(0, 0.5, -0.1)), (3, flat), (1, SIMD3(0, -0.5, 0.05)), (3, flat)]).isEmpty, "raising and lowering the phone")
        #expect(walk([(4, flat), (1.5, SIMD3(0, -0.35, -0.1)), (5, .zero), (1.5, SIMD3(0, 0.35, 0.1)), (4, flat)]).isEmpty, "sitting down and getting up")
        #expect(walk([(3, flat), (12, SIMD3(0, 0.06, -0.75)), (3, flat)]).isEmpty, "a ramp")
        #expect(walk([(20, flat)], bob: 0.05).isEmpty, "a bouncy walk")
        #expect(walk([(3, flat), (8, SIMD3(0, 0.5, 0)), (3, flat)]).isEmpty, "an elevator")
    }
    @Test func countsFloors() {
        var s = Storeys()
        let now = [2.8, -2.7, -2.9, 5.7].map { s.climbed($0) }
        #expect(now == [1, 0, 0, 2] && s.heights.count == 3)
    }
}
