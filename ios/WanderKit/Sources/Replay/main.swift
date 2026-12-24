#if os(macOS)
import CoreImage
import CoreML
import Foundation
import ImageIO
import WanderKit
import simd

// swift run -c release Replay <scan folder> <built home folder> <models folder> [every]
let args = CommandLine.arguments
guard args.count >= 4 else { print("Replay <scan> <home> <models> [every]"); exit(2) }
let scanDir = URL(filePath: args[1]), homeDir = URL(filePath: args[2]), models = URL(filePath: args[3])
let every = args.count > 4 ? Int(args[4])! : 3

let scan = try JSONDecoder().decode(ScanFile.self, from: Data(contentsOf: scanDir.appending(path: "scan.json")))
let map = try PlaceMap(Data(contentsOf: homeDir.appending(path: "place.wmap")))
let ground = try Ground(Data(contentsOf: homeDir.appending(path: "walk.bin")))
let home = try JSONDecoder().decode(Home.self, from: Data(contentsOf: homeDir.appending(path: "home.json")))
let spots = try SpotEye(try await MLModel.compileModel(at: models.appending(path: "Spots.mlpackage")))
let things = try ThingEye(try await MLModel.compileModel(at: models.appending(path: "Things.mlpackage")))

// Prints where it really was and where it thinks it is, for a home whose map is in a frame of its own.
let trace = ProcessInfo.processInfo.environment["TRACE"] != nil

let context = CIContext()
func picture(_ url: URL) -> CVPixelBuffer {
    let image = CIImage(contentsOf: url)!
    var b: CVPixelBuffer?
    CVPixelBufferCreate(nil, Int(image.extent.width), Int(image.extent.height), kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &b)
    context.render(image, to: b!, bounds: image.extent, colorSpace: CGColorSpace(name: CGColorSpace.sRGB))
    return b!
}

// The phone starts anywhere, facing anywhere, and drifts by about 1 percent of the way.
let away = Shift(yaw: 2.1, by: SIMD3(3, 0.4, -7))
var walked: Float = 0, before: SIMD3<Float>?
@MainActor func own(_ truth: simd_float4x4) -> simd_float4x4 {
    if let before { walked += simd_distance(before, truth.spot) }
    before = truth.spot
    let slip = Shift(yaw: 0.0015 * walked, by: SIMD3(0.008, 0.002, -0.006) * walked)
    return slip(away(truth))
}

