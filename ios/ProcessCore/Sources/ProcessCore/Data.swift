import Foundation

// Constants shared by the CPU model and the GPU shaders.
public enum K {
    public static let lutW = 160, lutH = 64, nMax = 40
    public static let xMin = -2.5, xMax = 3.5, aMax = 12.0
    public static let he = 15.0          // swollen emulsion thickness, um
    public static let dR = 800.0         // diffusion coefficient of developing agents in the bath, um^2/s
    public static let dP = 2000.0        // diffusion coefficient of bromide and acid, um^2/s
    public static let dSat = 150.0       // free convection stops the stagnant layer growing much past this, um
    public static let phot = 1e4         // photons per um^2 per lux-second, daylight 400-700 nm
    public static let gRef = 0.62        // average gradient taken as "normal"
    public static let filmArea = 0.055   // m^2 of film per tank load (one 135-36 roll)
    static let zq: [Double] = [-1.593, -0.967, -0.589, -0.282, 0, 0.282, 0.589, 0.967, 1.593]
    static let zs: [Double] = [-1.465, -0.792, -0.366, 0, 0.366, 0.792, 1.465]
    public static let nq = 63
}

/// A developing agent. k: rate constant (dose units per second per mol/L, fully active form). pKa of the developing
/// anion, kad: adsorption half-saturation on the crystal surface (mol/L), n0: activity of the un-ionised form
/// relative to the anion, kbr: bromide restraint (L/mol).
public struct Agent: Sendable {
    public let name: String
    public let k, kad, pKa, n0, kbr: Double
    static let all: [String: Agent] = [
        "metol": Agent(name: "metol", k: 0.53, kad: 0.02, pKa: 10.2, n0: 0.3, kbr: 30),
        "phen": Agent(name: "phenidone", k: 5.9, kad: 0.002, pKa: 9.5, n0: 0.15, kbr: 8),
        "pap": Agent(name: "p-aminophenol", k: 0.29, kad: 0.02, pKa: 10.3, n0: 0.05, kbr: 25),
        "hq": Agent(name: "hydroquinone", k: 0.2, kad: 0, pKa: 9.9, n0: 0, kbr: 60),
        "cat": Agent(name: "catechol", k: 0.2, kad: 0, pKa: 9.4, n0: 0, kbr: 40),
        "asc": Agent(name: "ascorbate", k: 0.02, kad: 0, pKa: 11.6, n0: 0.02, kbr: 30)
    ]
}

public struct Dilution: Sendable, Hashable {
    public let label: String
    public let f: Double
}

/// A developer as its stock formula in mol/L. pH and beta (buffer capacity, mol/L per pH) are for the stock; dpH is
/// the pH change per decade of dilution. s: superadditive gain of the primary agent while the secondary regenerates
/// it. rq: smallest latent-image speck the agent will start on, relative to metol-hydroquinone (lower = more speed).
public struct Developer: Sendable, Identifiable {
    public let id, name: String
    public let primary: String, cPrimary: Double
    public let secondary: String?, cSecondary: Double
    public let so3, cl, kbr, pH, dpH, beta, s, rq, q10, stainY: Double
    public let formula, note: String
    public let dilutions: [Dilution]

