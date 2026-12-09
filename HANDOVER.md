# Handover

This project was started in a cloud session that could not reach the owner's Windows PC. The owner wants the work
to continue locally. This note is everything a new session needs.

## What the owner wants

Priorities, in order:

1. **Good film simulation that takes advantage of their Sony.** Body is an **a7 V**, shooting **compressed raw**
   (ARW). Confirm the exact encoding from the files; Sony has used three raw encodings across generations.
2. **A Lightroom Classic plugin for their own PC**, personal use, not commercial. Lightroom Classic, current
   version. Windows. GPU is an **RTX 5070**. This is the immediate next build.
3. **A good iOS app.** Second priority. Source exists in `ios/`, never compiled.
4. Longer term: a camera app and a Lightroom plugin as products. The stated moat is emulating different black and
   white stocks in different chemistries by modelling the physics and chemistry.

Depth-based lens simulation (bokeh) was discussed and parked. Apple's Depth Pro 2 weights are research-licence only.

## What exists

| Path | What it is | State |
|---|---|---|
| `web/model.js` | The simulation model. Pure functions, runs in Node. **Reference implementation.** | Works, calibrated |
| `web/app.js` | Web app: optics, WebGL2 pipeline, plots, UI | Works |
| `web/build.py` | Assembles `web/index.html` from `template_head.html`, `model.js`, `app.js`, `parts_*.js` | Works |
| `web/index.html` | Built single-file web app. Open in a browser. | Works; checked headless only |
| `tools/cal.js`, `tools/cal2.js` | Print emergent development times, speeds and curves per stock and developer | Work |
| `tools/golden.js` | Generates the reference numbers used by the Swift tests | Works |
| `ios/ProcessCore/` | Swift port of the model, no Apple frameworks | Builds, tests pass on Linux |
| `ios/App/` | iPhone app: RAW capture, Metal renderer, SwiftUI | **Syntax-checked only, never compiled** |

Run `node tools/cal.js trix` to see the model's behaviour for a stock. Run `python web/build.py` from `web/` to
rebuild the page (it expects to run in that directory).

## How the model works

Units: mol/L, seconds, micrometres. The exposure coordinate `x` is log10 of the mean number of latent silver atoms
formed on a 1 um^2 crystal.

**Emulsion** (`deriveStock`). Each stock is a population of crystals: 9 size classes from a log-normal
distribution times 7 sensitivity classes. Crystal size and covering gain are back-solved from published-style
targets: RMS granularity (Siedentopf: variance = 0.434 D a / A), maximum density, silver coating weight. Tabular
stocks use area times a fixed thickness.

**Exposure**. Photon arrival is Poisson with mean proportional to crystal area times sensitivity. A response table
(`buildLUT`, 160 x 64) gives developed fraction as a function of exposure and development dose. Induction dose
falls with speck size; specks below the developer's threshold start much later (exponent 4 versus 2.4). Growth
after induction is first order. Channels: area-weighted fraction (density), mean developed-crystal area (grain),
mass-weighted fraction (silver consumed).

**Reciprocity**. A lone silver atom decays after `tauR` unless the next photon arrives:
`eta = 1 - exp(-(m + 2) * tauR / t)`. Applied per pixel, so long exposures lose shadows first.

**Bath** (`working`, `activity`). Each developer is its formula: primary and secondary agent, sulfite, chloride,
bromide, pH, buffer capacity. Activity = Langmuir adsorption of the primary agent x ionisation at local pH x
superadditive gain from the secondary x bromide restraint, with a saturating dependence on remaining reserve.
Temperature enters as Q10.

**Transport** (`bathSchedule`, `runPatch`). State per emulsion cell: reducing capacity R, released products P
(bromide and acid, 1:1 with silver), development dose A, fog dose Af. Each mole of silver reduced consumes R and
releases P; P lowers pH through the buffer capacity. A stagnant layer grows as sqrt(pi D t) between agitations,
saturating at 150 um, and sets the exchange rate with the tank. Agitation resets it. Tank volume gives bulk
depletion. On the GPU the same step runs across the image with neighbourhood coupling through mip-level blur, so
compensation and edge effects come out of the simulation.

**Silver and print**. Density = dmax x developed fraction x covering factor. Grain is noise in density with the
Siedentopf variance for the area one pixel covers on the film. Pyro stain adds grain-free printing density when
sulfite is low. The print is a logistic paper curve with ISO range set by grade, anchored so the metered mid grey
prints at 18% reflectance.

**Spectral response** (in `app.js`). RGB is expanded to three smooth bands, multiplied by filter transmission and
the stock's sensitivity curve, integrated, and normalised (through-the-lens metering). **This is the weakest part
of the model.** See "Spectral work" below.

**Lens** (in `app.js`). cos^4 and mechanical falloff, veiling flare, spherical-aberration glow, field softness,
lateral colour, distortion. No depth-dependent behaviour.

## What is fitted versus derived

Be straight with the owner about this; they care.

- **Fitted per stock**: one constant, absorption x quantum efficiency (`aw`), pinned so D-76 stock at normal
  contrast gives the stated ISO. Also `rate` (development rate), hand-set per stock.
- **Fitted globally**: agent rate constants `k`, adsorption constants `kad`, superadditive gains `S`, tuned until
  Tri-X landed near published times.
