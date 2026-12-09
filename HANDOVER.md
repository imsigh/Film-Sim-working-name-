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

- **Fitted per stock**: absorption x quantum efficiency (`aw`), pinned so D-76 stock at normal contrast gives the
  stated ISO; a grain-area correction (`gk`), pinned so granularity at net density 1.0 in D-76 gives the stated RMS;
  and `rate` (development rate), fitted to the published D-76 / ID-11 stock time for Tri-X, HP5, FP4 and Pan F and
  carried over unvalidated for the other nine.
- **Fitted globally**: agent rate constants `k`, adsorption constants `kad`, superadditive gains `S`, originally
  tuned by hand until Tri-X landed near published times. Xtol's `S` and p-aminophenol's `k` were refitted by
  `tools/refit.js` in December 2026; the rest are as first tuned.
- **Fitted per developer**: `rq`, the smallest speck the developer will start on. Most of the speed difference
  between developers comes from this, so the direction is trustworthy and the magnitude is not.
- **Assumed**: coating weights, size and sensitivity spreads, crystal thickness for tabular stocks, the proprietary
  formulas (HC-110, Rodinal concentrate).
- **Emergent**: curve shape, toe, speed change with development, gradient versus time, compensation, highlight pH
  drift, exhaustion, fog growth, granularity change with developer.

