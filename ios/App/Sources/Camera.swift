import AVFoundation
import CoreImage
import Metal
import CoreVideo

/// Capture: a video feed for the viewfinder and RAW stills for the film.
final class Camera: NSObject, ObservableObject {
    enum Status: Equatable { case idle, running, denied, unavailable }
    @Published var status: Status = .idle
    @Published var rawKind = "—"
    @Published var busy = false

    /// Called on the main thread with a scene-referred image and whether it came from RAW.
    var onCapture: ((CIImage, Bool) -> Void)?
    /// Called on the capture queue for every viewfinder frame.
    var onFrame: ((MTLTexture) -> Void)?

    private let session = AVCaptureSession()
    private let photoOutput = AVCapturePhotoOutput()
    private let videoOutput = AVCaptureVideoDataOutput()
    private let queue = DispatchQueue(label: "camera.session")
    private let frameQueue = DispatchQueue(label: "camera.frames")
    private var textureCache: CVMetalTextureCache?
    private var configured = false
    private var liveTexture: CVMetalTexture?     // keeps the current frame's buffer alive while it is drawn

    init(device: MTLDevice?) {
        super.init()
        if let device { CVMetalTextureCacheCreate(kCFAllocatorDefault, nil, device, nil, &textureCache) }
    }

    func start() {
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized: run()
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { ok in
                DispatchQueue.main.async { if ok { self.run() } else { self.status = .denied } }
            }
        default: status = .denied
        }
    }

    func stop() { queue.async { if self.session.isRunning { self.session.stopRunning() } } }

    private func run() {
        queue.async {
            if !self.configured { self.configure() }
            guard self.configured else { return }
            if !self.session.isRunning { self.session.startRunning() }
            DispatchQueue.main.async { self.status = .running }
        }
    }

    private func configure() {
        guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back),
              let input = try? AVCaptureDeviceInput(device: device) else {
            DispatchQueue.main.async { self.status = .unavailable }
            return
        }
        session.beginConfiguration()
        session.sessionPreset = .photo
        if session.canAddInput(input) { session.addInput(input) }
        if session.canAddOutput(photoOutput) { session.addOutput(photoOutput) }
        photoOutput.maxPhotoQualityPrioritization = .quality
        // ProRAW is cleaner than single-frame Bayer RAW; sensor noise would otherwise be developed as if it were scene detail.
        if photoOutput.isAppleProRAWSupported { photoOutput.isAppleProRAWEnabled = true }
        videoOutput.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
        videoOutput.alwaysDiscardsLateVideoFrames = true
        videoOutput.setSampleBufferDelegate(self, queue: frameQueue)
        if session.canAddOutput(videoOutput) { session.addOutput(videoOutput) }
        for output in [photoOutput, videoOutput] as [AVCaptureOutput] {
            if let c = output.connection(with: .video), c.isVideoRotationAngleSupported(90) { c.videoRotationAngle = 90 }
        }
        session.commitConfiguration()
        configured = true
        let kind = rawFormat().map { AVCapturePhotoOutput.isAppleProRAWPixelFormat($0) ? "ProRAW" : "Bayer RAW" } ?? "no RAW"
        DispatchQueue.main.async { self.rawKind = kind }
    }

    private func rawFormat() -> OSType? {
        let types = photoOutput.availableRawPhotoPixelFormatTypes
        return types.first(where: { AVCapturePhotoOutput.isAppleProRAWPixelFormat($0) })
            ?? types.first(where: { AVCapturePhotoOutput.isBayerRAWPixelFormat($0) })
    }

    func capture() {
        guard status == .running, !busy else { return }
        busy = true
        queue.async {
            let settings: AVCapturePhotoSettings
            if let raw = self.rawFormat() {
                settings = AVCapturePhotoSettings(rawPixelFormatType: raw)
            } else {
                settings = AVCapturePhotoSettings(format: [AVVideoCodecKey: AVVideoCodecType.hevc])
            }
            settings.photoQualityPrioritization = .quality
            self.photoOutput.capturePhoto(with: settings, delegate: self)
        }
    }

    /// Decode RAW data to a linear, scene-referred image: no tone curve, no local tone mapping, no gamut mapping.
    static func sceneImage(rawData: Data) -> CIImage? {
        guard let f = CIRAWFilter(imageData: rawData, identifierHint: "com.adobe.raw-image") else { return nil }
        f.boostAmount = 0
        f.isGamutMappingEnabled = false
        f.localToneMapAmount = 0
        f.sharpnessAmount = 0
        f.extendedDynamicRangeAmount = 2
        return f.outputImage
    }
}

extension Camera: AVCapturePhotoCaptureDelegate {
    func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
        var image: CIImage?
        var raw = false
        if error == nil, let data = photo.fileDataRepresentation() {
            if photo.isRawPhoto, let img = Camera.sceneImage(rawData: data) { image = img; raw = true }
            else { image = CIImage(data: data, options: [.applyOrientationProperty: true]) }
        }
        DispatchQueue.main.async {
            self.busy = false
            if let image { self.onCapture?(image, raw) }
        }
    }
}

extension Camera: AVCaptureVideoDataOutputSampleBufferDelegate {
    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        guard let cache = textureCache, let buffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        var cvTexture: CVMetalTexture?
        // sRGB view of the frame, so the shader samples linear light.
        CVMetalTextureCacheCreateTextureFromImage(kCFAllocatorDefault, cache, buffer, nil, .bgra8Unorm_srgb,
                                                  CVPixelBufferGetWidth(buffer), CVPixelBufferGetHeight(buffer), 0, &cvTexture)
        if let cvTexture, let texture = CVMetalTextureGetTexture(cvTexture) { liveTexture = cvTexture; onFrame?(texture) }
    }
}
