import SwiftUI
import WanderKit

@MainActor @Observable
final class Walk {
    enum Step: Equatable { case opening, going, refused, broken }
    private(set) var step = Step.opening
    private(set) var state = Walker.State(whereabouts: .unmapped)
    private(set) var spoken = ""
    let stage = Stage(.walk)
    private let camera = Camera(), voice = Voice()
    private var walker: Walker?

    func start(_ here: HomeHere?, to place: Home.Place?) async {
        guard walker == nil else { return }
        guard await Camera.allowed() else { step = .refused; return }
        do {
            let (spots, things) = try await Eyes.shared.open(places: here != nil)
            guard let stage else { step = .broken; return }
            let w = Walker(camera: camera, stage: stage, here: here, spots: spots, things: things)
            walker = w
            voice.heard = { [weak self] in
                self?.spoken = $0
                #if DEBUG
                print(Date.now.formatted(.dateTime.hour().minute().second()), $0)
                fflush(stdout)
                #endif
            }
            w.say = { [weak self] c in Task { @MainActor in self?.voice.say(c) } }
            w.onState = { [weak self] s in Task { @MainActor in self?.state = s } }
            camera.onShot = { w.take($0) }
            camera.onReset = { w.reset() }
            voice.open()
            w.go(to: place)
            camera.start(findDoors: true)
            UIApplication.shared.isIdleTimerDisabled = true
            step = .going
        } catch { step = .broken }
    }
    func go(to place: Home.Place?) { walker?.go(to: place) }
    func around() { walker?.around() }
    func stop() {
        camera.stop()
        voice.close()
        UIApplication.shared.isIdleTimerDisabled = false
    }
}

struct WalkView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var walk = Walk()
    let here: HomeHere?
    let place: Home.Place?
    @State private var choosing = false

    var body: some View {
        ZStack {
            Color.ink.ignoresSafeArea()
            switch walk.step {
            case .opening: ProgressView("Getting ready")
            case .refused: message("Wander can’t use the camera", "Allow it under Camera in Wander’s settings, then come back.")
            case .broken: message("Wander couldn’t start", "Close other apps and try again.")
            case .going:
                if let stage = walk.stage { StageView(stage: stage).ignoresSafeArea().accessibilityHidden(true) }
                panel
            }
        }
        .foregroundStyle(Color.chalk)
        .font(.plain)
        .persistentSystemOverlays(.hidden)
        .task { await walk.start(here, to: place) }
        .onDisappear { walk.stop() }
        .sheet(isPresented: $choosing) { if let here { PlacePicker(home: here.home) { walk.go(to: $0) } } }
    }

    private var panel: some View {
        VStack(spacing: 14) {
            VStack(alignment: .leading, spacing: 14) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(place1).font(.section).accessibilityAddTraits(.isHeader)
                    if !place2.isEmpty { Text(place2).foregroundStyle(Color.chalk.opacity(0.85)) }
                }
                .accessibilityElement(children: .combine)
                HStack(alignment: .center, spacing: 16) {
                    if let turn = walk.state.turn {
                        Image(systemName: "arrow.up").font(.system(size: 44, weight: .bold)).foregroundStyle(Color.amber).rotationEffect(.radians(Double(turn))).frame(width: 54, height: 54).accessibilityHidden(true)
                    }
                    Text(line).font(.hyper(26, .semibold, .title)).frame(maxWidth: .infinity, alignment: .leading)
                }
                .frame(minHeight: 64)
            }
            .padding(16)
            .background(Color.ink.opacity(0.88), in: .rect(cornerRadius: 10))
            Spacer()
            Keys {
                Button("Nearby") { walk.around() }.buttonStyle(.quiet).accessibilityHint("Says what is nearby")
                if here != nil { Button(walk.state.going == nil || walk.state.arrived ? "Go to" : "Change") { choosing = true }.buttonStyle(.quiet).accessibilityLabel(walk.state.going == nil || walk.state.arrived ? "Choose where to go" : "Go somewhere else") }
                Button("Stop") { dismiss() }.buttonStyle(.solid)
            }
        }
        .padding(12)
    }
    private var line: String {
        if walk.state.going != nil, !walk.state.next.isEmpty { return walk.state.next }
        return walk.spoken.isEmpty ? "Point the phone where you walk." : walk.spoken
    }
    private var place1: String {
        if let to = walk.state.going { return walk.state.arrived ? to : walk.state.whereabouts == .known ? "\(to), \(Say.feet(walk.state.left))" : "To \(to)" }
        if walk.state.whereabouts == .known, !walk.state.room.isEmpty { return walk.state.room }
        return here == nil ? "What’s ahead" : here!.home.name
    }
    private var place2: String {
        if let way = walk.state.climbing { return way == .up ? "Going up the stairs" : "Going down the stairs" }
        switch walk.state.tracking {
        case .dark: return "Too dark to see well"
        case .starting, .lost: return "Finding my bearings"
        default: break
        }
        switch walk.state.whereabouts {
        case .searching: return "Looking around to see where you are"
        case .unsure: return "Checking where you are"
        case .known:
            let parts = [walk.state.going == nil ? "" : walk.state.room, walk.state.floor].filter { !$0.isEmpty }
            return parts.joined(separator: ", ").capitalizedFirst
        case .unmapped: return ""
        }
    }
    private func message(_ title: String, _ text: String) -> some View {
        VStack(alignment: .leading, spacing: 18) {
            Text(title).font(.page)
            Text(text).foregroundStyle(Color.dust)
            Button("Close") { dismiss() }.buttonStyle(.solid)
        }
        .padding(24)
    }
}

private struct PlacePicker: View {
    @Environment(\.dismiss) private var dismiss
    let home: Home
    var pick: (Home.Place) -> Void
    @State private var search = ""
    var body: some View {
        NavigationStack {
            List(home.places.filter { search.isEmpty || $0.name.localizedStandardContains(search) }) { p in
                Button { pick(p); dismiss() } label: {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(p.name).font(.row)
                        if !p.about.isEmpty { Text(p.about.capitalizedFirst).font(.small).foregroundStyle(Color.dust) }
                    }
                    .frame(minHeight: 50, alignment: .leading)
                }
                .listRowBackground(Color.ink)
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background(Color.ink)
            .searchable(text: $search, prompt: "Room or thing")
            .navigationTitle("Where to?")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Close") { dismiss() } } }
        }
        .foregroundStyle(Color.chalk)
        .preferredColorScheme(.dark)
    }
}