Results for Tri-X at 20 C, agitation every minute, 300 mL, after the December 2026 review and refit (see "Model
review" below): D-76 stock 6:52 / ISO 402; D-76 1+1 11:14 / 433; Rodinal 1+50 13:00 / 424; HC-110 B 4:47 / 455;
Xtol stock 7:03 / 517; Microphen stock 7:46 / 586; Perceptol stock 11:47 / 345. The D-76 stock, Xtol and Rodinal
1+50 times are fitted; the speeds and the other times are emergent.

## Model review, December 2026

Run on the owner's PC before porting. Scripts were throwaway; the findings are what matters.

**Fixed: the development time step depended on step size.** `runPatch` and the GPU shader applied bath exchange and
then consumption, capping consumption at one emulsion-volume of developer per step. With at most 160 steps that put
a hard ceiling on the silver a dilute developer could reduce, whatever the time. Running the old code with 64x finer
steps moved Rodinal 1+100 from 38:00 to 27:08 and Pyrocat-HD 1+1+200 from "never" to 14:03; even D-76 stock moved
from 7:15 to 6:48. The step now solves exchange and consumption together (exact for consumption proportional to R)
in `SUB`=4 substeps, and at the normal step count agrees with the old code at 64x to about 1%. Both the model and
the shader in `app.js` were changed; the page was checked in a browser (shaders compile, picture renders).

Consequences:

- The two dilute-developer weaknesses previously listed here were mostly this artefact, not the chemistry.
- Speed differences between developers shrank. Pyrocat-HD went from ISO 497 to 400 and Rodinal 1+100 from 463 to
  408; that "compensation speed gain" was the starvation artefact.
- Pyrocat-HD came out too fast once the artefact was gone; its constants had been tuned against it.
- `ios/ProcessCore` and its reference numbers predate this review and no longer match `web/model.js`. The owner has
  set iOS aside; the port in progress is Rust (`crates/process-core`), paused at the data tables during this review.

**Fixed: the crystal population was under-resolved.** The 9 x 7 equal-probability classes cut off the tails of both
log-normals. Against a 768-class reference they were off by 11% (Tri-X) to 41% (Delta 3200) in normal time, and the
hand-set `rate` per stock was absorbing it. The classes are now 7 x 9 Gauss-Hermite nodes with weights: still 63
classes, within 1% of the reference in time and 0.01 in density for Tri-X, Delta 3200 and Pan F.

**Fixed: granularity missed its target.** At net density 1.0 in D-76 stock the model gave about 19% less RMS
granularity than the stock's stated figure (Tri-X 13.8 against 17), partly the missing tail above and mostly because
D-76's solvent factor was applied on top of a crystal size back-solved as if there were none. `calibrateStock` now
also pins a grain-area correction `gk` so emergent RMS in D-76 equals the stated figure, the same way `aw` is pinned
to ISO. All 13 stocks land on their stated RMS. Crystals are about 10% larger than before as a result.

**Refitted against published times.** The owner prefers published figures to their own darkroom times as targets.
`tools/refit.js` reproduces the fit and `tools/fit_check.js` prints the whole comparison. Fitted rows match exactly;
the rest are left to emerge:

| Stock, developer | Published | Model | Note |
|---|---|---|---|
| Tri-X, D-76 stock | 6:45 | 6:45 | fitted (`rate`) |
| Tri-X, D-76 1+1 | 9:45 | 11:01 | |
| Tri-X, Xtol stock | 7:00 | 7:00 | fitted (Xtol `S`) |
| Tri-X, HC-110 B | 3:45 | 4:40 | Kodak's figure is widely held to be short |
| Tri-X, Rodinal 1+50 | 13:00 | 13:00 | fitted (p-aminophenol `k`) |
| Tri-X, Rodinal 1+100 | 20:00 | 26:48 | |
| Tri-X, Pyrocat-HD 1+1+100 | 14:00 | 6:42 | **open**, see below |
| HP5, ID-11 stock | 7:30 | 7:30 | fitted (`rate`) |
| HP5, ID-11 1+1 | 13:00 | 11:42 | |
| HP5, Rodinal 1+25 / 1+50 | 6:00 / 11:00 | 7:36 / 13:27 | |
| FP4, ID-11 stock | 8:30 | 8:30 | fitted (`rate`) |
| FP4, ID-11 1+1 | 11:00 | 13:43 | |
| FP4, Perceptol stock | 9:00 | 13:35 | target from a secondary site |
| FP4, Microphen stock | 9:00 | 9:45 | target from a secondary site |
| Pan F, ID-11 stock | 6:30 | 6:30 | fitted (`rate`) |
| Pan F, ID-11 1+1 | 8:30 | 10:36 | |

Kodak rows use agitation every 30 s, the rest every minute. Kodak aims at a lower contrast than the model's normal
(average gradient 0.62), so its times should run a little shorter than the model's.

Open after the refit:

- **Pyrocat-HD is twice too fast** and no value of its `S` fixes it (S = 0 gives 7:41). Candidates not yet tested:
  catechol's rate constant was copied from hydroquinone; the model counts all stain as printing density when judging
  contrast; the formula entry has no bromide though the published formula has 1 g/L in part A.
- **Nine stocks have no published target yet** (T-Max 100 and 400, Delta 3200, Acros, Fomapan 400, Double-X,
  Retro 80S, Ortho Plus, the dry plate). Their `rate` was set to reproduce the pre-review time, not a real one.
- **Dilution costs too much time**: D-76 1+1 runs 13 to 25% long for three of four stocks, Rodinal 1+100 34% long.
- **HP5 in Rodinal runs about 25% long**, with p-aminophenol fitted to Tri-X.
- Several targets came through secondary sites and should be checked against the manufacturers' PDFs.

## Chemistry from measured values, December 2026 (supersedes parts of the sections above)

The owner asked for simulation from principles instead of targets, and named the combination that matters most:
**Acros in HC-110, then T-Max 400 in HC-110.** A literature search was run first; its report is at
`C:\Claude Projects\reports\Film development measured constants.md`, with notes beside it in `research_notes`.
Its finding: equilibrium, electrochemical and transport quantities are measured; absolute rate constants, adsorption
constants and superadditive gains are not published anywhere that could be read. `web/model.js` was changed
accordingly. Where the sections above describe `pH`, `dpH`, `beta`, `q10` or per-agent `kbr`, this section wins.

What changed:

- **Bath pH is computed** (`bathPH`, `bathOf`): charge balance over the acids and bases in each formula, Davies
  activity coefficients held at ionic strength 0.5. Working pH and buffering against the acid released by
  development come from it, as a 17-point table of pH against acid (`pHt`), which replaces the linear `beta`.
  Check: D-76's formula alone gives 8.65 against Ilford's 8.60 to 8.70; Rodinal 1+50 gives 11.4 against a forum
  figure of about 11.55. Where a maker publishes a stock pH (`pHm`) the bath is nudged to it; the nudge is under
  16 mmol/L except Perceptol (51 mmol/L of acid, its formula being a reconstruction) and HC-110 (below).
- **Bromide restraint is derived**, not set per agent: development is driven by the gap between the Ag/AgBr
  potential (59 mV lower per decade of bromide) and the developer's potential, zero below 80 mV and full above
  200 mV (Reinders and Beukers, in Mees 1942). One offset (`E_OFF`) places working developers on the potential
  scale, set from Evans and Hanson's measurement of D-76. The straight line between 80 and 200 mV is a
  simplification.
- **Temperature**: `q10` is gone. The surface reaction follows the primary agent's activation energy (metol 62,
  hydroquinone 68 kJ/mol, Sugai and Furuichi 1953; 65 assumed for the rest) and diffusion follows water (19 kJ/mol).
  Nothing is fitted to temperature, and Kodak's Tri-X times at 65 and 75 F come out within 3% (D-76 stock).
- **Concentration laws**: p-aminophenol first order and hydroquinone half order, both measured; metol and
  phenidone keep an assumed saturating curve.
