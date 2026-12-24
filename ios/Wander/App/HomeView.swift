import SwiftUI
import WanderKit

/// One home: where it stands, and where in it to go.
struct HomeView: View {
    @Environment(Model.self) private var model
    @Environment(\.dismiss) private var dismiss
    let home: Cloud.Home
    @State private var here: HomeHere?
    @State private var problem = ""
    @State private var search = ""
    @State private var walk: Trip?
    @State private var asking = false
    private struct Trip: Identifiable { var id: String { place?.id ?? "" }; var place: Home.Place? }
    private var now: Cloud.Home { model.homes?.first { $0.id == home.id } ?? home }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                Text(now.name).font(.page).accessibilityAddTraits(.isHeader)
                if now.status != .ready {
                    VStack(alignment: .leading, spacing: 10) {
                        Text(now.about + ".").foregroundStyle(Color.dust)
                        if now.status == .building { Bar(part: now.progress) }
                        if now.status == .waiting { Text("Building happens on the computer with the Wander helper. It starts by itself when that computer is on.").foregroundStyle(Color.dust) }
                        if now.status == .failed { Button("Try building it again") { Task { await model.retry(now) } }.buttonStyle(.quiet) }
                    }
                }
                Notice(text: problem)
                if let here {
                    Button("Start walking") { walk = Trip(place: nil) }.buttonStyle(.solid)
                    places(here.home)
                } else if now.usable, problem.isEmpty { ProgressView("Opening").frame(maxWidth: .infinity).padding() }
                if now.status == .ready { Text("On your computer, sign in at wander.veermshah.com to walk around this home on the screen.").foregroundStyle(Color.dust) }
                Button("Delete this home") { asking = true }.font(.row).foregroundStyle(Color.dust).frame(maxWidth: .infinity, minHeight: 48)
            }
            .padding(20)
        }
        .background(Color.ink)
        .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .automatic), prompt: "Room or thing")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: "\(now.usable) \(now.updatedAt)") {
            guard now.usable else { return }
            do { (here, problem) = (try await HomeShelf.open(now), "") } catch { problem = Service.words(error) }
        }
        .fullScreenCover(item: $walk) { WalkView(here: here, place: $0.place) }
        .confirmationDialog("Delete \(now.name)?", isPresented: $asking, titleVisibility: .visible) {
            Button("Delete home", role: .destructive) { Task { await model.delete(now); if model.problem.isEmpty { dismiss() } else { problem = model.problem } } }
        } message: { Text("The scan and everything built from it go for good, on this phone and in your account.") }
    }

    @ViewBuilder private func places(_ home: Home) -> some View {
        let found = home.places.filter { search.isEmpty || $0.name.localizedStandardContains(search) || $0.about.localizedStandardContains(search) }
        if found.isEmpty { Text("Nothing in this home matches “\(search)”.").foregroundStyle(Color.dust) }
        ForEach([("Rooms", Home.Place.Kind.room), ("Named spots", .spot), ("Things", .thing)], id: \.0) { title, kind in
            let some = found.filter { $0.kind == kind }
            if !some.isEmpty {
                VStack(alignment: .leading, spacing: 0) {
                    Text(title).font(.section).accessibilityAddTraits(.isHeader).padding(.bottom, 6)
                    ForEach(some) { p in
                        Button { walk = Trip(place: p) } label: {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(p.name).font(.row)
                                if !p.about.isEmpty { Text(p.about.capitalizedFirst).font(.small).foregroundStyle(Color.dust) }
                            }
                            .frame(maxWidth: .infinity, minHeight: 62, alignment: .leading)
                            .overlay(alignment: .bottom) { Rectangle().fill(Color.bark).frame(height: 1) }
                            .contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                        .accessibilityHint("Guides you there")
                    }
                }
            }
        }
    }
}
