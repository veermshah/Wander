import CoreVideo
import Metal
import MetalKit
import SwiftUI
import Synchronization
import WanderKit
import simd

/// Draws what the phone sees as raised dots.
final class Stage: NSObject, MTKViewDelegate, @unchecked Sendable {
    enum Mode { case scan, walk }
    static let most = 400_000

    let device: any MTLDevice
    let mode: Mode
    private let line: any MTLCommandQueue
    private let yuv, rgb, cloud, live, way: any MTLRenderPipelineState
    private let points: any MTLBuffer
    private var textures: CVMetalTextureCache?
    private var depths: [any MTLTexture] = []
    private var turn = 0
    private let start = CACurrentMediaTime()

    private struct State: @unchecked Sendable { var look: Look?; var count = 0; var way: [SIMD4<Float>] = [] }
    private let state = Mutex(State())
    private var taken = Set<Int64>()

    private struct Uniforms { var toCamera: simd_float4x4; var lens: SIMD4<Float>; var fit, screen: SIMD2<Float>; var now, size, dim, live: Float }

    init?(_ mode: Mode) {
        guard let device = MTLCreateSystemDefaultDevice(), let line = device.makeCommandQueue(), let library = try? device.makeLibrary(source: dotShaders, options: nil), let points = device.makeBuffer(length: Self.most * 16) else { return nil }
        func pipe(_ v: String, _ f: String, blend: Bool) throws -> any MTLRenderPipelineState {
            let d = MTLRenderPipelineDescriptor()
            (d.vertexFunction, d.fragmentFunction) = (library.makeFunction(name: v), library.makeFunction(name: f))
            let c = d.colorAttachments[0]!
            c.pixelFormat = .bgra8Unorm
            c.isBlendingEnabled = blend
            (c.sourceRGBBlendFactor, c.destinationRGBBlendFactor, c.sourceAlphaBlendFactor, c.destinationAlphaBlendFactor) = (.sourceAlpha, .oneMinusSourceAlpha, .one, .oneMinusSourceAlpha)
            return try device.makeRenderPipelineState(descriptor: d)
        }
        do {
            yuv = try pipe("pictureVertex", "pictureYuv", blend: false)
            rgb = try pipe("pictureVertex", "pictureRgb", blend: false)
            cloud = try pipe("cloudVertex", "dotFragment", blend: true)
            live = try pipe("liveVertex", "dotFragment", blend: true)
            way = try pipe("wayVertex", "dotFragment", blend: true)
        } catch { return nil }
        (self.device, self.line, self.points, self.mode) = (device, line, points, mode)
        CVMetalTextureCacheCreate(nil, nil, device, nil, &textures)
    }

    func show(_ look: Look) { state.withLock { $0.look = look } }
    func lead(_ way: [SIMD3<Float>]) {
        let w = way.map { SIMD4($0 + SIMD3(0, 0.02, 0), 0) }
        state.withLock { $0.way = w }
    }

    /// Adds dots where a kept picture saw something for the first time. Call from one queue only.
    func keep(_ look: Look) {
        let d = look.depth, now = Float(CACurrentMediaTime() - start)
        var n = state.withLock { $0.count }
        let to = points.contents().assumingMemoryBound(to: SIMD4<Float>.self)
        for j in stride(from: 2, to: d.h, by: 4) { for i in stride(from: 2, to: d.w, by: 4) where n < Self.most {
            let mm = d.mm[j * d.w + i]
            guard mm > 0, mm < 4500 else { continue }
            let p = look.pose.world(look.lens.point((Float(i) + 0.5) / Float(d.w), (Float(j) + 0.5) / Float(d.h), Float(mm) / 1000))
            let c = SIMD3<Int64>((p / 0.07).rounded(.down))
            if taken.insert((c.x & 0x1FFFFF) << 42 | (c.y & 0x1FFFFF) << 21 | c.z & 0x1FFFFF).inserted {
                to[n] = SIMD4(p, now + Float(j * 7 % 13) * 0.02)
                n += 1
            }
        } }
        state.withLock { [n] in $0.count = n }
    }

