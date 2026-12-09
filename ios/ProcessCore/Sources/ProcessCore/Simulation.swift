import Foundation

/// A developer at a working dilution, reduced to the constants the rate law needs.
public struct Bath: Sendable {
    public let f, cP, cQ, so3, br0, pH, beta, r0, k1, pKa1, n1, k2, pKa2, ks, kbr, kbrF: Double
    public let solv, etch, cp, grainF, stain, rq, q10: Double

    public init(_ dv: Developer, dilution di: Int) {
        let f = dv.dilutions[min(max(di, 0), dv.dilutions.count - 1)].f
        let prim = Agent.all[dv.primary]!, sec = dv.secondary.flatMap { Agent.all[$0] }
        let cP = dv.cPrimary * f, cQ = sec != nil ? dv.cSecondary * f : 0
        let so3 = dv.so3 * f, solv = so3 / 0.8 + dv.cl * f / 0.5, sv = min(solv, 2.5)
        self.f = f; self.cP = cP; self.cQ = cQ; self.so3 = so3
        br0 = dv.kbr * f
        pH = dv.pH + dv.dpH * log10(f)
        beta = dv.beta * f + 0.002
        r0 = 2 * (cP + cQ)                                   // reducing capacity, eq/L
        k1 = prim.k * prim.kad * cP / (cP + prim.kad) * (1 + (sec != nil ? dv.s * cQ / (cQ + 0.005) : 0))
        pKa1 = prim.pKa; n1 = prim.n0
        k2 = sec.map { $0.k * cQ } ?? 0
        pKa2 = sec?.pKa ?? 14
        ks = sec != nil ? 0.15 : 50                          // regeneration keeps activity up until the secondary is nearly gone
        kbr = prim.kbr; kbrF = 300
        self.solv = solv; etch = 0.3 * sv; cp = 1 - 0.08 * sv; grainF = 1 / (1 + 0.3 * sv)
        stain = dv.stainY / (1 + so3 / 0.01)
        rq = dv.rq; q10 = dv.q10
    }

    /// Development rate, fog rate and pH inside the emulsion for a given reserve R (eq/L) and product level P (mol/L).
    @inline(__always) func activity(_ r: Double, _ p: Double) -> (a: Double, f: Double, pH: Double) {
        let ph = max(pH - (p - br0) / beta, 5), rho = max(r / r0, 0), sat = rho * (1 + ks) / (rho + ks)
        let base = sat * (k1 * (n1 + (1 - n1) / (1 + pow(10, pKa1 - ph))) + k2 / (1 + pow(10, pKa2 - ph)))
        return (base / (1 + kbr * p), base * (1 + pow(10, ph - 11.5)) / (1 + kbrF * p), ph)
    }
}

/// One time step of the bath. Between agitations the stagnant layer grows and throttles exchange with the tank.
public struct BathStep: Sendable {
    public let dt, mix, delta, deltaP, kappa, kappaP, s, sP: Double
    public var rb: Float = 0, pb: Float = 0      // bulk reserve and bulk products at this step
}

public struct BathSample: Sendable { public let rho, pH, p, activity: Double }

public struct Sensitometry: Sendable {
    public let fog, x1, gradient, iso: Double
}

public struct NormalTime: Sendable {
    public let seconds: Double
    public let reached: Bool
}

/// Everything the simulation needs for one set of controls.
public final class Simulation: @unchecked Sendable {
    public let emulsion: Emulsion
    public let developer: Developer
    public let bath: Bath
    public let agitation: Agitation
    public let time, kT, volume: Double
    public let lut: ResponseLUT
    public private(set) var steps: [BathStep]
    let a0: Double

    public init(emulsion: Emulsion, developer: Developer, dilution: Int, agitation: Agitation, seconds: Double, celsius: Double, litres: Double) {
        self.emulsion = emulsion; self.developer = developer; self.agitation = agitation
        bath = Bath(developer, dilution: dilution)
        time = seconds; volume = litres
        kT = pow(bath.q10, (celsius - 20) / 10) * emulsion.stock.rate
        lut = emulsion.lut(rq: bath.rq, etch: bath.etch)
        steps = Simulation.schedule(seconds, agitation)
        a0 = bath.activity(bath.r0, bath.br0).a
        // Bulk depletion from a tank load whose average frame is mid grey.
        let st = emulsion.stock
        _ = run(x: log10(0.5 * K.phot * emulsion.aw * 10 / st.box), record: nil, bulk: st.coat / 107.87 * K.filmArea / litres)
    }

    static func schedule(_ t: Double, _ ag: Agitation) -> [BathStep] {
        let n = min(max(Int((t / 5).rounded(.up)), 40), 160), dt = t / Double(n)
        var out: [BathStep] = []; out.reserveCapacity(n)
        var last = -1
        for i in 0..<n {
            let tt = (Double(i) + 0.5) * dt
            var ts = 0.0, mix = 0.0
            if tt >= 30 {
                switch ag.mode {
                case .interval(let iv):
                    let k = Int(((tt - 30) / iv).rounded(.down)); ts = (tt - 30) - Double(k) * iv
                    if k != last && last >= 0 { mix = 0.9 }
                    last = k
                case .semiStand:
                    let h = t / 2
                    if tt < h { ts = tt - 30 } else { ts = tt - h; if last != 1 { mix = 0.9; last = 1 } }
                case .stand: ts = tt - 30
                case .continuous: break
                }
            } else {
                if case .interval = ag.mode { last = 0 } else { last = -1 }
            }
            func layer(_ d: Double) -> Double { 15 + K.dSat * (1 - exp(-(Double.pi * d * ts).squareRoot() / K.dSat)) }
            let dR = layer(K.dR), dP = layer(K.dP)
            out.append(BathStep(dt: dt, mix: mix, delta: dR, deltaP: dP, kappa: K.dR / (dR * K.he), kappaP: K.dP / (dP * K.he),
                                s: dR / (dR + 250), sP: dP / (dP + 250)))
        }
        return out
    }

