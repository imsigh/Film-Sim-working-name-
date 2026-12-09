import Foundation

/// The user's settings. Everything else is derived.
public struct Recipe: Codable, Equatable, Sendable {
    public var stock = "trix"
    public var format = "135"
    public var eiThirds = 0                 // exposure index, thirds of a stop from box speed
    public var shutterStops = -7.0          // log2 of the simulated shutter time in seconds
    public var developer = "d76"
    public var dilution = 1
    public var celsius = 20.0
    public var agitation = "a60"
    public var litres = 0.3
    public var minutes = 9.5
    public var holdNormal = true            // time follows chemistry to keep normal contrast
    public var lens = "none"
    public var stopsDown = 2.0
    public var filter = "y8"
    public var paper = "n"
    public var grade = 2.0
    public var printStops = 0.0
    public var headroom = 0.0               // stops restored above white for display-referred sources
    public init() {}
}

public struct LensState: Sendable {
    public let design: LensDesign
    public let vignette, glow, field, flare, ca, distortion, fNumber: Double
    public init(_ l: LensDesign, stopsDown n: Double) {
        design = l
        let nat = pow(21.6 / l.f, 2)                       // cos^4 falloff as tan^2 of the half field angle
        vignette = l.id == "none" ? 0 : nat + max(l.vw - nat, 0) * exp(-n)
        glow = l.glow * exp(-1.1 * n); field = l.field * exp(-0.5 * n)
        flare = l.flare; ca = l.ca; distortion = l.dist
        fNumber = l.fmax * pow(2, n / 2)
    }
}

public struct SpectralResponse: Sendable {
    /// Weights on linear sRGB red, green, blue. They sum to 1: exposure is compensated for the filter factor,
    /// as a through-the-lens meter would.
    public let weights: [Double]
    public let filterFactorStops: Double
    /// (nm, film sensitivity, filter transmission) rows for plotting.
    public let rows: [(nm: Double, film: Double, filter: Double)]

    public init(stock: Stock, filter: ContrastFilter) {
        var w = [0.0, 0.0, 0.0], sum = 0.0, sumNo = 0.0
        var r: [(Double, Double, Double)] = []
        func sig(_ x: Double) -> Double { 1 / (1 + exp(-x)) }
        var l = 400.0
        while l <= 700 {
            // The RGB photo is expanded to a coarse spectrum with three smooth bands.
            let s = stock.sp.sensitivity(l), t = max(filter.transmission(l), 0.002), a = sig((l - 490) / 12), b = sig((l - 585) / 12)
            w[0] += b * s * t; w[1] += (a - b) * s * t; w[2] += (1 - a) * s * t
            sum += s * t; sumNo += s; r.append((l, s, t))
            l += 10
        }
        weights = w.map { $0 / sum }
        filterFactorStops = log2(sumNo / sum)
        rows = r
    }
}

/// A recipe resolved into a simulation plus the numbers the camera, the renderer and the bench need.
public final class FilmProcess: @unchecked Sendable {
    public let recipe: Recipe
    public let stock: Stock
    public let emulsion: Emulsion
    public let simulation: Simulation
    public let normal: NormalTime
    public let minutes: Double
    public let lens: LensState
    public let spectral: SpectralResponse
    public let paper: Paper
    public let format: FilmFormat
    /// Latent atoms on a 1 um^2 crystal per unit of relative scene exposure (metered mid grey = 0.18).
    public let q: Double
    /// Reciprocity efficiency at mid grey, and the mid-grey exposure coordinate after it.
    public let eta, xMid: Double
    /// Printing density of the metered mid grey: the print is exposed so this lands at 18% reflectance.
    public let anchor: Double
    public let sensitometry: Sensitometry
    public let exposureIndex: Double

    private static var normalCache: [String: NormalTime] = [:]
    private static let lock = NSLock()

