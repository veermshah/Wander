import Foundation
import WanderKit
import simd

/// Watches the way ahead, works out where someone is in their home and talks them to where they are going.
/// Everything it knows is touched only on the camera's queue; the slow looking happens elsewhere and reports back.
final class Walker: @unchecked Sendable {
    struct State: Sendable, Equatable {
        enum Whereabouts: Sendable, Equatable { case unmapped, searching, unsure, known }
        var whereabouts: Whereabouts
        var room = "", floor = ""
        /// What comes next on the way.
        var next = ""
        /// Metres to go.
        var left: Float = 0
        /// How far to turn to face the way. Radians, positive to the right.
        var turn: Float?
        var going: String?
        var arrived = false
        var climbing: Climber.Way?
        var tracking: Shot.Tracking = .starting
    }
    var onState: (@Sendable (State) -> Void)?
    var say: (@Sendable (Cue) -> Void)?

    private let camera: Camera, stage: Stage, here: HomeHere?
    private let spotEye: SpotEye?, thingEye: ThingEye
    private let finding = DispatchQueue(label: "wander.walk.finding", qos: .userInitiated)
    private let naming = DispatchQueue(label: "wander.walk.naming", qos: .utility)
    private let looking = DispatchQueue(label: "wander.walk.looking", qos: .userInitiated)

    private var state: State, told: State?
    private var tether = Tether(), climber = Climber(), notices = Notices()
    private var place: Home.Place?, guide: Guide?
    private var busy = (find: false, name: false, look: false), last = (find: 0.0, name: 0.0, look: 0.0, doors: 0.0, tick: 0.0, spoke: 0.0, unsure: -100.0, noWay: -100.0)
    private var trail: [(t: Double, p: SIMD3<Float>)] = []
    /// How fast someone is walking the way they face, in metres per second.
    private var speed: Float = 0
    private var now: Look?, started: Double?, hinted = false
    /// What the space ahead looked like a moment ago.
    private var ahead: Ahead?
    private struct Ahead { var t: Double; var stairs: StairFinder.Found?; var block: Path.Block?; var eye: SIMD3<Float>; var facing: Float }
    private var blocked = 0
    /// When they were last told something is right in front of them, until the way clears.
    private var stopped: Double?
    private var closed = 0.0
    private var warned: [(at: SIMD3<Float>, near: Bool, stairs: Bool, t: Double)] = []
    // Touched only on the looking queue.
    private var finder = StairFinder()

    init(camera: Camera, stage: Stage, here: HomeHere?, spots: SpotEye?, things: ThingEye) {
        (self.camera, self.stage, self.here, spotEye, thingEye) = (camera, stage, here, spots, things)
        state = State(whereabouts: here == nil ? .unmapped : .searching)
    }

    func go(to place: Home.Place?) {
        camera.queue.async { [self] in
            (self.place, guide) = (place, nil)
            (state.going, state.arrived, state.next, state.left, state.turn) = (place?.name, false, "", 0, nil)
            stage.lead([])
            tell()
        }
    }
    /// Says what is around, because someone asked.
    func around() {
        camera.queue.async { [self] in
            guard let now else { return }
            var text = state.whereabouts == .known ? standing.map { $0 + " " } ?? "" : ""
            text += notices.around(eye: now.pose.spot, facing: now.pose.facing, at: now.time)
            speak(Cue(text, .turn), now.time)
        }
    }
    func reset() { camera.queue.async { [self] in lose() } }
    private func lose() {
        tether.lost()
        (guide, climber, state.climbing, trail, notices) = (nil, Climber(), nil, [], Notices())
        if here != nil { state.whereabouts = .searching }
        stage.lead([])
    }

    /// On the camera's queue.
    func take(_ shot: Shot) {
        let look = shot.look, t = look.time
        stage.show(look)
        now = look
        started = started ?? t
        state.tracking = shot.tracking
        if shot.tracking == .lost, tether.shift != nil { lose() }
        guard shot.tracking != .lost, shot.tracking != .starting else { return tell() }
        tether.walked(look.pose)
        trail.append((t, look.pose.spot))
        trail.removeAll { t - $0.t > 0.7 }
        if let a = trail.first, t - a.t > 0.3 {
            let v = (look.pose.spot - a.p) / Float(t - a.t), f = look.pose.facing
            speed = v.x * sin(f) - v.z * cos(f)
        }
        if let news = climber.moved(to: look.pose.spot, at: t, climbed: look.climbed) { climbed(news, look) }
        think(look)
        if t - last.tick > 0.14 { last.tick = t; tick(look) }
    }