var tether = Tether(), climber = Climber(), finder = StairFinder(), notices = Notices()
var errors: [Float] = [], turns: [Float] = [], first: Double?, wrong = 0, answers = 0, singles: [Float] = [], took: [Double] = [], seen: [String: Int] = [:]
let clock = ContinuousClock()
var facingStairs = 0, sawStairs = 0, falseStairs = 0, stairsOff: [Float] = []
@MainActor func f0(_ i: Int) -> Double { scan.frames[i].t }
for (i, f) in scan.frames.enumerated() {
    let truth = simd_float4x4(list: f.pose)!, pose = own(truth)
    let depth = Packed.depth(try Data(contentsOf: scanDir.appending(path: f.depth)), w: scan.depth.w, h: scan.depth.h)!
    tether.walked(pose)
    if let news = climber.moved(to: pose.spot, at: f.t, climbed: f.alt) { print(String(format: "%6.1fs  true height %.2f  %@", f.t, truth.spot.y, "\(news)")) }
    let lens = Lens(w: f.w, h: f.h, fx: f.fx, fy: f.fy, cx: f.cx, cy: f.cy)
    guard i % every == 0 else { continue }
    let look = Look(time: f.t, pose: pose, lens: lens, depth: depth, image: picture(scanDir.appending(path: f.image)), climbed: f.alt)
    let one = finder.find(look), found = finder.look(look)
    // Is someone in front of the real stairs, looking at them?
    for st in home.stairs {
        let low = SIMD3(st.bottom[0], st.bottom[1], st.bottom[2]), high = SIMD3(st.top[0], st.top[1], st.top[2])
        for (here, there, up) in [(low, high, true), (high, low, false)] {
            let p = truth.spot, way = atan2(there.x - here.x, -(there.z - here.z)), f = SIMD2(sin(way), -cos(way)), v = SIMD2(here.x - p.x, here.z - p.z)
            let far = simd_dot(v, f), side = abs(simd_dot(v, SIMD2(-f.y, f.x)))
            if abs(p.y - 1.35 - here.y) < 0.25, far > 0.4, far < 2.6, side < 0.45, abs(turnBetween(truth.facing, way)) < 0.45 {
                facingStairs += 1
                if let one, (one.kind == .up) == up { sawStairs += 1; stairsOff.append(abs(one.distance - far)) }
                print(String(format: "%6.1fs  stairs %@ %.2f m ahead (%.2f to the side): %@", f0(i), up ? "up" : "down", far, side, one.map { "\($0.kind) at \(String(format: "%.2f", $0.distance)) m, \($0.steps) steps" } ?? "not seen"))
            }
        }
        let nearest = min(simd_distance(low, truth.spot), simd_distance(high, truth.spot), simd_distance((low + high) / 2, truth.spot))
        if found != nil, nearest > 4.2, climber.way == nil { falseStairs += 1; print(String(format: "%6.1fs  FALSE stairs: %@ at %.2f m, standing at %.1f %.1f %.1f", f.t, "\(found!.kind)", found!.distance, truth.spot.x, truth.spot.y, truth.spot.z)) }
    }
    let start = clock.now
    if let s = try spots.see(look), let a = map.locate(s, pose: pose) {
        let took1 = (clock.now - start) / .milliseconds(1)
        took.append(took1)
        let off = simd_distance(a.shift(pose.spot), truth.spot)
        answers += 1
        singles.append(off)
        if a.count >= 14, a.clear >= 1.3, off > 0.3 { wrong += 1 }
        let held = tether.shift != nil
        tether.heard(a, pose: pose, at: f.t) { ground.below($0) != nil }
        if !held, tether.shift != nil { first = f.t; print(String(format: "%6.1fs  knows where it is, off by %.1f cm", f.t, simd_distance(tether.shift!(pose.spot), truth.spot) * 100)) }
    }
    if trace, let s = tether.shift {
        let p = truth.spot, q = s(pose.spot)
        print("TRACE \(f.t) \(p.x) \(p.y) \(p.z) \(truth.facing) \(q.x) \(q.y) \(q.z) \(s(pose).facing)")
    }
    if let s = tether.shift {
        errors.append(simd_distance(s(pose.spot), truth.spot))
        turns.append(abs(turnBetween(s(pose).facing, truth.facing)) * 180 / .pi)
        if errors.last! > 0.3 { print(String(format: "%6.1fs  OFF by %.2f m", f.t, errors.last!)) }
    }
    let sights = try things.see(look)
    notices.saw(sights, at: f.t)
    for x in sights { seen[x.word.name, default: 0] += 1 }
    if let c = notices.news(eye: pose.spot, facing: pose.facing, at: f.t) { print(String(format: "%6.1fs  \"%@\"", f.t, c.text)) }
}
func pct(_ v: [Float], _ p: Float) -> Float { v.isEmpty ? .nan : v.sorted()[min(v.count - 1, Int(Float(v.count) * p))] }
print("pictures looked at: \((scan.frames.count + every - 1) / every), with an answer: \(answers), confident but over 30 cm off: \(wrong)")
print(String(format: "one picture alone: middle %.1f cm, 90%% within %.1f cm", pct(singles, 0.5) * 100, pct(singles, 0.9) * 100))
print(String(format: "held position: middle %.1f cm, 90%% within %.1f cm, worst %.1f cm; facing middle %.2f deg, worst %.2f deg; %d looks", pct(errors, 0.5) * 100, pct(errors, 0.9) * 100, (errors.max() ?? .nan) * 100, pct(turns, 0.5), turns.max() ?? .nan, errors.count))
print("in front of stairs: \(facingStairs) looks, seen in \(sawStairs), distance off by \(String(format: "%.0f", pct(stairsOff, 0.5) * 100)) cm; false alarms: \(falseStairs)")
print(String(format: "finding spots and matching: %.0f ms", took.sorted()[took.count / 2]))
print(seen.sorted { $0.value > $1.value }.prefix(30).map { "\($0.key) \($0.value)" }.joined(separator: ", "))

// Every pair of rooms, spoken, with someone who does what they are told.
for (a, b) in [("Living room", "Office"), ("Bedroom", "Kitchen")] {
    guard let from = home.places.first(where: { $0.name == a }), let to = home.places.first(where: { $0.name == b }) else { continue }
    var p = from.at + SIMD3(0, 1.3, 0), t = 0.0
    guard let g = Guide(ground: ground, home: home, to: to, from: p) else { print("no way from \(a) to \(b)"); continue }
    print("\n\(a) to \(b)")
    var k = 0
    while !g.arrived, t < 300 {
        let q = g.way[min(k + 1, g.way.count - 1)]
        for c in g.tick(p, facing: atan2(q.x - p.x, -(q.z - p.z)), at: t) { print(String(format: "  %5.1fs  %@", t, c.text)) }
        if t > 4 { k = min(k + 1, g.way.count - 1); p = g.way[k] + SIMD3(0, 1.3, 0) }
        t += 0.15
    }
}
#endif
