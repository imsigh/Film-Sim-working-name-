import SwiftUI
import MetalKit

/// Hands the MTKView to a draw closure.
struct MTKViewProxy { let view: MTKView }

/// A Metal-backed view. `continuous` redraws every frame (viewfinder); otherwise it redraws when `token` changes.
struct MetalView: UIViewRepresentable {
    let device: MTLDevice?
    let continuous: Bool
    let token: Int
    let draw: (MTKViewProxy) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(draw: draw) }

    func makeUIView(context: Context) -> MTKView {
        let v = MTKView(frame: .zero, device: device)
        v.colorPixelFormat = Renderer.viewFormat
        v.framebufferOnly = true
        v.isOpaque = true
        v.delegate = context.coordinator
        v.preferredFramesPerSecond = 30
        v.isPaused = !continuous
        v.enableSetNeedsDisplay = !continuous
        return v
    }

    func updateUIView(_ v: MTKView, context: Context) {
        context.coordinator.draw = draw
        if !continuous { v.setNeedsDisplay() }
    }

    final class Coordinator: NSObject, MTKViewDelegate {
        var draw: (MTKViewProxy) -> Void
        init(draw: @escaping (MTKViewProxy) -> Void) { self.draw = draw }
        func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) { if view.enableSetNeedsDisplay { view.setNeedsDisplay() } }
        func draw(in view: MTKView) { draw(MTKViewProxy(view: view)) }
    }
}
