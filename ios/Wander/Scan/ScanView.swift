import SwiftUI
import WanderKit

@MainActor @Observable
final class Scan {
    enum Step: Equatable { case tips, going, naming, saving, refused, broken(String) }
    var step = Step.tips
    private(set) var progress = Recorder.Progress()
    private(set) var spots: [String] = []
    let stage = Stage(.scan)
    let voice = Voice()
    private let camera = Camera()
    private var recorder: Recorder?
    private var said: [String: Date] = [:]

    func start() async {
        guard await Camera.allowed() else { step = .refused; return }
        guard let stage else { step = .broken("This phone can’t draw the scan."); return }
        do {
            let r = try Recorder(camera: camera, stage: stage)
            recorder = r
            r.onProgress = { [weak self] p in Task { @MainActor in self?.heard(p) } }
            r.onClimb = { [weak self] news, floor in Task { @MainActor in self?.climbed(news, floor) } }
            camera.onShot = { r.take($0) }
            camera.start(findDoors: false)
            voice.open()
            step = .going
            UIApplication.shared.isIdleTimerDisabled = true
        } catch { step = .broken("There isn’t enough space on this phone to save a scan.") }
    }
    private func heard(_ p: Recorder.Progress) {
        progress = p
        guard step == .going else { return }
        switch p.tracking {
        case .dark: tell("It is too dark or too plain here. Turn on a light, or point the phone at some furniture.", every: 12)
        case .lost: tell("Go back to where you were a moment ago and hold still.", every: 12)
        case .blurred: tell("Slower.", every: 8)
        default: if p.fast { tell("Walk a little slower.", every: 12) }
        }
        if p.full { tell("That is as much as one scan can hold. Tap Finish.", every: 30) }
    }
    private func tell(_ text: String, every: Double) {
        if let last = said[text], Date.now.timeIntervalSince(last) < every { return }
        said[text] = .now
        voice.say(Cue(text, .hazard))
    }
    private func climbed(_ news: Climber.News, _ floor: Int) {
        if case .ended = news { voice.say(Cue("\(Self.floor(floor).capitalizedFirst). Keep going.", .hazard)) }
    }
    static func floor(_ n: Int) -> String {
        switch n {
        case 0: "the floor you started on"
        case 1: "one floor up"
        case -1: "one floor down"
        default: "\(abs(n)) floors \(n > 0 ? "up" : "down")"
        }
    }
    func name(_ text: String) {
        recorder?.name(text)
        spots.append(text)
        voice.say(Cue("\(text), saved.", .turn))
    }
    func pause(_ on: Bool) { recorder?.pause(on) }
    func finish(_ name: String) async -> Package? {
        step = .saving
        defer { close() }
        do { return try await recorder?.finish(name: name) } catch { step = .broken("The scan couldn’t be saved. The phone may be out of space."); return nil }
    }
    func discard() { close(); recorder?.discard() }
    private func close() {
        camera.stop()
        voice.close()
        UIApplication.shared.isIdleTimerDisabled = false
    }
}

