import SwiftUI
import PhotosUI
import Charts
import CoreImage
import UniformTypeIdentifiers
import ProcessCore

private let mono = Font.system(size: 11, weight: .medium, design: .monospaced)
private let label = Font.system(size: 12, weight: .semibold).width(.condensed)

struct RootView: View {
    @EnvironmentObject var state: AppState
    @State private var showControls = false

    var body: some View {
        ZStack {
            Color(white: 0.09).ignoresSafeArea()
            VStack(spacing: 0) {
                header
                if state.reviewing { ReviewView() } else { ViewfinderView() }
                if state.reviewing { reviewBar } else { cameraBar }
            }
        }
        .sheet(isPresented: $showControls) { ControlsView().presentationDetents([.medium, .large]) }
        .onAppear { state.camera.start() }
        .alert(state.notice ?? "", isPresented: Binding(get: { state.notice != nil }, set: { if !$0 { state.notice = nil } })) {
            Button("OK", role: .cancel) {}
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack {
                Text("PROCESS SIM").font(label).tracking(2)
                Spacer()
                if state.working { ProgressView().controlSize(.mini) }
                Text(state.reviewing ? "DEVELOPED" : state.camera.rawKind.uppercased()).font(mono).foregroundStyle(.secondary)
            }
            Text(state.recipeLine).font(mono).foregroundStyle(.secondary).lineLimit(2)
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
        .background(Color.black)
    }

    private var cameraBar: some View {
        HStack {
            SourcePicker()
            Spacer()
            Button { state.camera.capture() } label: {
                ZStack {
                    Circle().stroke(Color.white, lineWidth: 3).frame(width: 70, height: 70)
                    Circle().fill(state.camera.busy ? Color.gray : Color.white).frame(width: 58, height: 58)
                }
            }
            .disabled(state.camera.status != .running || state.camera.busy || state.process == nil)
            .accessibilityLabel("Expose frame")
            Spacer()
            barButton("slider.horizontal.3", "Process") { showControls = true }
        }
        .padding(.horizontal, 26).padding(.vertical, 14)
        .background(Color.black)
    }

    private var reviewBar: some View {
        VStack(spacing: 10) {
            Picker("View", selection: $state.negative) {
                Text("Print").tag(false)
                Text("Negative").tag(true)
            }
            .pickerStyle(.segmented)
            HStack {
                barButton("camera", "Camera") { state.finishReview() }
                Spacer()
                barButton("slider.horizontal.3", "Process") { showControls = true }
                Spacer()
                barButton("square.and.arrow.down", "Save") { state.save() }
            }
        }
        .padding(.horizontal, 26).padding(.vertical, 12)
        .background(Color.black)
    }

    private func barButton(_ symbol: String, _ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: 4) {
                Image(systemName: symbol).font(.system(size: 20))
                Text(title.uppercased()).font(.system(size: 9, weight: .semibold)).tracking(1)
            }
            .frame(width: 64, height: 48)
        }
        .tint(.white)
    }
}

/// Pick an existing photo or RAW file to expose the film with.
struct SourcePicker: View {
    @EnvironmentObject var state: AppState
    @State private var item: PhotosPickerItem?

    var body: some View {
        PhotosPicker(selection: $item, matching: .images) {
            VStack(spacing: 4) {
                Image(systemName: "photo.on.rectangle").font(.system(size: 20))
                Text("LIBRARY").font(.system(size: 9, weight: .semibold)).tracking(1)
            }
            .frame(width: 64, height: 48)
        }
        .tint(.white)
        .onChange(of: item) { _, new in
            guard let new else { return }
            let isRaw = new.supportedContentTypes.contains { $0.conforms(to: .rawImage) }
            Task {
                let data = try? await new.loadTransferable(type: Data.self)
                await MainActor.run {
                    item = nil
                    guard let data else { state.notice = "That photo could not be read."; return }
                    if isRaw, let img = Camera.sceneImage(rawData: data) { state.load(img, raw: true) }
                    else if let img = CIImage(data: data, options: [.applyOrientationProperty: true]) { state.load(img, raw: false) }
                    else { state.notice = "That photo could not be read." }
                }
            }
        }
    }
}

struct ViewfinderView: View {
    @EnvironmentObject var state: AppState

