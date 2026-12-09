import XCTest
@testable import ProcessCore

/// The Swift core must reproduce the JavaScript reference model (model.js) number for number.
final class ReferenceTests: XCTestCase {
    // stock, developer, dilution, agitation, celsius, litres, aw, d0, phi, normal seconds, reached, gradient, iso, fog, density 1.2 log H above the speed point
    static let golden: [(String, String, Int, String, Double, Double, Double, Double, Double, Double, Bool, Double, Double, Double, Double)] = [
        ("trix","d76",1,"a60",20.0,0.3, 0.04848621309748323,0.5399958118118148,2.3096842218034763,681.400221667194,true,0.6199531806604174,399.0620178948043,0.009993045320858394,0.8396386112797105),
        ("trix","rod",2,"stand",20.0,0.3, 0.04848621309748323,0.5399958118118148,2.3096842218034763,3892.39013671875,false,0.5834364049979607,518.2551327174873,0.09354363651716995,0.9260760525658879),
        ("tmx","xtol",0,"rot",24.0,0.5, 0.05003686710249859,0.44891126564140793,1.3272339378025784,371.2011475677631,true,0.6200060754915926,103.27623945477701,0.002390348564876547,0.876943160389208),
        ("foma4","pyro",0,"semi",20.0,0.3, 0.01843385726199393,0.5419820347552907,2.2020746304328727,768.8671875,false,0.5041356456729112,332.4563890752555,0.16967505397814356,0.9895561740442761),
        ("d3200","mic",0,"a30",20.0,0.3, 0.016462953292097182,1.1686093502848458,0.8652934331344477,667.5136273136042,true,0.6200627254310576,1342.4432986292645,0.00849802342948916,0.8115153464295979),
        ("panf","perc",1,"a180",18.0,1.0, 0.04578986267356293,0.3470758106777437,2.171416543809925,1185.2449416107431,true,0.6199871749252198,41.05854951232937,0.003027214690607647,0.9310364890910766)
    ]

    func testMatchesReferenceModel() {
        for g in Self.golden {
            let e = Emulsion.of(Stock.named(g.0)), dv = Developer.named(g.1), ag = Agitation.named(g.3)
            let label = "\(g.0) \(g.1) \(g.2) \(g.3)"
            XCTAssertEqual(e.aw, g.6, accuracy: g.6 * 2e-3, label)
            XCTAssertEqual(e.d0, g.7, accuracy: 1e-9, label)
            XCTAssertEqual(e.phi, g.8, accuracy: 1e-9, label)
            let nt = Simulation.normalTime(emulsion: e, developer: dv, dilution: g.2, agitation: ag, celsius: g.4, litres: g.5)
            XCTAssertEqual(nt.reached, g.10, label)
            XCTAssertEqual(nt.seconds, g.9, accuracy: g.9 * 5e-3, label)
            let s = Simulation(emulsion: e, developer: dv, dilution: g.2, agitation: ag, seconds: g.9, celsius: g.4, litres: g.5)
            let m = s.sensitometry()
            XCTAssertEqual(m.gradient, g.11, accuracy: 2e-3, label)
            XCTAssertEqual(m.iso, g.12, accuracy: g.12 * 5e-3, label)
            XCTAssertEqual(m.fog, g.13, accuracy: 1e-3, label)
            XCTAssertEqual(s.curve(m.x1 + 1.2), g.14, accuracy: 2e-3, label)
        }
    }

    func testProcessResolves() {
        var r = Recipe(); r.lens = "planar"
        let p = FilmProcess(r)
        XCTAssertEqual(p.sensitometry.gradient, 0.62, accuracy: 0.01)
        XCTAssertEqual(p.spectral.weights.reduce(0, +), 1, accuracy: 1e-9)
        let t = p.toneCurve()
        XCTAssertEqual(t.count, 256)
        XCTAssertLessThan(t.first!, t.last!)                       // more exposure, denser negative, lighter print
        print("mid grey prints at", pow(10, -p.paper.printDensity(negative: p.anchor, anchor: p.anchor, grade: 2, exposureStops: 0)))
        print("N", p.minutes, "ISO", p.sensitometry.iso, "RMS", p.rmsGranularity, "weights", p.spectral.weights)
    }
}