    /// Hands the picture to whichever of the slow eyes is free and due.
    private func think(_ look: Look) {
        let t = look.time
        // A hot phone looks less often, instead of being slowed down by iOS at a bad moment.
        let ease = ProcessInfo.processInfo.thermalState.rawValue >= ProcessInfo.ThermalState.serious.rawValue ? 2.0 : 1
        if let spotEye, let map = here?.map, !busy.find, t - last.find > (tether.shift == nil || tether.sinceSure > 1.5 ? 0.12 : 0.45) * ease {
            (busy.find, last.find) = (true, t)
            finding.async { [self] in
                let answer = (try? spotEye.see(look)).flatMap { $0 }.flatMap { map.locate($0, pose: look.pose) }
                camera.queue.async { [self] in
                    busy.find = false
                    if let answer { heard(answer, look) }
                }
            }
        }
        if !busy.name, t - last.name > 0.22 * ease {
            (busy.name, last.name) = (true, t)
            naming.async { [self] in
                let sights = (try? thingEye.see(look)) ?? []
                camera.queue.async { [self] in
                    busy.name = false
                    notices.saw(sights, at: look.time)
                }
            }
        }
        if !busy.look, t - last.look > 0.1 {
            (busy.look, last.look) = (true, t)
            let doors = t - last.doors > 1.5
            if doors { last.doors = t }
            looking.async { [self] in
                let stairs = finder.look(look)
                let block = Path.block(look, floor: finder.floor ?? look.pose.spot.y - 1.3)
                let found = doors ? camera.doors(near: look.pose.spot) : []
                camera.queue.async { [self] in
                    busy.look = false
                    blocked = block == nil ? 0 : blocked + 1
                    ahead = Ahead(t: look.time, stairs: stairs, block: block, eye: look.pose.spot, facing: look.pose.facing)
                    for d in found { notices.found("door", at: d, look.time) }
                }
            }
        }
    }

    private func heard(_ answer: PlaceMap.Answer, _ look: Look) {
        guard let here else { return }
        let knew = tether.shift != nil
        tether.heard(answer, pose: look.pose, at: look.time) { here.ground.below($0) != nil }
        guard !knew, let shift = tether.shift else { return }
        locate(shift(look.pose.spot))
        if place == nil, let standing { speak(Cue(standing, .turn), look.time) }
    }
    private var standing: String? {
        let parts = [state.room.isEmpty ? "" : "in the \(state.room)", state.floor].filter { !$0.isEmpty }
        return parts.isEmpty ? nil : "You are \(parts.joined(separator: ", "))."
    }
    private func locate(_ p: SIMD3<Float>) {
        guard let here, let n = here.ground.below(p, wide: 0.9)?.node else { return }
        let r = Int(here.ground.room[n])
        if here.ground.stairs[n] { (state.room, state.floor) = ("", "on the stairs"); return }
        if here.home.rooms.indices.contains(r) { state.room = here.home.rooms[r].name }
        state.floor = here.home.floorName(Int(here.ground.level[n]))
    }

    private func climbed(_ news: Climber.News, _ look: Look) {
        switch news {
        case .started(let way):
            state.climbing = way
            if guide == nil { speak(Cue("Going \(way == .up ? "up" : "down") the stairs.", .info), look.time) }
        case .ended(let way, _, let steps):
            state.climbing = nil
            if let p = tether.shift?(look.pose.spot) { locate(p) }
            guard guide == nil, steps > 1 else { return }
            let floor = state.whereabouts == .known && !state.room.isEmpty && !state.floor.isEmpty ? " You are \(state.floor)." : ""
            speak(Cue("\(way == .up ? "Top" : "Bottom") of the stairs, after about \(steps) steps.\(floor)", .hazard), look.time)
        }
    }