    var body: some View {
        ZStack {
            Color.black
            switch state.camera.status {
            case .denied:
                message("Camera access is off. Turn it on in Settings, or pick a photo from the library.")
            case .unavailable:
                message("No camera on this device. Pick a photo from the library.")
            default:
                MetalView(device: state.renderer?.device, continuous: true, token: 0) { state.drawViewfinder($0) }
                    .aspectRatio(3.0 / 4.0, contentMode: .fit)
                    .overlay(alignment: .bottomLeading) {
                        Text("VIEWFINDER · TONE AND GRAIN ONLY").font(mono).foregroundStyle(.white.opacity(0.7)).padding(8)
                    }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func message(_ text: String) -> some View {
        Text(text).font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center).padding(32)
    }
}

struct ReviewView: View {
    @EnvironmentObject var state: AppState
    @State private var zoomStart = 1.0
    @State private var centreStart = CGPoint(x: 0.5, y: 0.5)
    @State private var dragging = false

    var body: some View {
        GeometryReader { geo in
            let aspect = state.renderer?.aspect ?? 0.75
            let size = fitted(aspect, in: geo.size)
            ZStack {
                Color.black
                MetalView(device: state.renderer?.device, continuous: false, token: state.redraw) { state.drawReview($0) }
                    .frame(width: size.width, height: size.height)
                    .gesture(
                        MagnificationGesture()
                            .onChanged { v in state.zoom = min(max(zoomStart * v, 1), 40); clamp() }
                            .onEnded { _ in zoomStart = state.zoom }
                            .simultaneously(with: DragGesture()
                                .onChanged { v in
                                    if !dragging { dragging = true; centreStart = state.centre }
                                    state.centre = CGPoint(x: centreStart.x - v.translation.width / size.width / state.zoom,
                                                           y: centreStart.y - v.translation.height / size.height / state.zoom)
                                    clamp()
                                }
                                .onEnded { _ in dragging = false })
                    )
                    .onTapGesture(count: 2) {
                        state.zoom = state.zoom > 1.5 ? 1 : 8; zoomStart = state.zoom; clamp()
                    }
                    .overlay(alignment: .bottomLeading) { scale.padding(8) }
            }
        }
    }

    private var scale: some View {
        Group {
            if let p = state.process, let r = state.renderer {
                let um = (r.aspect >= 1 ? p.format.widthMM : p.format.widthMM * r.aspect) * 1000 / (Double(UIScreen.main.nativeBounds.width) * state.zoom)
                Text(String(format: state.zoom > 1.01 ? "%.1f× · %.1f µm/px" : "%2$.0f µm/px", state.zoom, um))
                    .font(mono).foregroundStyle(.white.opacity(0.7))
            }
        }
    }

    private func fitted(_ aspect: Double, in s: CGSize) -> CGSize {
        var w = s.width, h = w / aspect
        if h > s.height { h = s.height; w = h * aspect }
        return CGSize(width: max(w, 1), height: max(h, 1))
    }
    private func clamp() {
        let m = 0.5 / state.zoom
        state.centre = CGPoint(x: min(max(state.centre.x, m), 1 - m), y: min(max(state.centre.y, m), 1 - m))
    }
}

struct ControlsView: View {
    @EnvironmentObject var state: AppState
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section("Film") {
                    Picker("Stock", selection: $state.recipe.stock) { ForEach(Stock.all) { Text($0.name).tag($0.id) } }
                    Picker("Format", selection: $state.recipe.format) { ForEach(FilmFormat.all) { Text($0.name).tag($0.id) } }
                    Stepper(value: $state.recipe.eiThirds, in: -9...9) {
                        row("Exposed at", "EI " + Format.ei(Stock.named(state.recipe.stock).box * pow(2, Double(state.recipe.eiThirds) / 3)))
                    }
                    slider("Shutter", $state.recipe.shutterStops, -10...8, 1, Format.shutter(state.recipe.shutterStops))
                    note(Stock.named(state.recipe.stock).note)
                }
                Section("Chemistry") {
                    Picker("Developer", selection: developerBinding) { ForEach(Developer.all) { Text($0.name).tag($0.id) } }
                    Picker("Dilution", selection: $state.recipe.dilution) {
                        let d = Developer.named(state.recipe.developer).dilutions
                        ForEach(d.indices, id: \.self) { Text(d[$0].label).tag($0) }
                    }
                    slider("Temperature", $state.recipe.celsius, 16...27, 0.5, Format.one(state.recipe.celsius) + " °C")
                    Picker("Agitation", selection: $state.recipe.agitation) { ForEach(Agitation.all) { Text($0.name).tag($0.id) } }
                    Toggle("Hold normal contrast", isOn: $state.recipe.holdNormal)
                    if !state.recipe.holdNormal {
                        slider("Time", $state.recipe.minutes, 1...90, 0.25, Format.time(state.recipe.minutes))
                    }
                    note(Developer.named(state.recipe.developer).note)
                    Text(Developer.named(state.recipe.developer).formula).font(mono).foregroundStyle(.secondary)
                }
                Section("Lens") {
                    Picker("Design", selection: $state.recipe.lens) { ForEach(LensDesign.all) { Text($0.name).tag($0.id) } }
                    if state.recipe.lens != "none" {
                        slider("Stopped down", $state.recipe.stopsDown, 0...5, 0.5, Format.one(state.recipe.stopsDown) + " stop")
                    }
                    Picker("Filter", selection: $state.recipe.filter) { ForEach(ContrastFilter.all) { Text($0.name).tag($0.id) } }
                    note(LensDesign.named(state.recipe.lens).note)
                }
                Section("Print") {
                    slider("Paper grade", $state.recipe.grade, 0...5, 0.5, Format.one(state.recipe.grade))
                    slider("Exposure", $state.recipe.printStops, -2...2, 0.05, Format.stops(state.recipe.printStops) + " stop")
                    Picker("Paper", selection: $state.recipe.paper) { ForEach(Paper.all) { Text($0.name).tag($0.id) } }
                }
                if let p = state.process { BenchSection(process: p) }
            }
            .navigationTitle("Process")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }

