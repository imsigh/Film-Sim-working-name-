import Metal
import MetalKit
import CoreImage
import Accelerate
import ProcessCore

/// The GPU side of the simulation: exposure, time-stepped development across the frame, and the print.
final class Renderer {
    let device: MTLDevice
    private let queue: MTLCommandQueue
    private let ciContext: CIContext
    private var pScene, pFilm, pDevelop, pFinalView, pFinalExport, pPreview: MTLRenderPipelineState

    private var source: MTLTexture?          // linear scene image, rgba16Float
    private var exposure: MTLTexture?        // relative exposure on the film plane, r16Float with mips
    private var latent: MTLTexture?          // latent atoms per 1 um^2 crystal, r16Float with mips
    private var state: [MTLTexture] = []     // bath state, half resolution, ping-pong
    private var stateIndex = 0
    private var table: MTLTexture?
    private var tableKey = ""
    private var tone: MTLTexture?
    private(set) var aspect: Double = 1.5
    private(set) var hasImage = false
    private(set) var developed = false

    static let viewFormat: MTLPixelFormat = .bgra8Unorm
    /// Long side of the working buffer. 4032 covers a 12 MP frame.
    static let maxSide = 4032

    init?() {
        guard let dev = MTLCreateSystemDefaultDevice(), let q = dev.makeCommandQueue() else { return nil }
        device = dev; queue = q
        ciContext = CIContext(mtlDevice: dev, options: [.workingColorSpace: CGColorSpace(name: CGColorSpace.extendedLinearSRGB)!])
        do {
            let lib = try dev.makeLibrary(source: Shaders.source, options: nil)
            func make(_ fragment: String, _ format: MTLPixelFormat) throws -> MTLRenderPipelineState {
                let d = MTLRenderPipelineDescriptor()
                d.vertexFunction = lib.makeFunction(name: "vsFull")
                d.fragmentFunction = lib.makeFunction(name: fragment)
                d.colorAttachments[0].pixelFormat = format
                return try dev.makeRenderPipelineState(descriptor: d)
            }
            pScene = try make("fsScene", .r16Float)
            pFilm = try make("fsFilm", .r16Float)
            pDevelop = try make("fsDevelop", .rgba16Float)
            pFinalView = try make("fsFinal", Renderer.viewFormat)
            pFinalExport = try make("fsFinal", .rgba8Unorm)
            pPreview = try make("fsPreview", Renderer.viewFormat)
        } catch {
            print("Shader build failed: \(error)")
            return nil
        }
    }

    // MARK: textures