    public static let all: [Developer] = [
        Developer(id: "d76", name: "D-76 / ID-11", primary: "metol", cPrimary: 0.0116, secondary: "hq", cSecondary: 0.0454,
                  so3: 0.79, cl: 0, kbr: 0, pH: 8.55, dpH: 0.1, beta: 0.10, s: 0.9, rq: 1, q10: 2.3, stainY: 0,
                  formula: "Metol 2 g, hydroquinone 5 g, sulfite 100 g, borax 2 g per litre. pH 8.5.",
                  note: "Metol does the work and hydroquinone regenerates it. So much sulfite that it etches the grain: fine grain, moderate sharpness.",
                  dilutions: [Dilution(label: "Stock", f: 1), Dilution(label: "1+1", f: 0.5), Dilution(label: "1+3", f: 0.25)]),
        Developer(id: "d23", name: "D-23", primary: "metol", cPrimary: 0.0436, secondary: nil, cSecondary: 0,
                  so3: 0.79, cl: 0, kbr: 0, pH: 7.9, dpH: 0.1, beta: 0.2, s: 0, rq: 1, q10: 2.3, stainY: 0,
                  formula: "Metol 7.5 g, sulfite 100 g per litre. pH 7.9.",
                  note: "Two ingredients. No hydroquinone to regenerate the metol, so it runs down in dense areas and holds highlights.",
                  dilutions: [Dilution(label: "Stock", f: 1), Dilution(label: "1+1", f: 0.5), Dilution(label: "1+3", f: 0.25)]),
        Developer(id: "rod", name: "Rodinal", primary: "pap", cPrimary: 0.5, secondary: nil, cSecondary: 0,
                  so3: 1.5, cl: 0, kbr: 0, pH: 12.72, dpH: 1, beta: 0.6, s: 0, rq: 1.3, q10: 1.9, stainY: 0,
                  formula: "p-Aminophenol about 0.5 mol/L with hydroxide in the concentrate. Working pH near 11, almost unbuffered.",
                  note: "High pH, very little sulfite, tiny reserve. Each highlight uses up its own developer and acidifies itself between agitations.",
                  dilutions: [Dilution(label: "1+25", f: 1.0 / 26), Dilution(label: "1+50", f: 1.0 / 51), Dilution(label: "1+100", f: 1.0 / 101)]),
        Developer(id: "hc", name: "HC-110", primary: "phen", cPrimary: 0.03, secondary: "hq", cSecondary: 1.0,
                  so3: 0.4, cl: 0, kbr: 0.03, pH: 9.3, dpH: 0.2, beta: 3, s: 1.2, rq: 1.03, q10: 2.3, stainY: 0,
                  formula: "Hydroquinone with a phenidone-type agent in an amine-buffered syrup. Working pH about 9.",
                  note: "Well buffered and bromide-restrained from the start: clean, low fog, little compensation.",
                  dilutions: [Dilution(label: "B (1+31)", f: 1.0 / 32), Dilution(label: "H (1+63)", f: 1.0 / 64)]),
        Developer(id: "xtol", name: "Xtol", primary: "phen", cPrimary: 0.001, secondary: "asc", cSecondary: 0.06,
                  so3: 0.67, cl: 0, kbr: 0, pH: 8.2, dpH: 0.1, beta: 0.15, s: 1.75, rq: 0.85, q10: 2.2, stainY: 0,
                  formula: "Sodium isoascorbate 12 g, Dimezone-S 0.2 g, sulfite 85 g per litre. pH 8.2.",
                  note: "A phenidone-type agent regenerated by ascorbate. Develops small latent-image specks, so it finds real shadow speed.",
                  dilutions: [Dilution(label: "Stock", f: 1), Dilution(label: "1+1", f: 0.5)]),
        Developer(id: "mic", name: "Microphen / ID-68", primary: "phen", cPrimary: 0.0008, secondary: "hq", cSecondary: 0.045,
                  so3: 0.67, cl: 0, kbr: 0.0084, pH: 8.9, dpH: 0.1, beta: 0.12, s: 0.45, rq: 0.75, q10: 2.2, stainY: 0,
                  formula: "Phenidone 0.13 g, hydroquinone 5 g, sulfite 85 g, borax 7 g, bromide 1 g per litre. pH 8.9.",
                  note: "Phenidone is barely restrained by bromide and develops the smallest specks. The usual choice for pushing.",
                  dilutions: [Dilution(label: "Stock", f: 1), Dilution(label: "1+1", f: 0.5)]),
        Developer(id: "perc", name: "Perceptol / Microdol-X", primary: "metol", cPrimary: 0.029, secondary: nil, cSecondary: 0,
                  so3: 0.79, cl: 0.51, kbr: 0, pH: 7.8, dpH: 0.1, beta: 0.22, s: 0, rq: 1.25, q10: 2.3, stainY: 0,
                  formula: "Metol 5 g, sulfite 100 g, sodium chloride 30 g per litre. pH 7.8.",
                  note: "Low activity plus two silver solvents. The solvents eat the smallest latent-image specks along with the grain edges, which costs speed.",
                  dilutions: [Dilution(label: "Stock", f: 1), Dilution(label: "1+3", f: 0.25)]),
        Developer(id: "pyro", name: "Pyrocat-HD", primary: "phen", cPrimary: 0.012, secondary: "cat", cSecondary: 0.45,
                  so3: 0.05, cl: 0, kbr: 0, pH: 11.5, dpH: 0.3, beta: 2.1, s: 1.2, rq: 1.1, q10: 2.1, stainY: 0.35,
                  formula: "Working solution: catechol 0.5 g, phenidone 0.02 g, carbonate 7.5 g per litre, almost no sulfite. pH 10.9.",
                  note: "With no sulfite to mop it up, oxidised catechol tans the gelatin and stains it in proportion to the silver. Very small reserve, so it compensates.",
                  dilutions: [Dilution(label: "1+1+100", f: 1.0 / 101), Dilution(label: "1+1+200", f: 1.0 / 201)])
    ]
    public static func named(_ id: String) -> Developer { all.first { $0.id == id } ?? all[0] }
}

