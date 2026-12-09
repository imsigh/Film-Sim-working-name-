const SP = {
  pan:     [[400,1],[450,.95],[500,.62],[550,.75],[600,.8],[640,.85],[660,.4],[690,.02],[700,0]],
  panT:    [[400,.8],[450,.8],[500,.7],[550,.8],[600,.82],[650,.8],[670,.3],[695,.02],[700,0]],
  orthopan:[[400,1],[450,.95],[500,.75],[550,.9],[600,.7],[630,.4],[650,.08],[670,0],[700,0]],
  ortho:   [[400,1],[450,.9],[500,.7],[540,.85],[570,.5],[590,.03],[600,0],[700,0]],
  blue:    [[400,1],[440,.9],[480,.45],[505,.05],[520,0],[700,0]],
  xred:    [[400,.7],[450,.7],[500,.55],[550,.65],[600,.8],[650,.95],[700,1]]
};
// iso = true ISO speed, box = speed on the box. rms = diffuse RMS granularity x1000 (48 um aperture, D 1.0).
// clump = grain correlation length in um. gInf = gamma limit. rate = emulsion development rate. toe = toe length (log H).
const FORMATS = [{id:"135", n:"35 mm (36 mm wide)", mm:36},{id:"67", n:"6×7 (70 mm wide)", mm:70},{id:"45", n:"4×5 in (127 mm wide)", mm:127}];
// vw = mechanical + natural falloff coefficient wide open, f = focal length for a 43 mm image circle.
const LENSES = [
 {id:"mod", n:"Modern aspheric 50/2", f:50, fmax:2, vw:.35, flare:.004, glow:0, field:.2, ca:.0003, dist:0,
  note:"Multicoated and well corrected. Close to a neutral reference."},
 {id:"planar", n:"Double-Gauss 50/1.4, 1970s", f:50, fmax:1.4, vw:.9, flare:.012, glow:.1, field:1.2, ca:.001, dist:-.01,
  note:"Spherical aberration veils the image wide open and clears by f/2.8."},
 {id:"sonnar", n:"Uncoated Sonnar-type 50/1.5", f:50, fmax:1.5, vw:.8, flare:.05, glow:.14, field:1.5, ca:.0015, dist:.005,
  note:"No coatings: veiling flare lifts the shadows and lowers contrast before the film sees anything."},
 {id:"tessar", n:"Tessar-type 50/2.8", f:50, fmax:2.8, vw:.6, flare:.015, glow:.03, field:1.0, ca:.001, dist:0,
  note:"Four elements. Sharp centre, softer corners until stopped down."},
 {id:"triplet", n:"Cooke triplet 75/3.5", f:75, fmax:3.5, vw:.5, flare:.02, glow:.06, field:2.2, ca:.002, dist:0,
  note:"Three elements. Glowing centre and a field that falls apart toward the edge."},
 {id:"retro", n:"Retrofocus 28/2.8", f:28, fmax:2.8, vw:1.1, flare:.015, glow:.02, field:1.4, ca:.0025, dist:-.04,
  note:"Wide field: heavy natural falloff, barrel distortion, lateral colour that smears edges on pan film."},
 {id:"petz", n:"Brass Petzval 85/2.2", f:85, fmax:2.2, vw:.7, flare:.04, glow:.08, field:4.0, ca:.002, dist:0,
  note:"Strong field curvature. Only the centre is ever in focus."},
 {id:"men", n:"Single meniscus f/11", f:60, fmax:11, vw:.4, flare:.03, glow:.25, field:3, ca:.004, dist:-.02,
  note:"One element. Everything glows; a blue-sensitive plate focuses differently from the eye."}
];
const sig = x => 1/(1+Math.exp(-x));
const FILTERS = [
 {id:"none", n:"None", t:l=>1},
 {id:"y8", n:"Yellow (No. 8)", t:l=>.9*sig((l-495)/8)},
 {id:"o21", n:"Orange (No. 21)", t:l=>.9*sig((l-555)/8)},
 {id:"r25", n:"Red (No. 25)", t:l=>.9*sig((l-600)/7)},
 {id:"g11", n:"Green (No. 11)", t:l=>.65*Math.exp(-Math.pow((l-535)/38,2))},
 {id:"b47", n:"Blue (No. 47)", t:l=>.5*Math.exp(-Math.pow((l-440)/30,2))}
];
const TONES = [
 {id:"n", n:"Neutral glossy", base:[.985,.985,.975], ex:[1,1,1], dmax:2.1},
 {id:"w", n:"Warmtone fibre", base:[1,.975,.93], ex:[.94,1,1.1], dmax:2.0},
 {id:"c", n:"Cold, selenium toned", base:[.97,.98,1], ex:[1.05,1,.94], dmax:2.2},
 {id:"m", n:"Matt cotton rag", base:[.99,.98,.955], ex:[1,1,1.03], dmax:1.6}
];
const SCENES = [{id:"valley", n:"Valley with test strip"},{id:"night", n:"Arcade at night"},{id:"user", n:"Your photo"}];
const GRADE_R = [1.4,1.2,1.05,.9,.75,.6];