    /// Develop a large uniform patch at exposure x (log10 latent atoms on a 1 um^2 crystal).
    @discardableResult
    func run(x: Double, record: ((BathSample) -> Void)?, bulk: Double? = nil) -> (a: Double, af: Double, r: Double, p: Double, pH: Double) {
        let w = bath, ag = emulsion.agConc
        var r = w.r0, p = w.br0, a = 0.0, af = 0.0, ph = w.pH
        for i in 0..<steps.count {
            if let bulk {
                let fm = lut.fm(x, a) * bulk
                steps[i].rb = Float(max(w.r0 - fm, 0)); steps[i].pb = Float(w.br0 + fm)
            }
            let s = steps[i], rb = Double(s.rb), pb = Double(s.pb)
            if s.mix > 0 { r += (rb - r) * s.mix; p += (pb - p) * s.mix }
            let rl = rb + (r - rb) * s.s, pl = pb + (p - pb) * s.sP
            r = rl + (r - rl) * exp(-s.kappa * s.dt); p = pl + (p - pl) * exp(-s.kappaP * s.dt)
            let k = w.activity(r, p); ph = k.pH
            var dA = k.a * kT * s.dt, dAf = k.f * kT * s.dt
            var dAg = ag * (lut.fm(x, a + dA) - lut.fm(x, a))
            if dAg > r { let sc = r / dAg; dA *= sc; dAf *= sc; dAg = r }
            r -= dAg; p += dAg; a += dA; af += dAf
            record?(BathSample(rho: r / w.r0, pH: ph, p: p, activity: k.a / a0))
        }
        return (a, af, r, p, ph)
    }

    /// Silver density, printing density (with stain) and mean developed-grain area for a dose.
    public func density(x: Double, dose: Double, fogDose: Double) -> (silver: Double, printing: Double, grainArea: Double) {
        let l = lut.at(x, dose), fog = 1 - exp(-pow(fogDose / emulsion.stock.tauf, 2)), f = l.fa + (1 - l.fa) * fog
        let d = emulsion.stock.dmax * bath.cp * f
        return (d, d * (1 + bath.stain), l.area * emulsion.phi * bath.grainF)
    }
    /// Printing density of a large uniform patch.
    public func curve(_ x: Double) -> Double { let r = run(x: x, record: nil); return density(x: x, dose: r.a, fogDose: r.af).printing }

    /// Activity trace and end state for a patch, for the bath plot.
    public func trace(x: Double) -> (samples: [BathSample], end: BathSample) {
        var out: [BathSample] = []; out.reserveCapacity(steps.count)
        let r = run(x: x, record: { out.append($0) })
        return (out, BathSample(rho: r.r / bath.r0, pH: r.pH, p: r.p, activity: out.last?.activity ?? 1))
    }

    public func sensitometry() -> Sensitometry {
        let fog = curve(K.xMin)
        var lo = K.xMin, hi = K.xMax
        for _ in 0..<24 { let m = (lo + hi) / 2; if curve(m) - fog < 0.1 { lo = m } else { hi = m } }
        let x1 = (lo + hi) / 2, g = (curve(min(x1 + 1.5, K.xMax)) - curve(x1)) / 1.5
        return Sensitometry(fog: fog, x1: x1, gradient: g, iso: 0.8 / pow(10, x1 - log10(K.phot * emulsion.aw)))
    }

    /// Time that reaches normal contrast, or the time of highest contrast if the bath runs out first.
    public static func normalTime(emulsion: Emulsion, developer: Developer, dilution: Int, agitation: Agitation, celsius: Double, litres: Double) -> NormalTime {
        func g(_ t: Double) -> Double {
            Simulation(emulsion: emulsion, developer: developer, dilution: dilution, agitation: agitation, seconds: t, celsius: celsius, litres: litres).sensitometry().gradient
        }
        var lo = 30.0, hi = 45.0, best = 45.0, bg = 0.0
        while true {
            let v = g(hi)
            if v > bg { bg = v; best = hi }
            if v >= K.gRef { break }
            if hi >= 7200 { return NormalTime(seconds: best, reached: false) }
            lo = hi; hi = min(hi * 1.5, 7200)
        }
        for _ in 0..<9 { let m = (lo * hi).squareRoot(); if g(m) < K.gRef { lo = m } else { hi = m } }
        return NormalTime(seconds: (lo * hi).squareRoot(), reached: true)
    }

    /// Pin the one free emulsion constant so that D-76 stock, developed to normal contrast, puts the ISO speed point
    /// at the stated speed. Everything else about speed is emergent.
    static func calibrate(_ e: Emulsion) {
        if e.calibrated { return }
        let dv = Developer.all[0], ag = Agitation.all[2]
        for _ in 0..<2 {
            let t = normalTime(emulsion: e, developer: dv, dilution: 0, agitation: ag, celsius: 20, litres: 1).seconds
            let s = Simulation(emulsion: e, developer: dv, dilution: 0, agitation: ag, seconds: t, celsius: 20, litres: 1).sensitometry()
            e.aw *= e.stock.iso / s.iso
        }
        e.calibrated = true
    }
}