public struct Agitation: Sendable, Identifiable {
    public enum Mode: Sendable { case continuous, interval(Double), semiStand, stand }
    public let id, name: String
    public let mode: Mode
    public static let all: [Agitation] = [
        Agitation(id: "rot", name: "Continuous (rotary)", mode: .continuous),
        Agitation(id: "a30", name: "Every 30 s", mode: .interval(30)),
        Agitation(id: "a60", name: "Every minute", mode: .interval(60)),
        Agitation(id: "a180", name: "Every 3 minutes", mode: .interval(180)),
        Agitation(id: "semi", name: "Semi-stand (once, halfway)", mode: .semiStand),
        Agitation(id: "stand", name: "Stand", mode: .stand)
    ]
    public static func named(_ id: String) -> Agitation { all.first { $0.id == id } ?? all[2] }
}

public enum Sensitisation: String, Sendable {
    case pan, panT, orthopan, ortho, blue, xred
    /// [nm, relative linear sensitivity] control points.
    var points: [(Double, Double)] {
        switch self {
        case .pan: return [(400, 1), (450, 0.95), (500, 0.62), (550, 0.75), (600, 0.8), (640, 0.85), (660, 0.4), (690, 0.02), (700, 0)]
        case .panT: return [(400, 0.8), (450, 0.8), (500, 0.7), (550, 0.8), (600, 0.82), (650, 0.8), (670, 0.3), (695, 0.02), (700, 0)]
        case .orthopan: return [(400, 1), (450, 0.95), (500, 0.75), (550, 0.9), (600, 0.7), (630, 0.4), (650, 0.08), (670, 0), (700, 0)]
        case .ortho: return [(400, 1), (450, 0.9), (500, 0.7), (540, 0.85), (570, 0.5), (590, 0.03), (600, 0), (700, 0)]
        case .blue: return [(400, 1), (440, 0.9), (480, 0.45), (505, 0.05), (520, 0), (700, 0)]
        case .xred: return [(400, 0.7), (450, 0.7), (500, 0.55), (550, 0.65), (600, 0.8), (650, 0.95), (700, 1)]
        }
    }
    func sensitivity(_ nm: Double) -> Double {
        let p = points
        for i in 1..<p.count where nm <= p[i].0 {
            let a = p[i - 1], b = p[i]
            return a.1 + (b.1 - a.1) * (nm - a.0) / (b.0 - a.0)
        }
        return p[p.count - 1].1
    }
}

/// Measurable targets per stock: iso (true speed), rms (diffuse granularity x1000), dmax, coat (g silver per m^2),
/// sg (log-normal width of crystal size), sq (log-normal spread of sensitivity from crystal to crystal and with depth
/// in the coating), tab (tabular crystal thickness in um, 0 = three-dimensional crystals), r (silver atoms in a
/// readily developable speck), tauf (fog resistance), tauR (lifetime of a single latent silver atom, s).
public struct Stock: Sendable, Identifiable {
    public let id, name: String
    public let iso, box, rms, dmax, coat, sg, sq, tab, r, tauf, tauR, rate, hal, sc: Double
    public let sp: Sensitisation
    public let note: String

