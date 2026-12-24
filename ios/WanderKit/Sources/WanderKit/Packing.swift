import Compression
import Foundation

/// How a scan is stored and sent. The same format is described in docs/scan-format.md and read by the builder.
public struct ScanFile: Codable, Sendable {
    public struct Frame: Codable, Sendable {
        public var t: Double
        public var image, depth: String
        public var w, h, fx, fy, cx, cy: Float
        /// Column by column, camera to world, ARKit's way round.
        public var pose: [Float]
        public var alt: Double?
        public init(t: Double, image: String, depth: String, lens: Lens, pose: simd_float4x4, alt: Double?) {
            (self.t, self.image, self.depth, self.alt) = (t, image, depth, alt)
            (w, h, fx, fy, cx, cy) = (lens.w, lens.h, lens.fx, lens.fy, lens.cx, lens.cy)
            self.pose = pose.list
        }
    }
    public struct Size: Codable, Sendable { public var w, h: Int }
    public struct Spot: Codable, Sendable, Equatable {
        public var name: String
        public var at: [Float]
        public init(name: String, at: SIMD3<Float>) { (self.name, self.at) = (name, [at.x, at.y, at.z]) }
    }
    public var version = 1
    public var name, device, createdAt: String
    public var depth: Size
    public var frames: [Frame]
    public var spots: [Spot]
    public init(name: String, device: String, createdAt: Date, depth: (w: Int, h: Int), frames: [Frame], spots: [Spot]) {
        (self.name, self.device, self.frames, self.spots) = (name, device, frames, spots)
        self.createdAt = createdAt.formatted(.iso8601)
        self.depth = Size(w: depth.w, h: depth.h)
    }
}

public extension simd_float4x4 {
    var list: [Float] { [columns.0, columns.1, columns.2, columns.3].flatMap { [$0.x, $0.y, $0.z, $0.w] } }
    init?(list v: [Float]) {
        guard v.count == 16 else { return nil }
        self.init(SIMD4(v[0], v[1], v[2], v[3]), SIMD4(v[4], v[5], v[6], v[7]), SIMD4(v[8], v[9], v[10], v[11]), SIMD4(v[12], v[13], v[14], v[15]))
    }
}
import simd

public enum Packed {
    /// Neighbouring depths are nearly the same, so their differences squeeze to about a third of the size.
    public static func depth(_ d: Depth) -> Data {
        var delta = [UInt16](repeating: 0, count: d.mm.count)
        var last: UInt16 = 0
        for (i, v) in d.mm.enumerated() { (delta[i], last) = ((v &- last).littleEndian, v) }
        return delta.withUnsafeBytes { raw in
            var out = [UInt8](repeating: 0, count: raw.count + 1024)
            let n = compression_encode_buffer(&out, out.count, raw.bindMemory(to: UInt8.self).baseAddress!, raw.count, nil, COMPRESSION_ZLIB)
            return Data(out[..<n])
        }
    }
    public static func depth(_ data: Data, w: Int, h: Int) -> Depth? {
        var delta = [UInt16](repeating: 0, count: w * h)
        let n = delta.withUnsafeMutableBytes { to in
            data.withUnsafeBytes { from in compression_decode_buffer(to.bindMemory(to: UInt8.self).baseAddress!, to.count, from.bindMemory(to: UInt8.self).baseAddress!, from.count, nil, COMPRESSION_ZLIB) }
        }
        guard n == w * h * 2 else { return nil }
        var last: UInt16 = 0
        for i in delta.indices { last &+= UInt16(littleEndian: delta[i]); delta[i] = last }
        return Depth(w: w, h: h, mm: delta)
    }
}

/// Writes pictures straight into archives of a size that is easy to send, so a scan never takes up its space twice.
public final class TarParts {
    public private(set) var files: [(name: String, bytes: Int)] = []
    private let folder: URL
    private let most: Int
    private var handle: FileHandle?
    private var size = 0

    public init(folder: URL, most: Int = 90_000_000) { (self.folder, self.most) = (folder, most) }

    public func add(_ entries: [(name: String, data: Data)]) throws {
        let need = entries.reduce(0) { $0 + 512 + ($1.data.count + 511) / 512 * 512 }
        if handle != nil, size + need + 1024 > most { try close() }
        if handle == nil {
            let url = folder.appending(path: String(format: "part-%03d.tar", files.count))
            FileManager.default.createFile(atPath: url.path, contents: nil, attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
            handle = try FileHandle(forWritingTo: url)
            files.append((url.lastPathComponent, 0))
            size = 0
        }
        var out = Data(capacity: need)
        for e in entries {
            out.append(Self.header(e.name, e.data.count))
            out.append(e.data)
            out.append(Data(count: (512 - e.data.count % 512) % 512))
        }
        try handle!.write(contentsOf: out)
        size += need
        files[files.count - 1].bytes = size
    }
    public func close() throws {
        guard let handle else { return }
        try handle.write(contentsOf: Data(count: 1024))
        try handle.close()
        files[files.count - 1].bytes = size + 1024
        self.handle = nil
    }

    static func header(_ name: String, _ bytes: Int) -> Data {
        var h = [UInt8](repeating: 0, count: 512)
        func put(_ s: String, _ at: Int) { for (i, c) in s.utf8.enumerated() { h[at + i] = c } }
        precondition(name.utf8.count < 100)
        put(name, 0)
        put("0000600\0", 100)
        put("0000000\0", 108)
        put("0000000\0", 116)
        put(String(format: "%011o\0", bytes), 124)
        put("00000000000\0", 136)
        put("        ", 148)
        put("0", 156)
        put("ustar\0" + "00", 257)
        put(String(format: "%06o\0 ", h.reduce(0) { $0 + Int($1) }), 148)
        return Data(h)
    }
}

/// Chooses which moments of a walk are worth keeping: something new in view, and the phone steady enough for a sharp picture.
public struct Picker {
    private var kept: simd_float4x4?
    private var keptAt = -Double.infinity
    private var last: (t: Double, pose: simd_float4x4)?
    /// How fast the picture is sliding, in radians a second.
    public private(set) var speed: Float = 0
    public init() {}

    public mutating func wants(_ pose: simd_float4x4, at t: Double) -> Bool {
        if let last, t > last.t {
            let dt = Float(t - last.t)
            let now = Self.angle(last.pose, pose) / dt + simd_distance(last.pose.spot, pose.spot) / dt / 2
            speed += (now - speed) * min(1, dt / 0.08)
        }
        last = (t, pose)
        guard let kept else { return speed < 0.8 && take(pose, t) }
        let moved = simd_distance(kept.spot, pose.spot), turned = Self.angle(kept, pose)
        guard t - keptAt > 0.2, moved > 0.22 || turned > 0.24 else { return false }
        // A blurred picture is better than a hole, but only once waiting has not helped.
        let far = max(moved / 0.22, turned / 0.24)
        return speed < 0.7 || (far > 1.7 && speed < 1.3) || far > 2.6 ? take(pose, t) : false
    }
    private mutating func take(_ pose: simd_float4x4, _ t: Double) -> Bool {
        (kept, keptAt) = (pose, t)
        return true
    }
    static func angle(_ a: simd_float4x4, _ b: simd_float4x4) -> Float {
        let r = a.turn.transpose * b.turn
        return acos(min(1, max(-1, (r.columns.0.x + r.columns.1.y + r.columns.2.z - 1) / 2)))
    }
}