- **Fitted per developer**: `rq`, the smallest speck the developer will start on. Most of the speed difference
  between developers comes from this, so the direction is trustworthy and the magnitude is not.
- **Assumed**: coating weights, size and sensitivity spreads, crystal thickness for tabular stocks, the proprietary
  formulas (HC-110, Rodinal concentrate).
- **Emergent**: curve shape, toe, speed change with development, gradient versus time, compensation, highlight pH
  drift, exhaustion, fog growth, granularity change with developer.

Emergent results for Tri-X at 20 C, agitation every minute, 300 mL: D-76 stock 7:15 / ISO 402; D-76 1+1 11:21 /
399; Rodinal 1+50 14:05 / 402; HC-110 B 4:56 / 428; Xtol stock 8:20 / 490; Microphen stock 7:53 / 567; Perceptol
stock 11:52 / 326.

## Known weaknesses

- Rodinal 1+100 needs about 38 minutes with agitation and never reaches normal contrast on stand. Slower than
  practice; transport is probably still too stingy.
- Pyrocat-HD 1+1+200 never reaches normal contrast.
- Edge-effect reach is capped near 150 um by the stagnant-layer model. No millimetre-scale stand effects, no
  bromide streamers.
- Two-bath developers (Diafine) were dropped: the emulsion cannot carry enough agent from bath A for the model to
  develop properly, and it was not faked.
- The web version works at 1,536 px on the long side from 8-bit sRGB input with a "highlight headroom" guess.
  Raw input removes that guess.
- Sensor noise is not handled. On raw input it must not be developed as if it were scene detail.
- The real lens's falloff and distortion are already in the file; the simulated lens stacks on top.

## Next build: Windows processor and Lightroom Classic plugin

Lightroom Classic plugins are Lua and cannot touch pixels or add controls to the Develop module. So:

1. **Processor**: a Windows program that reads the ARW directly (linear sensor data, real shutter, aperture, ISO),
   runs the simulation on the GPU, shows a window with film, chemistry and print controls and a preview, and writes
   a 16-bit TIFF. Save the recipe with the output so it can be reopened.
2. **Plugin**: a thin `.lrplugin` folder. Adds a menu item under File > Plug-in Extras, passes the selected photo's
   original file path to the processor, waits, imports the result into the catalogue stacked with the original.
   It must never modify or delete existing photos. Suggest a throwaway catalogue for first tests.

The owner adds the plugin once in Lightroom's Plug-in Manager. Lightroom edits (crop, masks) are not carried over
when starting from the raw; that trade-off was explained and accepted implicitly, confirm if it matters.

Engine choice was not settled. There are now two copies of the model (JavaScript and Swift); a third is a
maintenance cost. A portable native core (for example Rust with wgpu, which can also serve iOS and the web later)
was the direction being considered. Whatever is chosen must reproduce `web/model.js`; port the reference tests.

What raw input should change in the pipeline:

- Drop the highlight-headroom expansion.
- Use real exposure metadata to put absolute lux-seconds on the film, and feed the real shutter time to the
  reciprocity model.
- Start from camera-native channels for the spectral step.
- Render grain at true scale for the simulated format at full resolution.
- Deal with sensor noise before development.

Ask the owner for sample ARWs if `samples/` is empty: one ordinary daylight frame, one with blown or near-blown
highlights, one long exposure.

## Spectral work (planned, not started)

RGB-to-spectrum is ill-posed and the three-band expansion cannot tell foliage from green paint. Agreed staging:

1. With raw ingest, replace the three bands with a proper smooth-spectrum reconstruction from camera-native
   channels. Still material-blind.
2. A learned prior. The target is only each sensitisation class's response per pixel, not a full spectrum. Public
   hyperspectral sets exist (ARAD_1K, ICVL, CAVE and others, 400-700 nm) but are small and believed to be
   research-licensed. **Licences were not checked.** Fine for personal use; a blocker to check before anything
   commercial.
3. The owner can build their own data: tripod pairs, one normal raw plus the same frame through a filter that makes
   sensor-plus-filter approximate a film's sensitivity (cyan or minus-red for ortho, deep blue for blue-sensitive).
4. The owner sometimes has access to **full-spectrum converted bodies, including a Fuji X-E3** (X-Trans, RAF
   files). Plan: hot-mirror filter for the visible reference, then long-pass filters near 665, 720 and 850 nm;
   subtract neighbours for bands. Average each 6x6 X-Trans tile, no demosaicing. Use white PTFE as the neutral
   reference since grey cards are not neutral in infrared. Fix focus manually across filters. Check the lens for
   infrared hotspots. Which filters the owner has is still unknown; ask.
5. Validate against real ortho and extended-red film shot alongside the Sony.

Extended-red stocks are currently cut off at 700 nm in the model.

## iOS app notes

`ios/README.md` has build steps (XcodeGen, Xcode 15+, iOS 17+). The owner has no Mac. Options discussed: GitHub
Actions macOS runners for the compile loop, then TestFlight (paid developer account) or sideloading from Windows.
No repo or developer account has been set up. First things to check on a device are listed in that README.

## Published web version

The web app was published as a private Claude artifact titled "Monochrome Process Simulator". The local
`web/index.html` is the same build.