    /// Several times a second: where someone is, what is in the way, and what to say about it.
    private func tick(_ look: Look) {
        let t = look.time
        var cues: [Cue] = []
        if let here {
            if let shift = tether.shift {
                let pose = shift(look.pose), p = pose.spot
                state.whereabouts = tether.doubt < 0.7 ? .known : .unsure
                locate(p)
                if state.whereabouts == .unsure, place != nil, t - last.unsure > 15 {
                    last.unsure = t
                    cues.append(Cue("Stop for a moment. Point the phone slowly around the room so I can check where we are.", .turn))
                }
                if let place, guide == nil, !state.arrived, t - last.noWay > 8 {
                    guide = Guide(ground: here.ground, home: here.home, to: place, from: p)
                    if guide == nil { last.noWay = t; cues.append(Cue("I can’t find a way to \(place.name) from here. Take a few steps into the open.", .turn)) }
                }
                if let guide, state.whereabouts == .known {
                    cues += guide.tick(p, facing: pose.facing, at: t)
                    (state.next, state.left, state.arrived) = (guide.next, guide.left, guide.arrived)
                    state.turn = guide.arrived ? nil : turnBetween(pose.facing, guide.bearing(p))
                    if guide.arrived { stage.lead([]); self.guide = nil } else { lead(guide, from: p, shift.inverse) }
                }
                cues += mapped(p, pose.facing, t, here.home, shift.inverse)
            } else if !hinted, let started, t - started > 6 {
                hinted = true
                cues.append(Cue("Point the phone around the room so I can see where we are.", .turn))
            }
        }
        cues += hazards(look, t)
        if cues.isEmpty, t - last.spoke > 1.8, state.climbing == nil, let c = notices.news(eye: look.pose.spot, facing: look.pose.facing, at: t, least: guide == nil ? .some : .much) { cues.append(c) }
        // One thing at a time, the most important first.
        if let first = cues.max(by: { $0.rank < $1.rank }) { speak(first, t) }
        for c in cues where c.rank == .turn && c != cues.max(by: { $0.rank < $1.rank }) { speak(c, t) }
        tell()
    }

    /// The way ahead, drawn as dots on the floor of the room the phone sees.
    private func lead(_ guide: Guide, from p: SIMD3<Float>, _ back: Shift) {
        var dots: [SIMD3<Float>] = [], gone: Float = 0, due: Float = 0.5
        let start = guide.way.indices.min { simd_distance(guide.way[$0], p) < simd_distance(guide.way[$1], p) } ?? 0
        for k in guide.way.indices.dropFirst(start + 1) {
            let (a, b) = (guide.way[k - 1], guide.way[k]), long = simd_distance(a, b)
            while due < gone + long { dots.append(back(simd_mix(a, b, SIMD3(repeating: (due - gone) / max(long, 0.001))))); due += 0.22 }
            gone += long
            if gone > 7 { break }
        }
        stage.lead(dots)
    }

    // MARK: Stairs and things in the way