struct ScanView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var scan = Scan()
    @State private var naming = false
    @State private var leaving = false
    @State private var name = "Home"
    var done: (Package) -> Void

    var body: some View {
        ZStack {
            Color.ink.ignoresSafeArea()
            if scan.step == .going || scan.step == .naming, let stage = scan.stage {
                StageView(stage: stage).ignoresSafeArea().accessibilityHidden(true)
                going
            } else { page }
        }
        .foregroundStyle(Color.chalk)
        .font(.plain)
        .persistentSystemOverlays(.hidden)
        .sheet(isPresented: $naming) { SpotNamer(used: scan.spots) { scan.name($0) } }
        .sheet(isPresented: Binding { scan.step == .naming } set: { if !$0, scan.step == .naming { scan.step = .going; scan.pause(false) } }) { finishing }
        .confirmationDialog("Throw this scan away?", isPresented: $leaving, titleVisibility: .visible) {
            Button("Throw away", role: .destructive) { scan.discard(); dismiss() }
        }
    }

    private var going: some View {
        VStack(spacing: 14) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("\(Int((Double(scan.progress.area) * 10.764).rounded())) square feet").font(.section).monospacedDigit()
                    Text(status).foregroundStyle(Color.chalk.opacity(0.85))
                }
                .accessibilityElement(children: .combine)
                Spacer()
                Button("Cancel") { leaving = true }.font(.row).frame(minHeight: 44)
            }
            .padding(16)
            .background(Color.ink.opacity(0.82), in: .rect(cornerRadius: 10))
            Spacer()
            Keys {
                Button("Name this room") { naming = true }.buttonStyle(.quiet)
                Button("Finish") { scan.pause(true); scan.step = .naming }.buttonStyle(.solid).disabled(scan.progress.pictures < 40)
            }
        }
        .padding(16)
    }
    private var status: String {
        if let way = scan.progress.climbing { return way == .up ? "Going upstairs" : "Going downstairs" }
        switch scan.progress.tracking {
        case .starting: return "Move the phone slowly from side to side"
        case .dark: return "Too dark or too plain to see"
        case .lost: return "Go back a few steps"
        case .blurred: return "Slower"
        case .good: break
        }
        if scan.progress.fast { return "A little slower" }
        if scan.progress.storeys > 1 { return Scan.floor(scan.progress.storey).capitalizedFirst }
        return scan.progress.pictures < 40 ? "Keep going" : "Dots cover what has been seen"
    }

    private var page: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                switch scan.step {
                case .tips:
                    Text("Scan your home").font(.page).accessibilityAddTraits(.isHeader)
                    VStack(alignment: .leading, spacing: 16) {
                        tip("Turn on every light and open the doors inside.")
                        tip("Hold the phone upright at chest height. Walk slowly along the walls of each room, looking into it.")
                        tip("Amber dots cover what has been seen. Look again at places without them.")
                        tip("Take the stairs as you normally would. Wander notices by itself.")
                        tip("End where you began. It makes the map more exact.")
                    }
                    Text("The pictures go to your private account so the 3D home can be built, and are deleted once it is.").foregroundStyle(Color.dust)
                    Button("Start scanning") { Task { await scan.start() } }.buttonStyle(.solid)
                    Button("Not now") { dismiss() }.buttonStyle(.quiet)
                case .refused:
                    Text("Wander can’t use the camera").font(.page)
                    Text("Allow it under Camera in Wander’s settings, then come back.").foregroundStyle(Color.dust)
                    Button("Open settings") { UIApplication.shared.open(URL(string: UIApplication.openSettingsURLString)!) }.buttonStyle(.solid)
                    Button("Close") { dismiss() }.buttonStyle(.quiet)
                case .broken(let why):
                    Text("The scan stopped").font(.page)
                    Text(why).foregroundStyle(Color.dust)
                    Button("Close") { dismiss() }.buttonStyle(.solid)
                default: ProgressView("Saving").frame(maxWidth: .infinity).padding(.top, 200)
                }
            }
            .padding(24)
        }
    }
    private func tip(_ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 14) {
            Circle().fill(Color.amber).frame(width: 11, height: 11).accessibilityHidden(true)
            Text(text)
        }
    }
    private var finishing: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text("Name this home").font(.section).accessibilityAddTraits(.isHeader)
            TextField("Name", text: $name).padding(.horizontal, 14).frame(minHeight: 56).background(Color.soot, in: .rect(cornerRadius: 8)).overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Color.dust.opacity(0.6), lineWidth: 1.5))
            Button("Save and send") {
                Task { if let p = await scan.finish(name.trimmingCharacters(in: .whitespaces).isEmpty ? "Home" : name.trimmingCharacters(in: .whitespaces)) { done(p); dismiss() } }
            }.buttonStyle(.solid)
            Button("Keep scanning") { scan.step = .going; scan.pause(false) }.buttonStyle(.quiet)
        }
        .padding(24)
        .frame(maxHeight: .infinity, alignment: .top)
        .background(Color.ink)
        .foregroundStyle(Color.chalk)
        .font(.plain)
        .presentationDetents([.height(360)])
        .preferredColorScheme(.dark)
    }
}

private struct SpotNamer: View {
    @Environment(\.dismiss) private var dismiss
    var used: [String]
    var pick: (String) -> Void
    @State private var other = ""
    private let common = ["Kitchen", "Living room", "Dining room", "Bedroom", "Bathroom", "Office", "Laundry", "Front door", "Garage"]
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("What is this room?").font(.section).accessibilityAddTraits(.isHeader)
                HStack(spacing: 10) {
                    TextField("Another name", text: $other).submitLabel(.done).onSubmit { choose(other) }
                        .padding(.horizontal, 14).frame(minHeight: 56).background(Color.soot, in: .rect(cornerRadius: 8)).overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Color.dust.opacity(0.6), lineWidth: 1.5))
                    Button("Save") { choose(other) }.buttonStyle(.solid).frame(width: 100).disabled(other.trimmingCharacters(in: .whitespaces).isEmpty)
                }
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 140), spacing: 10)], spacing: 10) {
                    ForEach(common.map(next), id: \.self) { n in Button(n) { choose(n) }.buttonStyle(.quiet) }
                }
            }
            .padding(24)
        }
        .background(Color.ink)
        .foregroundStyle(Color.chalk)
        .font(.plain)
        .preferredColorScheme(.dark)
        .presentationDetents([.medium, .large])
    }
    /// The second bedroom is "Bedroom 2".
    private func next(_ n: String) -> String {
        if !used.contains(n) { return n }
        return (2...).lazy.map { "\(n) \($0)" }.first { !used.contains($0) }!
    }
    private func choose(_ n: String) {
        let n = n.trimmingCharacters(in: .whitespaces)
        guard !n.isEmpty else { return }
        pick(n)
        dismiss()
    }
}
