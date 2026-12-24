import SwiftUI
import WanderKit

struct HomesView: View {
    @Environment(Model.self) private var model
    @Environment(\.scenePhase) private var phase
    @State private var path = NavigationPath()
    @State private var scanning = false
    @State private var looking = false
    @State private var signingIn = false
    @State private var unsent: Package?

    var body: some View {
        NavigationStack(path: $path) {
            ScrollView {
                VStack(alignment: .leading, spacing: 28) {
                    VStack(spacing: 12) {
                        Button("Scan a home") { scanning = true }.buttonStyle(.solid).disabled(!Camera.works)
                        Button("Tell me what’s ahead") { looking = true }.buttonStyle(.quiet).disabled(!Camera.works)
                    }
                    if !Camera.works { Notice(text: "Wander needs a phone with LiDAR: any iPhone Pro since the 12 Pro.") }
                    if !model.problem.isEmpty { Notice(text: model.problem) }
                    if !model.sender.packages.isEmpty {
                        VStack(alignment: .leading, spacing: 0) {
                            Text("On this phone").font(.section).accessibilityAddTraits(.isHeader).padding(.bottom, 8)
                            ForEach(model.sender.packages) { PackageRow(package: $0) { send($0) } }
                        }
                    }
                    homes
                }
                .padding(20)
            }
            .background(Color.ink)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Wordmark().fixedSize() }.sharedBackgroundVisibility(.hidden)
                ToolbarItem(placement: .topBarTrailing) {
                    if let user = model.user {
                        Menu("Account") {
                            Text(user.email)
                            Button("Sign out") { Task { await model.signOut() } }
                        }
                    } else if model.checked { Button("Sign in") { signingIn = true } }
                }
            }
            .navigationDestination(for: Cloud.Home.self) { HomeView(home: $0) }
            .refreshable { await model.refresh() }
        }
        .task { await model.refresh() }
        .task(id: model.moving && phase == .active) {
            while model.moving, phase == .active, !Task.isCancelled {
                try? await Task.sleep(for: .seconds(8))
                await model.refresh()
            }
        }
        .onChange(of: phase) { if phase == .active { Task { await model.refresh() } } }
        .sheet(isPresented: $signingIn, onDismiss: { if let p = unsent, model.user != nil { send(p) }; unsent = nil }) { SignInView() }
        .fullScreenCover(isPresented: $scanning) { ScanView { p in model.sender.add(p); send(p) } }
        .fullScreenCover(isPresented: $looking) { WalkView(here: nil, place: nil) }
    }

    @ViewBuilder private var homes: some View {
        if model.user != nil {
            VStack(alignment: .leading, spacing: 0) {
                Text("Homes").font(.section).accessibilityAddTraits(.isHeader).padding(.bottom, 8)
                if let homes = model.homes {
                    if homes.isEmpty { Text("Nothing here yet. Scan your home once, and Wander can guide you through it and show it on your computer.").foregroundStyle(Color.dust) }
                    ForEach(homes) { home in
                        NavigationLink(value: home) { HomeRow(home: home) }.buttonStyle(.plain)
                    }
                } else { ProgressView().frame(maxWidth: .infinity).padding() }
            }
        } else if model.checked {
            VStack(alignment: .leading, spacing: 14) {
                Text("Your homes are in your account").font(.section).accessibilityAddTraits(.isHeader)
                Text("Sign in to be guided through a home you scanned, and to walk around it on your computer.").foregroundStyle(Color.dust)
                Button("Sign in or create an account") { signingIn = true }.buttonStyle(.quiet)
            }
        }
    }
    private func send(_ p: Package) {
        if let user = model.user { model.sender.send(p, as: user) } else { (unsent, signingIn) = (p, true) }
    }
}

private struct Row<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View {
        content
            .frame(maxWidth: .infinity, minHeight: 68, alignment: .leading)
            .padding(.vertical, 10)
            .overlay(alignment: .bottom) { Rectangle().fill(Color.bark).frame(height: 1) }
            .contentShape(.rect)
    }
}

struct Bar: View {
    var part: Double
    var body: some View {
        GeometryReader { g in
            Capsule().fill(Color.bark)
            Capsule().fill(Color.amber).frame(width: max(8, g.size.width * min(1, max(0, part))))
        }
        .frame(height: 8)
        .animation(.easeOut(duration: 0.4), value: part)
        .accessibilityHidden(true)
    }
}

private struct HomeRow: View {
    var home: Cloud.Home
    var body: some View {
        Row {
            HStack {
                VStack(alignment: .leading, spacing: 6) {
                    Text(home.name).font(.row)
                    Text(home.about).font(.small).foregroundStyle(Color.dust)
                    if home.status == .building { Bar(part: home.progress) }
                }
                Spacer(minLength: 12)
                Image(systemName: "chevron.right").foregroundStyle(Color.dust).accessibilityHidden(true)
            }
        }
        .accessibilityElement(children: .combine)
    }
}
extension Cloud.Home {
    var about: String {
        switch status {
        case .uploading: "Being sent"
        case .waiting: "Waiting for your computer to build it"
        case .building: "\(note.isEmpty ? "Being built" : note), \(Int(progress * 100)) percent"
        case .ready: "Ready to walk through"
        case .failed: note.isEmpty ? "Couldn’t be built" : note
        }
    }
}

private struct PackageRow: View {
    @Environment(Model.self) private var model
    var package: Package
    var send: (Package) -> Void
    @State private var asking = false
    private var size: String { package.bytes.formatted(.byteCount(style: .file)) }
    var body: some View {
        Row {
            VStack(alignment: .leading, spacing: 10) {
                Text(package.name).font(.row)
                switch model.sender.states[package.id] {
                case .sending(let part)?:
                    Text("Sending, \(Int(part * 100)) percent of \(size)").font(.small).foregroundStyle(Color.dust)
                    Bar(part: part)
                case .stuck(let why)?:
                    Text(why).font(.small).foregroundStyle(Color.dust)
                    buttons("Try again")
                default:
                    Text("Not sent yet, \(size)").font(.small).foregroundStyle(Color.dust)
                    buttons("Send to my account")
                }
            }
        }
        .confirmationDialog("Delete this scan?", isPresented: $asking, titleVisibility: .visible) {
            Button("Delete scan", role: .destructive) { model.sender.delete(package) }
        } message: { Text("It hasn’t been sent, so this is the only copy.") }
    }
    private func buttons(_ go: String) -> some View {
        HStack(spacing: 24) {
            Button(go) { send(package) }.font(.row).foregroundStyle(Color.amber).frame(minHeight: 44)
            Button("Delete") { asking = true }.font(.row).foregroundStyle(Color.dust).frame(minHeight: 44)
        }
        .buttonStyle(.plain)
    }
}