    public init(_ r: Recipe) {
        recipe = r
        stock = Stock.named(r.stock)
        emulsion = Emulsion.of(stock)
        let dv = Developer.named(r.developer), ag = Agitation.named(r.agitation)
        let di = min(max(r.dilution, 0), dv.dilutions.count - 1)
        let key = [stock.id, dv.id, String(di), ag.id, String(r.celsius), String(r.litres)].joined(separator: "|")
        FilmProcess.lock.lock(); var nt = FilmProcess.normalCache[key]; FilmProcess.lock.unlock()
        if nt == nil {
            nt = Simulation.normalTime(emulsion: emulsion, developer: dv, dilution: di, agitation: ag, celsius: r.celsius, litres: r.litres)
            FilmProcess.lock.lock(); FilmProcess.normalCache[key] = nt; FilmProcess.lock.unlock()
        }
        normal = nt!
        minutes = r.holdNormal ? min(max(normal.seconds / 60, 1), 120) : r.minutes
        simulation = Simulation(emulsion: emulsion, developer: dv, dilution: di, agitation: ag, seconds: minutes * 60, celsius: r.celsius, litres: r.litres)
        lens = LensState(LensDesign.named(r.lens), stopsDown: r.stopsDown)
        spectral = SpectralResponse(stock: stock, filter: ContrastFilter.named(r.filter))
        paper = Paper.named(r.paper)
        format = FilmFormat.named(r.format)
        exposureIndex = stock.box * pow(2, Double(r.eiThirds) / 3)
        q = 10 / exposureIndex * K.phot * emulsion.aw / 0.18
        let mMid = q * 0.18
        eta = FilmProcess.reciprocity(mMid, emulsion, shutterStops: r.shutterStops)
        xMid = log10(mMid * eta)
        anchor = simulation.curve(xMid)
        sensitometry = simulation.sensitometry()
    }

    /// Low-intensity reciprocity: a lone silver atom on a crystal decays after tauR unless the next photon arrives first.
    static func reciprocity(_ m1: Double, _ e: Emulsion, shutterStops: Double) -> Double {
        1 - exp(-(m1 * e.aMed + 2) * e.stock.tauR / pow(2, shutterStops))
    }

    /// Exposure coordinate for a relative scene exposure (mid grey = 0.18).
    public func x(relativeExposure h: Double) -> Double {
        let m1 = q * max(h, 1e-9)
        return log10(m1 * FilmProcess.reciprocity(m1, emulsion, shutterStops: recipe.shutterStops))
    }

    /// Print reflectance (0...1, linear, paper white = 1) against log10 relative exposure over [lo, hi].
    /// The live viewfinder uses this as a tone curve: large-area response, no local chemistry.
    public func toneCurve(samples n: Int = 256, lo: Double = -4, hi: Double = 1.5) -> [Float] {
        (0..<n).map { i in
            let lh = lo + (hi - lo) * Double(i) / Double(n - 1)
            let d = simulation.curve(x(relativeExposure: pow(10, lh)))
            let dp = paper.printDensity(negative: d, anchor: anchor, grade: recipe.grade, exposureStops: recipe.printStops)
            return Float(pow(10, -dp))
        }
    }

    /// Characteristic curve as (log10 H in lux-seconds, printing density).
    public func characteristicCurve(samples n: Int = 49) -> [(logH: Double, density: Double)] {
        let off = log10(K.phot * emulsion.aw), start = log10(0.8 / stock.iso) - 1.2
        return (0..<n).map { i in
            let lh = start + 4.8 * Double(i) / Double(n - 1)
            return (lh, simulation.curve(lh + off))
        }
    }

    /// Diffuse RMS granularity x1000 at density 1.0 through a 48 um aperture, from the developed-crystal statistics.
    public var rmsGranularity: Double {
        let x1 = log10(0.8 / stock.iso * K.phot * emulsion.aw) + 1.6
        let a = simulation.density(x: x1, dose: 1, fogDose: 0).grainArea
        return 1000 * (0.434 * a / 1810).squareRoot()
    }
    public var reciprocityLossStops: Double { -log2(eta) }
    /// Smallest grain correlation length the renderer draws, um.
    public var grainCell: Double { 4 * (emulsion.aMed * emulsion.phi).squareRoot() }
}