    /// Changing developer resets the dilution, since each developer has its own list.
    private var developerBinding: Binding<String> {
        Binding(get: { state.recipe.developer }, set: { v in
            var r = state.recipe; r.developer = v; r.dilution = 0; state.recipe = r
        })
    }

    private func row(_ title: String, _ value: String) -> some View {
        HStack { Text(title); Spacer(); Text(value).font(mono).foregroundStyle(.secondary) }
    }
    private func slider(_ title: String, _ value: Binding<Double>, _ range: ClosedRange<Double>, _ step: Double, _ shown: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            row(title, shown)
            Slider(value: value, in: range, step: step).accessibilityLabel(title)
        }
    }
    private func note(_ text: String) -> some View {
        Text(text).font(.footnote).foregroundStyle(.secondary)
    }
}

/// What the simulation produced for the current settings.
struct BenchSection: View {
    let process: FilmProcess

    private struct Point: Identifiable { let id: Int; let logH, density: Double }

    var body: some View {
        let s = process.sensitometry, e = process.emulsion
        let pts = process.characteristicCurve().enumerated().map { Point(id: $0.offset, logH: $0.element.logH, density: $0.element.density) }
        Section("Result of this process") {
            Chart(pts) { LineMark(x: .value("log H", $0.logH), y: .value("Density", $0.density)) }
                .chartYScale(domain: 0...3.2)
                .chartXAxisLabel("log exposure, lux·s")
                .chartYAxisLabel("density")
                .foregroundStyle(.red)
                .frame(height: 170)
            value("Average gradient", Format.two(s.gradient))
            value("Time for normal gradient", process.normal.reached ? Format.time(process.normal.seconds / 60) : "not reached")
            value("Speed reached", "ISO " + String(Int(s.iso.rounded())))
            value("Fog", Format.two(s.fog))
            value("RMS granularity", String(Int(process.rmsGranularity.rounded())))
            value("Reciprocity loss", process.reciprocityLossStops < 0.05 ? "none" : String(format: "−%.1f stop", process.reciprocityLossStops))
            value("Filter factor", process.spectral.filterFactorStops < 0.05 ? "none" : String(format: "+%.1f stop", process.spectral.filterFactorStops))
            Text(String(format: "%@ crystals, median %.2f µm · %.0f per µm² · %.1f g Ag/m² · absorption × quantum efficiency %.3f, fitted to ISO %.0f",
                        process.stock.tab > 0 ? "Tabular" : "3-D", e.d0, e.n, process.stock.coat, e.aw, process.stock.iso))
                .font(mono).foregroundStyle(.secondary)
        }
    }

    private func value(_ title: String, _ v: String) -> some View {
        HStack { Text(title); Spacer(); Text(v).font(mono).foregroundStyle(.secondary) }
    }
}
