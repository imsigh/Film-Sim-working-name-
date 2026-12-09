import Foundation

/// One class of crystal: diameter (um), projected area (um^2), volume (um^3), relative sensitivity.
struct CrystalClass { let d, a, v, q: Double }

/// A response table over (log10 mean latent atoms on a 1 um^2 crystal, development dose).
/// Channels: area-weighted developed fraction, mean developed-crystal area (um^2), silver-mass-weighted developed
/// fraction, 1. Stored as Float so the CPU and the GPU read the same numbers.
public struct ResponseLUT: Sendable {
    public let key: String
    public let data: [Float]

    @inline(__always) func at(_ x: Double, _ dose: Double) -> (fa: Double, area: Double, fm: Double) {
        let u = min(max((x - K.xMin) / (K.xMax - K.xMin), 0), 1) * Double(K.lutW - 1)
        let v = (min(max(dose, 0), K.aMax) / K.aMax).squareRoot() * Double(K.lutH - 1)
        let i = min(Int(u), K.lutW - 2), j = min(Int(v), K.lutH - 2)
        let fu = u - Double(i), fv = v - Double(j)
        let o00 = (j * K.lutW + i) * 4, o10 = o00 + 4, o01 = o00 + K.lutW * 4, o11 = o01 + 4
        return data.withUnsafeBufferPointer { p in
            func ch(_ c: Int) -> Double {
                let a = Double(p[o00 + c]), b = Double(p[o10 + c]), d = Double(p[o01 + c]), e = Double(p[o11 + c])
                return (a + (b - a) * fu) * (1 - fv) + (d + (e - d) * fu) * fv
            }
            return (ch(0), ch(1), ch(2))
        }
    }
    /// Mass-weighted developed fraction only; the hot path of the bath simulation.
    @inline(__always) func fm(_ x: Double, _ dose: Double) -> Double { at(x, dose).fm }
}

/// A stock turned into a population of silver halide crystals.
public final class Emulsion: @unchecked Sendable {
    public let stock: Stock
    public let d0: Double        // median crystal diameter, um
    public let n: Double         // crystals per um^2
    public let phi: Double       // covering gain of developed silver over the crystal's own shadow
    public let aMed: Double      // area of the median crystal, um^2
    public let agConc: Double    // mol silver per litre of swollen emulsion
    /// Absorption x quantum efficiency. The one fitted constant, pinned by `Simulation.calibrate`.
    public internal(set) var aw: Double = 0
    var calibrated = false
    let cls: [CrystalClass]
    let sumA, sumV: Double
    private let pois: [Double]   // probability of n latent atoms, per exposure column and crystal class
    private var luts: [String: ResponseLUT] = [:]
    private let lock = NSLock()

    private static var cache: [String: Emulsion] = [:]
    private static let cacheLock = NSLock()
    /// The calibrated emulsion for a stock. The first call for a stock takes a moment.
    public static func of(_ stock: Stock) -> Emulsion {
        cacheLock.lock(); defer { cacheLock.unlock() }
        if let e = cache[stock.id] { return e }
        let e = Emulsion(stock); Simulation.calibrate(e); cache[stock.id] = e
        return e
    }