    func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {}
    func draw(in view: MTKView) {
        let s = state.withLock { $0 }
        guard let look = s.look, let pass = view.currentRenderPassDescriptor, let drawable = view.currentDrawable, let buffer = line.makeCommandBuffer(), let e = buffer.makeRenderCommandEncoder(descriptor: pass) else { return }
        let size = SIMD2(Float(view.drawableSize.width), Float(view.drawableSize.height)), l = look.lens
        // Fill the screen and let the sides of the picture run over.
        let screen = size.x / size.y, picture = l.h / l.w
        let fit = screen < picture ? SIMD2(picture / screen, 1) : SIMD2(1, screen / picture)
        var u = Uniforms(toCamera: look.pose.inverse, lens: SIMD4(l.fx / l.w, l.fy / l.h, l.cx / l.w, l.cy / l.h), fit: fit, screen: size, now: Float(CACurrentMediaTime() - start), size: 0.016, dim: 0.78, live: 0)
        e.setVertexBytes(&u, length: MemoryLayout<Uniforms>.stride, index: 0)
        e.setFragmentBytes(&u, length: MemoryLayout<Uniforms>.stride, index: 0)
        let depth = upload(look.depth)
        var held: [CVMetalTexture] = []
        if mode == .scan {
            if CVPixelBufferIsPlanar(look.image), let y = texture(look.image, 0, .r8Unorm), let c = texture(look.image, 1, .rg8Unorm) {
                held = [y, c]
                e.setRenderPipelineState(yuv)
                e.setFragmentTexture(CVMetalTextureGetTexture(y), index: 0)
                e.setFragmentTexture(CVMetalTextureGetTexture(c), index: 1)
                e.drawPrimitives(type: .triangleStrip, vertexStart: 0, vertexCount: 4)
            } else if let t = texture(look.image, 0, .bgra8Unorm) {
                held = [t]
                e.setRenderPipelineState(rgb)
                e.setFragmentTexture(CVMetalTextureGetTexture(t), index: 0)
                e.drawPrimitives(type: .triangleStrip, vertexStart: 0, vertexCount: 4)
            }
            if let depth, s.count > 0 {
                e.setRenderPipelineState(cloud)
                e.setVertexBuffer(points, offset: 0, index: 1)
                e.setVertexTexture(depth, index: 0)
                e.drawPrimitives(type: .point, vertexStart: 0, vertexCount: s.count)
            }
        } else if let depth {
            e.setRenderPipelineState(live)
            e.setVertexTexture(depth, index: 0)
            e.drawPrimitives(type: .point, vertexStart: 0, vertexCount: (depth.width / 3) * (depth.height / 3))
            if !s.way.isEmpty, let b = s.way.withUnsafeBytes({ device.makeBuffer(bytes: $0.baseAddress!, length: $0.count) }) {
                e.setRenderPipelineState(way)
                e.setVertexBuffer(b, offset: 0, index: 1)
                e.drawPrimitives(type: .point, vertexStart: 0, vertexCount: s.way.count)
            }
        }
        e.endEncoding()
        buffer.present(drawable)
        let keep = Kept(textures: held, image: look.image)
        buffer.addCompletedHandler { _ in _ = keep }
        buffer.commit()
    }
    private struct Kept: @unchecked Sendable { var textures: [CVMetalTexture]; var image: CVPixelBuffer }

    private func upload(_ d: Depth) -> (any MTLTexture)? {
        if depths.first.map({ $0.width != d.w || $0.height != d.h }) ?? true {
            let t = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .r16Uint, width: d.w, height: d.h, mipmapped: false)
            t.usage = .shaderRead
            t.storageMode = .shared
            depths = (0..<4).compactMap { _ in device.makeTexture(descriptor: t) }
        }
        guard depths.count == 4 else { return nil }
        turn = (turn + 1) % 4
        d.mm.withUnsafeBytes { depths[turn].replace(region: MTLRegionMake2D(0, 0, d.w, d.h), mipmapLevel: 0, withBytes: $0.baseAddress!, bytesPerRow: d.w * 2) }
        return depths[turn]
    }
    private func texture(_ image: CVPixelBuffer, _ plane: Int, _ format: MTLPixelFormat) -> CVMetalTexture? {
        guard let textures else { return nil }
        let planar = CVPixelBufferIsPlanar(image)
        var out: CVMetalTexture?
        CVMetalTextureCacheCreateTextureFromImage(nil, textures, image, nil, format, planar ? CVPixelBufferGetWidthOfPlane(image, plane) : CVPixelBufferGetWidth(image), planar ? CVPixelBufferGetHeightOfPlane(image, plane) : CVPixelBufferGetHeight(image), plane, &out)
        return out
    }
}

struct StageView: UIViewRepresentable {
    let stage: Stage
    func makeUIView(context: Context) -> MTKView {
        let v = MTKView(frame: .zero, device: stage.device)
        v.colorPixelFormat = .bgra8Unorm
        v.clearColor = MTLClearColor(red: 0.0431, green: 0.0353, blue: 0.0275, alpha: 1)
        v.preferredFramesPerSecond = 30
        v.delegate = stage
        v.isAccessibilityElement = false
        return v
    }
    func updateUIView(_ v: MTKView, context: Context) {}
}