    public static let all: [Stock] = [
        Stock(id: "trix", name: "Kodak Tri-X 400", iso: 400, box: 400, rms: 17, dmax: 2.8, coat: 3.5, sg: 0.3, sq: 1.5, tab: 0, r: 4, tauf: 14, tauR: 2, rate: 1, hal: 0.035, sc: 0.18, sp: .pan,
              note: "Three-dimensional crystals with a wide spread of sizes. The big ones give speed, the small ones stretch the scale."),
        Stock(id: "hp5", name: "Ilford HP5 Plus", iso: 400, box: 400, rms: 16, dmax: 2.7, coat: 3.5, sg: 0.33, sq: 1.6, tab: 0, r: 4, tauf: 14, tauR: 2, rate: 0.9, hal: 0.035, sc: 0.2, sp: .pan,
              note: "Close to Tri-X with a slightly wider size spread: softer gradation, very pushable."),
        Stock(id: "tmy", name: "Kodak T-Max 400", iso: 400, box: 400, rms: 10, dmax: 3.0, coat: 2.6, sg: 0.25, sq: 1.35, tab: 0.13, r: 4, tauf: 16, tauR: 5, rate: 0.75, hal: 0.03, sc: 0.12, sp: .panT,
              note: "Thin tabular crystals: a lot of light-catching area per gram of silver, narrow size spread, short toe."),
        Stock(id: "tmx", name: "Kodak T-Max 100", iso: 100, box: 100, rms: 8, dmax: 3.1, coat: 2.0, sg: 0.2, sq: 1.2, tab: 0.1, r: 4, tauf: 18, tauR: 6, rate: 0.55, hal: 0.025, sc: 0.08, sp: .panT,
              note: "Small tabular crystals, nearly all one size. Steep and sensitive to development changes."),
        Stock(id: "fp4", name: "Ilford FP4 Plus", iso: 125, box: 125, rms: 11, dmax: 2.9, coat: 2.8, sg: 0.27, sq: 1.35, tab: 0, r: 4, tauf: 16, tauR: 2.5, rate: 1, hal: 0.03, sc: 0.12, sp: .pan,
              note: "Medium-speed three-dimensional crystals with a classic tonal scale."),
        Stock(id: "panf", name: "Ilford Pan F Plus", iso: 50, box: 50, rms: 9, dmax: 3.1, coat: 2.4, sg: 0.2, sq: 0.95, tab: 0, r: 4, tauf: 18, tauR: 2, rate: 0.7, hal: 0.025, sc: 0.08, sp: .pan,
              note: "Small crystals of nearly one size, so they all cross threshold together: steep."),
        Stock(id: "d3200", name: "Ilford Delta 3200", iso: 1000, box: 3200, rms: 23, dmax: 2.4, coat: 3.8, sg: 0.38, sq: 1.7, tab: 0.16, r: 4, tauf: 9, tauR: 3, rate: 1.3, hal: 0.04, sc: 0.28, sp: .panT,
              note: "Large tabular crystals, true speed near ISO 1000. Box speed is a push: expect fog and empty shadows."),
        Stock(id: "acros", name: "Fuji Neopan Acros 100 II", iso: 100, box: 100, rms: 7, dmax: 3.0, coat: 2.0, sg: 0.2, sq: 1.25, tab: 0.1, r: 4, tauf: 18, tauR: 60, rate: 0.8, hal: 0.025, sc: 0.08, sp: .orthopan,
              note: "Orthopanchromatic. Latent image is unusually stable, so long exposures need almost no correction."),
        Stock(id: "foma4", name: "Fomapan 400", iso: 250, box: 400, rms: 19, dmax: 2.4, coat: 3.4, sg: 0.36, sq: 1.6, tab: 0, r: 4, tauf: 10, tauR: 0.7, rate: 1.6, hal: 0.09, sc: 0.25, sp: .xred,
              note: "True speed near ISO 250. Weak anti-halation layer and poor reciprocity. Extended red."),
        Stock(id: "xx", name: "Eastman Double-X 5222", iso: 250, box: 250, rms: 14, dmax: 2.7, coat: 3.2, sg: 0.3, sq: 1.45, tab: 0, r: 4, tauf: 14, tauR: 2, rate: 1.1, hal: 0.05, sc: 0.16, sp: .pan,
              note: "Cinema negative. Tight grain for its speed with some halation."),
        Stock(id: "r80s", name: "Rollei Retro 80S", iso: 80, box: 80, rms: 8, dmax: 3.3, coat: 2.2, sg: 0.18, sq: 0.8, tab: 0, r: 4, tauf: 18, tauR: 2, rate: 1.3, hal: 0.02, sc: 0.06, sp: .xred,
              note: "Aerial-film emulsion, extended red, nearly monodisperse crystals. Steep."),
        Stock(id: "ortho", name: "Ilford Ortho Plus", iso: 80, box: 80, rms: 9, dmax: 3.0, coat: 2.4, sg: 0.24, sq: 1.25, tab: 0, r: 4, tauf: 18, tauR: 2, rate: 1, hal: 0.03, sc: 0.1, sp: .ortho,
              note: "Orthochromatic: blind to red. Reds go black, skies go pale."),
        Stock(id: "plate", name: "Blue-sensitive dry plate", iso: 12, box: 12, rms: 7, dmax: 2.9, coat: 3, sg: 0.26, sq: 1.1, tab: 0, r: 5, tauf: 18, tauR: 1, rate: 1, hal: 0.12, sc: 0.1, sp: .blue,
              note: "Unsensitised silver bromide on glass. Sees only blue and violet. No anti-halation backing.")
    ]
    public static func named(_ id: String) -> Stock { all.first { $0.id == id } ?? all[0] }
}