    init(_ st: Stock) {
        stock = st
        let s = st.sg, aEff = pow(st.rms / 1000, 2) * 1810 / 0.434        // Siedentopf: sigma^2 = 0.434 D a / A
        let tabular = st.tab > 0
        let d: Double
        if tabular {
            let p0 = st.dmax * 6.47 * st.tab / (0.434 * 1.741 * st.coat)
            d = (aEff / (p0 * 0.785 * exp(6 * s * s))).squareRoot()
        } else {
            d = cbrt(aEff * 0.2246 * st.coat / (st.dmax * exp(8.5 * s * s)))
        }
        d0 = d
        var c: [CrystalClass] = []
        for z in K.zq { for zs in K.zs {
            let dd = d * exp(s * z), a = tabular ? 0.785 * dd * dd : dd * dd, v = tabular ? a * st.tab : 0.52 * dd * dd * dd
            c.append(CrystalClass(d: dd, a: a, v: v, q: exp(st.sq * zs)))
        } }
        cls = c
        sumA = c.reduce(0) { $0 + $1.a }; sumV = c.reduce(0) { $0 + $1.v }
        n = st.coat * 1.741 / (6.47 * sumV / Double(K.nq))
        phi = st.dmax / (0.434 * n * sumA / Double(K.nq))
        aMed = tabular ? 0.785 * d * d : d * d
        agConc = st.coat / 107.87 / (K.he * 1e-6) / 1000
        // Poisson table
        let stride = K.nMax + 1
        var p = [Double](repeating: 0, count: K.lutW * K.nq * stride)
        for i in 0..<K.lutW {
            let m1 = pow(10, K.xMin + (K.xMax - K.xMin) * Double(i) / Double(K.lutW - 1))
            for k in 0..<K.nq {
                let m = m1 * c[k].a * c[k].q, o = (i * K.nq + k) * stride
                var lp = -m, tail = 1 - exp(-m)
                for nn in 1..<K.nMax { lp += log(m) - log(Double(nn)); let pr = exp(lp); p[o + nn] = pr; tail -= pr }
                p[o + K.nMax] = max(tail, 0)
            }
        }
        pois = p
        // First estimate of absorption x quantum efficiency from the bare response table.
        let ref = build(rq: 1, etch: 0.3, key: "ref")
        func dOf(_ x: Double, _ a: Double) -> Double { st.dmax * ref.at(x, a).fa }
        func xAt(_ a: Double, _ dd: Double) -> Double {
            var lo = K.xMin, hi = K.xMax
            for _ in 0..<40 { let m = (lo + hi) / 2; if dOf(m, a) < dd { lo = m } else { hi = m } }
            return (lo + hi) / 2
        }
        var lo = 0.2, hi = K.aMax
        for _ in 0..<30 { let a = (lo + hi) / 2, x1 = xAt(a, 0.1); if (dOf(x1 + 1.5, a) - 0.1) / 1.5 < K.gRef { lo = a } else { hi = a } }
        aw = pow(10, xAt((lo + hi) / 2, 0.1)) / (K.phot * 0.8 / st.iso)
    }

    /// The response table for a developer's speck threshold `rq` and solvent etch.
    public func lut(rq: Double, etch: Double) -> ResponseLUT {
        let key = stock.id + "|" + String(rq) + "|" + String(format: "%.3f", etch)
        lock.lock(); defer { lock.unlock() }
        if let l = luts[key] { return l }
        let l = build(rq: rq, etch: etch, key: key); luts[key] = l
        return l
    }

    private func build(rq: Double, etch: Double, key: String) -> ResponseLUT {
        let stride = K.nMax + 1, r = stock.r * rq
        var out = [Float](repeating: 0, count: K.lutW * K.lutH * 4)
        var g = [Double](repeating: 0, count: K.nq * stride)
        var tind = [Double](repeating: 0, count: stride)
        // Induction dose for a speck of n atoms. Specks below the developer's threshold start much later.
        for nn in 1...K.nMax {
            let e = Double(nn) - etch
            tind[nn] = nn == K.nMax ? 0 : (e > 0 ? 0.25 * pow(r / e, e < r ? 4 : 2.4) : 1e9)
        }
        let aMaxCls = cls[K.nq - 1].a
        pois.withUnsafeBufferPointer { pp in
            for j in 0..<K.lutH {
                let dose = K.aMax * pow(Double(j) / Double(K.lutH - 1), 2)
                for k in 0..<K.nq { let tg = cls[k].d / d0; for nn in 1...K.nMax { g[k * stride + nn] = 1 - exp(-max(dose - tind[nn], 0) / tg) } }
                for i in 0..<K.lutW {
                    var fa = 0.0, fa2 = 0.0, fm = 0.0
                    for k in 0..<K.nq {
                        let o = (i * K.nq + k) * stride, og = k * stride
                        var f = 0.0
                        for nn in 1...K.nMax { f += pp[o + nn] * g[og + nn] }
                        let c = cls[k]; fa += c.a * f; fa2 += c.a * c.a * f; fm += c.v * f
                    }
                    let q = (j * K.lutW + i) * 4
                    out[q] = Float(fa / sumA); out[q + 1] = Float(fa > 1e-12 ? fa2 / fa : aMaxCls); out[q + 2] = Float(fm / sumV); out[q + 3] = 1
                }
            }
        }
        return ResponseLUT(key: key, data: out)
    }
}