    /// Stairs that are on the map can be told about before the phone can see them.
    private func mapped(_ p: SIMD3<Float>, _ facing: Float, _ t: Double, _ home: Home, _ back: Shift) -> [Cue] {
        guard guide == nil, climber.way == nil, state.whereabouts == .known else { return [] }
        for s in home.stairs {
            let low = SIMD3(s.bottom[0], s.bottom[1], s.bottom[2]), high = SIMD3(s.top[0], s.top[1], s.top[2])
            for (at, up) in [(low, true), (high, false)] {
                let far = hypot(at.x - p.x, at.z - p.z), drop = p.y - at.y
                guard far < 2.8, drop > 0.5, drop < 2.1, abs(turnBetween(facing, atan2(at.x - p.x, -(at.z - p.z)))) < 0.5 else { continue }
                if let c = stairs(up ? .up : .down, far, "\(s.steps) stairs.", back(at), t) { return [c] }
            }
        }
        return []
    }
    private func hazards(_ look: Look, _ t: Double) -> [Cue] {
        guard climber.way == nil, let ahead, t - ahead.t < 0.5 else { return [] }
        let walked = simd_dot(look.pose.spot - ahead.eye, SIMD3(sin(ahead.facing), 0, -cos(ahead.facing)))
        if let s = ahead.stairs {
            // On a route the guide has already said which stairs and how many.
            let expected = guide?.next.contains("tair") == true && s.kind != .drop
            if !expected, let c = stairs(s.kind, max(0, s.distance - walked), "", s.at, t) { return [c] }
            return []
        }
        // Someone brushing along a wall has heard about it. Say more only once the way has cleared, or after a while.
        if (ahead.block.map { $0.distance - walked } ?? 9) < 1.1 { closed = t }
        if t - closed > 1 { stopped = nil }
        guard let b = ahead.block, blocked >= 2, speed > 0.2 else { return [] }
        let far = max(0.1, b.distance - walked)
        guard far < max(0.9, min(1.9, speed * 1.7)) else { return [] }
        // On a route, a wall straight ahead is only the next corner.
        if b.wall, guide != nil, far > 0.55 { return [] }
        let side = SIMD3(cos(ahead.facing), 0, sin(ahead.facing)), f = SIMD3(sin(ahead.facing), 0, -cos(ahead.facing))
        let at = ahead.eye + f * b.distance + side * b.side
        let near = far < 0.7
        if let stopped, t - stopped < 7 { return [] }
        guard fresh(at, near: near, stairs: false, t, again: 10) else { return [] }
        if near { stopped = t }
        // What hangs on a wall or lies on the floor is not what someone would walk into.
        let flat: Set = ["picture", "mirror", "clock", "window", "curtain", "rug", "TV"]
        let thing = b.wall ? nil : notices.known.filter { $0.hits >= 2 && !flat.contains($0.word.name) && hypot($0.at.x - at.x, $0.at.z - at.z) < 0.7 }.min { simd_distance($0.at, at) < simd_distance($1.at, at) }?.word.name
        let name = b.high ? "\(thing.map { $0.prefix(1).uppercased() + $0.dropFirst() } ?? "Something") at head height" : (thing ?? (b.wall ? "wall" : "something")).capitalizedFirst
        return [near ? Cue("\(b.wall ? "" : "Stop. ")\(name) right in front of you.", .stop) : Cue("\(name) ahead, \(Say.feet(far)).", .hazard)]
    }
    private func stairs(_ kind: StairFinder.Found.Kind, _ far: Float, _ more: String, _ at: SIMD3<Float>, _ t: Double) -> Cue? {
        let near = far < 0.95
        guard fresh(at, near: near, stairs: true, t, again: 25) else { return nil }
        let tail = more.isEmpty ? "" : " \(more)"
        switch (kind, near) {
        case (.up, true): return Cue("Stairs going up, right in front of you.\(tail)", .stop)
        case (.up, false): return Cue("Stairs going up, \(Say.feet(far)) ahead.\(tail)", .hazard)
        case (.down, true): return Cue("Stop. Stairs going down, right in front of you.\(tail)", .stop)
        case (.down, false): return Cue("Stairs going down, \(Say.feet(far)) ahead.\(tail)", .stop)
        case (.drop, true): return Cue("Stop. The floor drops, right in front of you.", .stop)
        case (.drop, false): return Cue("The floor drops, \(Say.feet(far)) ahead.", .stop)
        }
    }
    /// Whether this has not been said yet: once from afar, once more up close.
    private func fresh(_ at: SIMD3<Float>, near: Bool, stairs: Bool, _ t: Double, again: Double) -> Bool {
        warned.removeAll { t - $0.t > 30 }
        if warned.contains(where: { $0.stairs == stairs && hypot($0.at.x - at.x, $0.at.z - at.z) < (stairs ? 1.2 : 0.7) && ($0.near || !near) && t - $0.t < again }) { return false }
        warned.append((at, near, stairs, t))
        return true
    }

    private func speak(_ cue: Cue, _ t: Double) {
        last.spoke = t
        say?(cue)
    }
    private func tell() {
        guard state != told else { return }
        told = state
        onState?(state)
    }
}

extension String {
    var capitalizedFirst: String { prefix(1).uppercased() + dropFirst() }
}
