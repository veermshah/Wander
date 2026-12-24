import Foundation
import Synchronization
import UIKit
import WanderKit

/// Moves files in the background, so sending goes on with the phone in a pocket.
final class Courier: NSObject, URLSessionTaskDelegate, Sendable {
    static let shared = Courier()
    static let name = "com.veermshah.wander.scans"
    private struct Trip { var done: CheckedContinuation<Void, any Error>; var progress: @Sendable (Int) -> Void }
    private let trips = Mutex<[Int: Trip]>([:])
    /// What to call when iOS woke the app only to hear that sending has finished.
    let awake = Mutex<(@Sendable () -> Void)?>(nil)
    private let line = Mutex<URLSession?>(nil)
    private var session: URLSession {
        line.withLock { s in
            if let s { return s }
            let c = URLSessionConfiguration.background(withIdentifier: Self.name)
            c.isDiscretionary = false
            c.sessionSendsLaunchEvents = true
            c.httpCookieStorage = nil
            let made = URLSession(configuration: c, delegate: self, delegateQueue: nil)
            s = made
            return made
        }
    }

    func send(_ file: URL, to url: URL, progress: @escaping @Sendable (Int) -> Void) async throws {
        var r = URLRequest(url: url)
        r.httpMethod = "PUT"
        let task = session.uploadTask(with: r, fromFile: file)
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { done in
                trips.withLock { $0[task.taskIdentifier] = Trip(done: done, progress: progress) }
                task.resume()
            }
        } onCancel: { task.cancel() }
    }
    /// Lets anything still moving from the last time the app was open arrive first.
    func settle() async {
        while await !session.allTasks.isEmpty { try? await Task.sleep(for: .seconds(1)) }
    }
    func urlSession(_ s: URLSession, task: URLSessionTask, didSendBodyData n: Int64, totalBytesSent sent: Int64, totalBytesExpectedToSend all: Int64) {
        trips.withLock { $0[task.taskIdentifier]?.progress }?(Int(sent))
    }
    func urlSession(_ s: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
        guard let trip = trips.withLock({ $0.removeValue(forKey: task.taskIdentifier) }) else { return }
        let status = (task.response as? HTTPURLResponse)?.statusCode ?? 0
        if let error { trip.done.resume(throwing: error) }
        else if (200..<300).contains(status) { trip.done.resume() }
        else { trip.done.resume(throwing: Cloud.Refused(status: status, message: "The storage service turned a piece away. Try again.")) }
    }
    func urlSessionDidFinishEvents(forBackgroundURLSession s: URLSession) {
        if let f = awake.withLock({ f in defer { f = nil }; return f }) { DispatchQueue.main.async(execute: f) }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ a: UIApplication, handleEventsForBackgroundURLSession id: String, completionHandler: @escaping () -> Void) {
        nonisolated(unsafe) let done = completionHandler
        Courier.shared.awake.withLock { $0 = { done() } }
    }
}

/// Sends finished scans to the account, picking up where it left off.
@MainActor @Observable
final class Sender {
    enum State: Equatable { case waiting, sending(Double), stuck(String) }
    private(set) var packages: [Package] = []
    private(set) var states: [String: State] = [:]
    /// Called when a scan has arrived.
    var arrived: (() async -> Void)?
    private var jobs: [String: Task<Void, Never>] = [:]

    func load() { packages = Package.all() }
    func add(_ p: Package) { packages.insert(p, at: 0) }

    /// Goes on with everything that had been started from this account.
    func resume(as user: Cloud.User) {
        for p in packages where p.home != nil && p.owner == user.email { send(p, as: user) }
    }
    func send(_ p: Package, as user: Cloud.User) {
        guard jobs[p.id] == nil else { return }
        states[p.id] = .sending(0)
        jobs[p.id] = Task {
            do {
                try await push(p, user)
                packages.removeAll { $0.id == p.id }
                states[p.id] = nil
                p.delete()
                await arrived?()
            } catch is CancellationError { states[p.id] = nil } catch { states[p.id] = .stuck(Service.words(error)) }
            jobs[p.id] = nil
        }
    }
    func delete(_ p: Package) {
        jobs[p.id]?.cancel()
        packages.removeAll { $0.id == p.id }
        p.delete()
        if let home = p.home { Task { try? await Service.cloud.delete(home) } }
    }

    private func push(_ p: Package, _ user: Cloud.User) async throws {
        var p = p
        // Started from another account, or gone from this one: begin again.
        if p.owner != user.email { p.home = nil }
        if p.home != nil {
            await Courier.shared.settle()
            do { _ = try await Service.cloud.open(p.home!) } catch let e as Cloud.Refused where e.status == 404 { p.home = nil }
        }
        if p.home == nil {
            let (home, _) = try await Service.cloud.create(name: p.name, device: Recorder.device, frames: p.frames, files: p.files)
            (p.home, p.owner) = (home.id, user.email)
            try p.save()
            if let i = packages.firstIndex(where: { $0.id == p.id }) { packages[i] = p }
        }
        let home = p.home!, all = Double(max(1, p.bytes))
        var failures = 0
        while true {
            let left = try await Service.cloud.missing(home)
            if left.isEmpty { break }
            let gone = p.bytes - left.reduce(0) { n, u in n + (p.files.first { $0.name == u.name }?.bytes ?? 0) }
            let tally = Tally()
            do {
                try await withThrowingTaskGroup(of: Void.self) { group in
                    var next = left.makeIterator()
                    func start() -> Bool {
                        guard let u = next.next() else { return false }
                        let file = p.folder.appending(path: u.name)
                        group.addTask { [id = p.id] in
                            try await Courier.shared.send(file, to: u.url) { n in
                                let sent = tally.set(u.name, n)
                                Task { @MainActor in if self.jobs[id] != nil { self.states[id] = .sending(min(1, Double(gone + sent) / all)) } }
                            }
                        }
                        return true
                    }
                    for _ in 0..<3 where !start() { break }
                    while try await group.next() != nil { _ = start() }
                }
                failures = 0
            } catch is CancellationError { throw CancellationError() } catch {
                failures += 1
                if failures > 4 { throw error }
                try await Task.sleep(for: .seconds(failures * 4))
            }
        }
        _ = try await Service.cloud.sent(home)
    }
    private final class Tally: Sendable {
        private let sent = Mutex<[String: Int]>([:])
        func set(_ name: String, _ n: Int) -> Int { sent.withLock { $0[name] = n; return $0.values.reduce(0, +) } }
    }
}