    private func target(_ format: MTLPixelFormat, _ w: Int, _ h: Int, mips: Bool) -> MTLTexture? {
        let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: format, width: w, height: h, mipmapped: mips)
        d.usage = [.renderTarget, .shaderRead, .shaderWrite]
        d.storageMode = .private
        return device.makeTexture(descriptor: d)
    }

    /// Load a scene-referred image. It is rendered to linear extended sRGB so highlights above white survive.
    func setSource(_ image: CIImage) {
        var img = image
        let e = img.extent
        let scale = min(1, Double(Renderer.maxSide) / Double(max(e.width, e.height)))
        if scale < 1 { img = img.transformed(by: CGAffineTransform(scaleX: scale, y: scale)) }
        img = img.transformed(by: CGAffineTransform(translationX: -img.extent.origin.x, y: -img.extent.origin.y))
        let w = max(Int(img.extent.width.rounded()), 8), h = max(Int(img.extent.height.rounded()), 8)
        guard let src = target(.rgba16Float, w, h, mips: false) else { return }
        let dest = CIRenderDestination(mtlTexture: src, commandBuffer: nil)
        dest.colorSpace = CGColorSpace(name: CGColorSpace.extendedLinearSRGB)
        dest.isFlipped = true
        do { _ = try ciContext.startTask(toRender: img, to: dest).waitUntilCompleted() } catch { print("Source render failed: \(error)"); return }
        source = src
        aspect = Double(w) / Double(h)
        exposure = target(.r16Float, w, h, mips: true)
        latent = target(.r16Float, w, h, mips: true)
        state = [target(.rgba16Float, max(w / 2, 4), max(h / 2, 4), mips: true), target(.rgba16Float, max(w / 2, 4), max(h / 2, 4), mips: true)].compactMap { $0 }
        hasImage = exposure != nil && latent != nil && state.count == 2
        developed = false
    }

    private func upload(table lut: ResponseLUT) {
        if tableKey == lut.key, table != nil { return }
        let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba16Float, width: K.lutW, height: K.lutH, mipmapped: false)
        d.usage = .shaderRead
        guard let t = device.makeTexture(descriptor: d) else { return }
        let half = Renderer.halfFloats(lut.data)
        half.withUnsafeBytes { t.replace(region: MTLRegionMake2D(0, 0, K.lutW, K.lutH), mipmapLevel: 0, withBytes: $0.baseAddress!, bytesPerRow: K.lutW * 8) }
        table = t; tableKey = lut.key
    }

    /// The viewfinder's tone curve for the current process.
    func setTone(_ curve: [Float]) {
        let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .r16Float, width: curve.count, height: 1, mipmapped: false)
        d.usage = .shaderRead
        guard let t = device.makeTexture(descriptor: d) else { return }
        let half = Renderer.halfFloats(curve)
        half.withUnsafeBytes { t.replace(region: MTLRegionMake2D(0, 0, curve.count, 1), mipmapLevel: 0, withBytes: $0.baseAddress!, bytesPerRow: curve.count * 2) }
        tone = t
    }

    /// 32-bit to 16-bit floats. Half-float textures filter on every device; 32-bit ones do not.
    private static func halfFloats(_ f: [Float]) -> [UInt16] {
        var src = f
        var out = [UInt16](repeating: 0, count: f.count)
        src.withUnsafeMutableBytes { s in
            out.withUnsafeMutableBytes { d in
                var sb = vImage_Buffer(data: s.baseAddress, height: 1, width: vImagePixelCount(f.count), rowBytes: f.count * 4)
                var db = vImage_Buffer(data: d.baseAddress, height: 1, width: vImagePixelCount(f.count), rowBytes: f.count * 2)
                _ = vImageConvert_PlanarFtoPlanar16F(&sb, &db, vImage_Flags(kvImageNoFlags))
            }
        }
        return out
    }

    // MARK: passes

    private func pass(_ cb: MTLCommandBuffer, to target: MTLTexture, _ pipeline: MTLRenderPipelineState, _ textures: [MTLTexture?], _ uniforms: [Float],
                      clear: MTLClearColor? = nil, draw: Bool = true) {
        let rp = MTLRenderPassDescriptor()
        rp.colorAttachments[0].texture = target
        rp.colorAttachments[0].loadAction = clear != nil ? .clear : .dontCare
        if let clear { rp.colorAttachments[0].clearColor = clear }
        rp.colorAttachments[0].storeAction = .store
        guard let enc = cb.makeRenderCommandEncoder(descriptor: rp) else { return }
        if draw { encode(enc, pipeline, textures, uniforms) }
        enc.endEncoding()
    }
    private func encode(_ enc: MTLRenderCommandEncoder, _ pipeline: MTLRenderPipelineState, _ textures: [MTLTexture?], _ uniforms: [Float]) {
        enc.setRenderPipelineState(pipeline)
        for (i, t) in textures.enumerated() { enc.setFragmentTexture(t, index: i) }
        uniforms.withUnsafeBytes { enc.setFragmentBytes($0.baseAddress!, length: $0.count, index: 0) }
        enc.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
    }
    private func mips(_ cb: MTLCommandBuffer, _ t: MTLTexture) {
        guard let b = cb.makeBlitCommandEncoder() else { return }
        b.generateMipmaps(for: t); b.endEncoding()
    }

    private func filmWidthMM(_ p: FilmProcess) -> Double { aspect >= 1 ? p.format.widthMM : p.format.widthMM * aspect }

    /// Expose the film and run the development across the frame. Call when the image or any non-print setting changes.
    func develop(_ p: FilmProcess) {
        guard hasImage, let source, let exposure, let latent, let cb = queue.makeCommandBuffer() else { return }
        let sim = p.simulation, w = sim.bath, st = p.stock, e = p.emulsion, ln = p.lens
        upload(table: sim.lut)
        guard let table else { return }
        let asp = Float(aspect), widthUm = filmWidthMM(p) * 1000
        let pxPerMM = Double(exposure.width) / filmWidthMM(p), dxChem = widthUm / Double(state[0].width)
        let wts = p.spectral.weights.map { Float($0) }

        pass(cb, to: exposure, pScene, [source],
             [wts[0], wts[1], wts[2], Float(ln.ca), Float(ln.distortion), Float(ln.vignette), Float(p.recipe.headroom), asp])
        mips(cb, exposure)
        pass(cb, to: latent, pFilm, [exposure],
             [asp, Float(ln.flare), Float(ln.glow), Float(log2(Double(exposure.width) / 1536 * 12) + 0.01), Float(ln.field),
              Float(st.hal), Float(max(log2(0.25 * pxPerMM), 0.5)), Float(st.sc), Float(p.q), Float(e.aMed),
              Float(st.tauR / pow(2, p.recipe.shutterStops)), 0])
        mips(cb, latent)

        // Fresh bath everywhere, then step through the whole development.
        pass(cb, to: state[0], pDevelop, [], [], clear: MTLClearColor(red: w.r0, green: w.br0, blue: 0, alpha: 0), draw: false)
        mips(cb, state[0])
        var cur = 0
        func lod(_ d: Double) -> Float { Float(max(log2(1.5 * d / dxChem), 0)) }
        for s in sim.steps {
            pass(cb, to: state[1 - cur], pDevelop, [latent, state[cur], table],
                 [Float(s.dt), Float(s.kappa), Float(s.kappaP), Float(s.s), Float(s.sP), Float(s.mix), lod(s.delta), lod(s.deltaP), s.rb, s.pb,
                  Float(w.r0), Float(w.pH), Float(w.br0), Float(w.beta), Float(w.ks), Float(w.k1), Float(w.pKa1), Float(w.n1), Float(w.k2), Float(w.pKa2),
                  Float(w.kbr), Float(w.kbrF), Float(sim.kT), Float(e.agConc)])
            cur = 1 - cur
            mips(cb, state[cur])
        }
        stateIndex = cur
        cb.commit()
        developed = true
    }

    private func finalUniforms(_ p: FilmProcess, negative: Bool, centre: CGPoint, zoom: Double, outputWidth: Int) -> [Float] {
        let sim = p.simulation, w = sim.bath, st = p.stock, widthUm = filmWidthMM(p) * 1000
        let c = p.paper.curve(grade: p.recipe.grade), b = p.paper.base, x = p.paper.exponent
        return [negative ? 1 : 0, Float(centre.x), Float(centre.y), Float(zoom), Float(widthUm), Float(widthUm / aspect),
                Float(st.dmax * w.cp), Float(st.tauf), Float(p.emulsion.phi * w.grainF), Float(w.stain), Float(min(w.solv, 2.5) * 0.12),
                Float(p.grainCell), Float(widthUm / (Double(outputWidth) * zoom)), Float(p.anchor), Float(c.slope), Float(c.mid),
                Float(p.recipe.printStops), Float(p.paper.dmax),
                Float(b[0]), Float(b[1]), Float(b[2]), Float(x[0]), Float(x[1]), Float(x[2])]
    }

    /// Draw the developed frame into a view.
    func draw(in view: MTKView, process p: FilmProcess, negative: Bool, centre: CGPoint, zoom: Double) {
        guard developed, let latent, let table, let rp = view.currentRenderPassDescriptor, let drawable = view.currentDrawable,
              let cb = queue.makeCommandBuffer(), let enc = cb.makeRenderCommandEncoder(descriptor: rp) else { return }
        encode(enc, pFinalView, [latent, state[stateIndex], table],
               finalUniforms(p, negative: negative, centre: centre, zoom: zoom, outputWidth: Int(view.drawableSize.width)))
        enc.endEncoding()
        cb.present(drawable); cb.commit()
    }

    /// Render the whole frame at working resolution and return it as an sRGB image.
    func export(_ p: FilmProcess, negative: Bool) -> CGImage? {
        guard developed, let latent, let table, let cb = queue.makeCommandBuffer() else { return nil }
        let w = latent.width, h = latent.height
        let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm, width: w, height: h, mipmapped: false)
        d.usage = [.renderTarget, .shaderRead]; d.storageMode = .shared
        guard let out = device.makeTexture(descriptor: d) else { return nil }
        pass(cb, to: out, pFinalExport, [latent, state[stateIndex], table],
             finalUniforms(p, negative: negative, centre: CGPoint(x: 0.5, y: 0.5), zoom: 1, outputWidth: w))
        cb.commit(); cb.waitUntilCompleted()
        var bytes = [UInt8](repeating: 0, count: w * h * 4)
        bytes.withUnsafeMutableBytes { out.getBytes($0.baseAddress!, bytesPerRow: w * 4, from: MTLRegionMake2D(0, 0, w, h), mipmapLevel: 0) }
        guard let provider = CGDataProvider(data: Data(bytes) as CFData) else { return nil }
        return CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4,
                       space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue),
                       provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
    }

    /// Draw a live camera frame through the viewfinder approximation.
    func drawPreview(in view: MTKView, frame: MTLTexture, process p: FilmProcess, seed: Float) {
        guard let tone, let rp = view.currentRenderPassDescriptor, let drawable = view.currentDrawable,
              let cb = queue.makeCommandBuffer(), let enc = cb.makeRenderCommandEncoder(descriptor: rp) else { return }
        let wts = p.spectral.weights.map { Float($0) }, b = p.paper.base, x = p.paper.exponent
        let asp = Double(frame.width) / Double(frame.height)
        let widthUm = (asp >= 1 ? p.format.widthMM : p.format.widthMM * asp) * 1000, um = widthUm / Double(frame.width)
        // Print-density noise for one viewfinder pixel, from the same granularity the full render uses.
        let sigma = p.rmsGranularity / 1000 * 42.5 / max(um, p.grainCell) * (6.09 / Paper.range(grade: p.recipe.grade)) * p.paper.dmax / 4
        encode(enc, pPreview, [frame, tone],
               [wts[0], wts[1], wts[2], Float(p.lens.vignette), Float(asp), -4, 1.5, Float(max(p.grainCell / um, 1)), Float(sigma), seed,
                Float(b[0]), Float(b[1]), Float(b[2]), Float(x[0]), Float(x[1]), Float(x[2])])
        enc.endEncoding()
        cb.present(drawable); cb.commit()
    }
}