- **pKa values** are the measured ones.
- **HC-110** is now Example 1 of US 3,552,969 scaled to the syrup's density. It carries about nine times the
  sulfite and five times the bromide of the old guess. Its pH cannot be computed (the example as read gives 7.6;
  the safety data sheet says 9.0 for the concentrate), so it is anchored at 9.0. This is the least certain pH in
  the set and the first thing to measure if the owner ever puts a meter in dilution B.
- **Pyrocat-HD** uses Sandy King's formula including its bromide; **Xtol** and **Microphen** use the patent example
  and ID-68.

- **HC-110 (2019 formula)** is a second, PROVISIONAL entry (`hc19`), because that is what the owner uses. It is a
  different mixture: potassium sulfite, borax and hydroxide instead of amine and sulfur dioxide. Amounts are taken
  from where the ranges on two safety data sheets overlap (Kodak Alaris 2021, Photo Systems 2024) and could each be
  off by a third. Check: that composition computes to pH 9.06 against the sheet's 9.0. Its gain is fitted to the
  same published times as the syrup, on the reported statement that times are unchanged. The owner can measure the
  pH of dilution B (fresh, and after a roll); that reading should replace the anchor. The model predicts the new
  formula is much more weakly buffered in dilution B than the old one, which is the thing a used-bath reading tests.

Still fitted (see `tools/refit.js`): one `rate` per stock (D-76 stock time; now also T-Max 400, T-Max 100 and Acros
from their data sheets), Xtol `S`, HC-110 `S` (T-Max 400 and Acros in dilution B together), Microphen `S`,
p-aminophenol `k`. Still assumed: metol and phenidone `k` and `kad`, `n0`, `rq`, D-76's `S`, the solvent factor.

Result (`node tools/fit_check.js`, model/published): Acros HC-110 B 4:52 against 4:30 (1.08); T-Max 400 HC-110 B
5:05 against 5:30 (0.92); HP5 and Pan F in HC-110 B 1.12; Tri-X 1.34 against Kodak's 3:45, which is widely held to
be too short. D-76 1+1 runs 7 to 22% long on six stocks (HP5 8% short). Rodinal 1+25 is now right (1.03) but 1+50
on HP5 is 1.27 and 1+100 on Tri-X is 1.42. Pyrocat-HD is worse: 0.37.

Open after this pass:

- Dilution still costs too much time. The likely missing piece is the rise in pH on dilution, which the capped
  activity model cannot produce for sulfite developers; a measured pH of D-76 at 1+1 and 1+3 would settle it.
- Pyrocat-HD is 2.7 times too fast. Its bromide is too little to matter. Suspects: catechol's rate constant is
  copied from hydroquinone, and with 1 mmol/L sulfite the oxidation products stay in the bath, which the model
  ignores.
- Chloride is still treated as a silver solvent. The solubility arithmetic says it cannot be one beside that much
  sulfite; its effect must be kinetic.
- The Acros times are for the original Acros and its HC-110 row (at EI 80) was read from displaced table text.
- The swollen emulsion thickness (15 um) and stagnant layer (150 um) are at the low end of what was found.
- `ios/ProcessCore` and `crates/process-core` are both stale against this model.

## Known weaknesses

- Stand development in Rodinal 1+100 still falls short of normal contrast (G 0.58 at the agitated normal time).
- Pyrocat-HD runs twice too fast and is not fixable by its fitted constant (see "Model review").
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

## Spectral work (first stage done December 2026)

**Done:** the three ad hoc bands are replaced by a smooth-spectrum reconstruction. Each pixel's linear sRGB colour
stands for a reflectance spectrum built from three basis spectra (Mallett and Yuksel 2019), lit by D65; the film sees
that spectrum through the filter and its own sensitivity. Because the reconstruction is linear in r, g and b, the
integral still reduces to three weights, so the shader is unchanged. The basis is derived in
`tools/spectral_basis.js` from the CIE 1931 observer and D65 tables (`tools/cie_1931_d65_5nm.json`, from the
CVRL database) and stored as `BASIS` in `web/parts_data.js`. It was written from the paper. The owner looked at
spektrafilm (GPLv3) and chose not to take its code, so this project carries no licence obligation from it; do not
copy from it. This removes the need for the camera's spectral sensitivities and for a hyperspectral set at this
stage. It works on colour-managed RGB, so raw ingest must convert camera RGB to linear sRGB (or a wider space with
its own basis) first. Still material-blind, and wrong for narrow-band light.

Not done: the film sensitivity curves are still hand-drawn points, not digitised from data sheets; the filter
curves are idealised (red 25 comes out at 2.4 stops on panchromatic film where the published factor is 3);
colours outside sRGB are not handled.

The three-band expansion could not tell foliage from green paint, and neither can this. Remaining staging:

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
