import SwiftUI
import Combine
import CoreImage
import Metal
import MetalKit
import ProcessCore

/// The latest viewfinder frame, handed from the capture queue to the draw call.
final class FrameBox {
    private let lock = NSLock()
    private var texture: MTLTexture?
    func set(_ t: MTLTexture) { lock.lock(); texture = t; lock.unlock() }
    func get() -> MTLTexture? { lock.lock(); defer { lock.unlock() }; return texture }
}

/// App state. Used from the main thread only.
final class AppState: ObservableObject {
    @Published var recipe: Recipe { didSet { if recipe != oldValue { persist(); resolve() } } }
    @Published private(set) var process: FilmProcess?
    @Published private(set) var working = false
    @Published var reviewing = false
    @Published var negative = false { didSet { redraw &+= 1 } }
    @Published var zoom = 1.0 { didSet { redraw &+= 1 } }
    @Published var centre = CGPoint(x: 0.5, y: 0.5) { didSet { redraw &+= 1 } }
    @Published private(set) var redraw = 0
    @Published var notice: String?

    let renderer = Renderer()
    let camera: Camera
    let frames = FrameBox()
    private var sourceIsRaw = true
    private var task: Task<Void, Never>?
    private var developedFor: Recipe?
    private var frameSeed: Float = 0
    private var cameraChanges: AnyCancellable?
    private static let key = "recipe.v1"

    init() {
        if let d = UserDefaults.standard.data(forKey: AppState.key), let r = try? JSONDecoder().decode(Recipe.self, from: d) { recipe = r } else { recipe = Recipe() }
        camera = Camera(device: renderer?.device)
        cameraChanges = camera.objectWillChange.sink { [weak self] _ in self?.objectWillChange.send() }
        camera.onFrame = { [frames] t in frames.set(t) }
        camera.onCapture = { [weak self] image, raw in self?.load(image, raw: raw) }
        resolve()
    }

    private func persist() { if let d = try? JSONEncoder().encode(recipe) { UserDefaults.standard.set(d, forKey: AppState.key) } }

    /// Settings that change the negative. Print settings do not need a new development.
    private func negativeKey(_ r: Recipe) -> Recipe {
        var k = r; k.paper = ""; k.grade = 0; k.printStops = 0
        if k.holdNormal { k.minutes = 0 }
        return k
    }

    /// Rebuild the process for the current recipe off the main thread, then redevelop if the negative changed.
    func resolve() {
        task?.cancel()
        working = true
        var r = recipe
        r.headroom = (reviewing && !sourceIsRaw) ? 1.5 : 0
        task = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 120_000_000)
            if Task.isCancelled { return }
            let result = await Task.detached(priority: .userInitiated) { () -> (FilmProcess, [Float]) in
                let p = FilmProcess(r)
                return (p, p.toneCurve())
            }.value
            if Task.isCancelled { return }
            await MainActor.run { self?.apply(result.0, tone: result.1) }
        }
    }

    private func apply(_ p: FilmProcess, tone: [Float]) {
        process = p
        working = false
        guard let renderer else { return }
        renderer.setTone(tone)
        if reviewing, renderer.hasImage {
            let k = negativeKey(p.recipe)
            if developedFor != k { renderer.develop(p); developedFor = k }
        }
        redraw &+= 1
    }

    func load(_ image: CIImage, raw: Bool) {
        guard let renderer else { return }
        sourceIsRaw = raw
        renderer.setSource(image)
        guard renderer.hasImage else { notice = "That image could not be loaded."; return }
        developedFor = nil
        zoom = 1; centre = CGPoint(x: 0.5, y: 0.5); negative = false
        reviewing = true
        camera.stop()
        resolve()
    }

    func finishReview() {
        reviewing = false
        camera.start()
        resolve()
    }

    func save() {
        guard let renderer, let process, let cg = renderer.export(process, negative: negative) else { notice = "Nothing to save yet."; return }
        UIImageWriteToSavedPhotosAlbum(UIImage(cgImage: cg), nil, nil, nil)
        notice = "Saved to Photos."
    }

    // MARK: drawing

    func drawReview(_ view: MTKViewProxy) {
        guard let renderer, let process else { return }
        renderer.draw(in: view.view, process: process, negative: negative, centre: centre, zoom: zoom)
    }
    func drawViewfinder(_ view: MTKViewProxy) {
        guard let renderer, let process, let frame = frames.get() else { return }
        frameSeed += 7.3
        renderer.drawPreview(in: view.view, frame: frame, process: process, seed: frameSeed)
    }

    /// One line describing the process, as it would be written on a negative sleeve.
    var recipeLine: String {
        guard let p = process else { return "Preparing emulsion…" }
        let dv = p.simulation.developer, di = min(max(recipe.dilution, 0), dv.dilutions.count - 1)
        return "\(p.stock.name) · \(dv.name) \(dv.dilutions[di].label) · \(Format.time(p.minutes)) @ \(Format.one(recipe.celsius)) °C · EI \(Format.ei(p.exposureIndex))"
    }
}

enum Format {
    static func time(_ minutes: Double) -> String { let s = Int((minutes * 60).rounded()); return "\(s / 60):" + String(format: "%02d", s % 60) }
    static func one(_ v: Double) -> String { String(format: "%.1f", v) }
    static func two(_ v: Double) -> String { String(format: "%.2f", v) }
    static func ei(_ v: Double) -> String {
        let std: [Double] = [3, 4, 5, 6, 8, 10, 12, 16, 20, 25, 32, 40, 50, 64, 80, 100, 125, 160, 200, 250, 320, 400, 500, 640, 800, 1000, 1250, 1600, 2000, 2500, 3200, 4000, 5000, 6400, 8000, 10000, 12800, 16000, 20000, 25600]
        let n = std.min(by: { abs(log($0 / v)) < abs(log($1 / v)) }) ?? v
        return String(Int(n))
    }
    static func shutter(_ stops: Double) -> String {
        let t = pow(2, stops)
        return t < 0.7 ? "1/\(Int((1 / t).rounded())) s" : "\(Int(t.rounded())) s"
    }
    static func stops(_ v: Double) -> String { v == 0 ? "0" : String(format: "%+.2f", v) }
}