public struct FilmFormat: Sendable, Identifiable {
    public let id, name: String
    public let widthMM: Double
    public static let all: [FilmFormat] = [
        FilmFormat(id: "135", name: "35 mm", widthMM: 36),
        FilmFormat(id: "67", name: "6×7", widthMM: 70),
        FilmFormat(id: "45", name: "4×5 in", widthMM: 127)
    ]
    public static func named(_ id: String) -> FilmFormat { all.first { $0.id == id } ?? all[0] }
}

/// vw = mechanical + natural falloff coefficient wide open, f = focal length for a 43 mm image circle.
public struct LensDesign: Sendable, Identifiable {
    public let id, name: String
    public let f, fmax, vw, flare, glow, field, ca, dist: Double
    public let note: String
    public static let all: [LensDesign] = [
        LensDesign(id: "none", name: "None (taking lens only)", f: 1000, fmax: 2, vw: 0, flare: 0, glow: 0, field: 0, ca: 0, dist: 0,
                   note: "No simulated lens. The image keeps whatever the real lens did."),
        LensDesign(id: "mod", name: "Modern aspheric 50/2", f: 50, fmax: 2, vw: 0.35, flare: 0.004, glow: 0, field: 0.2, ca: 0.0003, dist: 0,
                   note: "Multicoated and well corrected. Close to a neutral reference."),
        LensDesign(id: "planar", name: "Double-Gauss 50/1.4, 1970s", f: 50, fmax: 1.4, vw: 0.9, flare: 0.012, glow: 0.1, field: 1.2, ca: 0.001, dist: -0.01,
                   note: "Spherical aberration veils the image wide open and clears by f/2.8."),
        LensDesign(id: "sonnar", name: "Uncoated Sonnar-type 50/1.5", f: 50, fmax: 1.5, vw: 0.8, flare: 0.05, glow: 0.14, field: 1.5, ca: 0.0015, dist: 0.005,
                   note: "No coatings: veiling flare lifts the shadows and lowers contrast before the film sees anything."),
        LensDesign(id: "tessar", name: "Tessar-type 50/2.8", f: 50, fmax: 2.8, vw: 0.6, flare: 0.015, glow: 0.03, field: 1.0, ca: 0.001, dist: 0,
                   note: "Four elements. Sharp centre, softer corners until stopped down."),
        LensDesign(id: "triplet", name: "Cooke triplet 75/3.5", f: 75, fmax: 3.5, vw: 0.5, flare: 0.02, glow: 0.06, field: 2.2, ca: 0.002, dist: 0,
                   note: "Three elements. Glowing centre and a field that falls apart toward the edge."),
        LensDesign(id: "retro", name: "Retrofocus 28/2.8", f: 28, fmax: 2.8, vw: 1.1, flare: 0.015, glow: 0.02, field: 1.4, ca: 0.0025, dist: -0.04,
                   note: "Wide field: heavy natural falloff, barrel distortion, lateral colour that smears edges on pan film."),
        LensDesign(id: "petz", name: "Brass Petzval 85/2.2", f: 85, fmax: 2.2, vw: 0.7, flare: 0.04, glow: 0.08, field: 4.0, ca: 0.002, dist: 0,
                   note: "Strong field curvature. Only the centre is ever in focus."),
        LensDesign(id: "men", name: "Single meniscus f/11", f: 60, fmax: 11, vw: 0.4, flare: 0.03, glow: 0.25, field: 3, ca: 0.004, dist: -0.02,
                   note: "One element. Everything glows; a blue-sensitive plate focuses differently from the eye.")
    ]
    public static func named(_ id: String) -> LensDesign { all.first { $0.id == id } ?? all[0] }
}

public struct ContrastFilter: Sendable, Identifiable {
    public let id, name: String
    let kind: Int
    let centre, width, peak: Double
    public static let all: [ContrastFilter] = [
        ContrastFilter(id: "none", name: "None", kind: 0, centre: 0, width: 0, peak: 1),
        ContrastFilter(id: "y8", name: "Yellow (No. 8)", kind: 1, centre: 495, width: 8, peak: 0.9),
        ContrastFilter(id: "o21", name: "Orange (No. 21)", kind: 1, centre: 555, width: 8, peak: 0.9),
        ContrastFilter(id: "r25", name: "Red (No. 25)", kind: 1, centre: 600, width: 7, peak: 0.9),
        ContrastFilter(id: "g11", name: "Green (No. 11)", kind: 2, centre: 535, width: 38, peak: 0.65),
        ContrastFilter(id: "b47", name: "Blue (No. 47)", kind: 2, centre: 440, width: 30, peak: 0.5)
    ]
    public static func named(_ id: String) -> ContrastFilter { all.first { $0.id == id } ?? all[0] }
    /// Transmission at a wavelength: long-pass (kind 1) or band-pass (kind 2).
    func transmission(_ nm: Double) -> Double {
        switch kind {
        case 1: return peak / (1 + exp(-(nm - centre) / width))
        case 2: return peak * exp(-pow((nm - centre) / width, 2))
        default: return 1
        }
    }
}

public struct Paper: Sendable, Identifiable {
    public let id, name: String
    public let base, exponent: [Double]
    public let dmax: Double
    public static let all: [Paper] = [
        Paper(id: "n", name: "Neutral glossy", base: [0.985, 0.985, 0.975], exponent: [1, 1, 1], dmax: 2.1),
        Paper(id: "w", name: "Warmtone fibre", base: [1, 0.975, 0.93], exponent: [0.94, 1, 1.1], dmax: 2.0),
        Paper(id: "c", name: "Cold, selenium toned", base: [0.97, 0.98, 1], exponent: [1.05, 1, 0.94], dmax: 2.2),
        Paper(id: "m", name: "Matt cotton rag", base: [0.99, 0.98, 0.955], exponent: [1, 1, 1.03], dmax: 1.6)
    ]
    public static func named(_ id: String) -> Paper { all.first { $0.id == id } ?? all[0] }
    /// ISO exposure range (log units) for a paper grade 0...5.
    public static func range(grade: Double) -> Double {
        let r: [Double] = [1.4, 1.2, 1.05, 0.9, 0.75, 0.6]
        let g = min(max(grade, 0), 5), i = Int(g.rounded(.down))
        return r[i] + (r[min(i + 1, 5)] - r[i]) * (g - Double(i))
    }
    /// Logistic slope and offset such that the anchor density prints at 18% reflectance.
    public func curve(grade: Double) -> (slope: Double, mid: Double) {
        let ps = 6.09 / Paper.range(grade: grade), tgt = 0.745 / dmax
        return (ps, -log(tgt / (1 - tgt)) / ps)
    }
    /// Print reflection density for a negative density.
    public func printDensity(negative d: Double, anchor: Double, grade: Double, exposureStops: Double) -> Double {
        let c = curve(grade: grade), lE = -(d - anchor) + exposureStops * 0.30103
        return dmax / (1 + exp(-c.slope * (lE - c.mid)))
    }
}
