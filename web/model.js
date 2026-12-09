/* ===== Monochrome Process Simulator model: emulsion, exposure, development chemistry. Pure functions, no DOM. ===== */
const LUT_W=160, LUT_H=64, X_MIN=-2.5, X_MAX=3.5, A_MAX=12, NMAX=40;
const HE=15;            // swollen emulsion thickness, um
const DR=800;           // diffusion coefficient of developing agents in the bath, um^2/s
const DP=2000;          // diffusion coefficient of bromide and acid, um^2/s
const DSAT=150;         // free convection stops the stagnant layer growing much past this, um
const PHOT=1e4;         // photons per um^2 per lux-second, daylight 400-700 nm
const GREF=.62;         // average gradient taken as "normal"
const FILM_AREA=.055;   // m^2 of film per tank load (one 135-36 roll)
const SUB=4;            // reaction substeps per schedule step. Numerical, not physical: 4 agrees with 64x finer stepping to about 1%.
// The crystal population is a log-normal in size times a log-normal in sensitivity, sampled at these standard-normal
// nodes with these probabilities. The nodes are Gauss-Hermite: 7 x 9 of them land within 1% of a 768-class
// reference for normal time and 0.01 in density, where 9 x 7 equal-probability quantiles were off by 11% (Tri-X) to
// 41% (Delta 3200) in time because they cut off the tails of both distributions.
const ZQ=[-3.7504397177,-2.3667594107,-1.1544053947,0,1.1544053947,2.3667594107,3.7504397177],                  // size
      WQ=[.000548268856,.03075712397,.2401231786,.4571428571,.2401231786,.03075712397,.000548268856];
const ZS=[-4.5127458634,-3.2054290029,-2.0768479787,-1.0232556638,0,1.0232556638,2.0768479787,3.2054290029,4.5127458634],   // crystal-to-crystal sensitivity
      WS=[.00002234584401,.002789141321,.04991640677,.2440975029,.4063492063,.2440975029,.04991640677,.002789141321,.00002234584401];
const NQ=ZQ.length*ZS.length;

// Physical chemistry used below. Measured or handbook unless a comment says otherwise.
const RGAS=8.314;       // J/mol/K
const EDIFF=19;         // activation energy of diffusion in water near 20 C, kJ/mol (from the viscosity of water)
const E_AGBR=.0713;     // standard potential of the Ag/AgBr electrode, V (CRC). Each decade of bromide lowers it 59 mV.
const BR_SAT=7e-7;      // bromide in equilibrium with silver bromide alone, mol/L (square root of the solubility product)
const DE_MIN=.08;       // development starts once the silver electrode sits this far above the developer, V (Reinders and Beukers: 70-100 mV)
const DE_FULL=.20;      // working developers run at up to about this margin, V (same source). Between the two the rate is taken as linear.
const E_OFF=-.21;       // a working developer sits this far below its agent's equimolar potential because sulfite keeps the
                        // oxidised form scarce, V. One number, set from Evans and Hanson's measured potential of D-76
                        // (-0.259 V against calomel, in Mees 1942); their other developers land within about 70 mV of it.
const CREF=.05;         // concentration at which an agent's k is quoted, mol/L
const AMAX=.3, NPH=17;  // the bath's pH is tabulated against acid released, 0 to AMAX mol/L, at NPH points

// Acid-base systems. z: charge of the fully protonated form. pK: successive acid constants at 25 C and zero ionic
// strength (handbook; diethanolamine and ethanolamine from NIST; agents as in AGENTS). Metol's first constant is
// inferred from the base constant in Mees 1942.
const ACID={
  so3:{z:0,pK:[1.86,7.2]}, bor:{z:0,pK:[9.24]}, co3:{z:0,pK:[6.35,10.33]}, dea:{z:1,pK:[8.88]}, mea:{z:1,pK:[9.5]},
  metol:{z:1,pK:[6.0,10.4]}, pap:{z:1,pK:[5.48,10.3]}, hq:{z:0,pK:[9.85,11.4]}, cat:{z:0,pK:[9.3,13]}, phen:{z:0,pK:[9.35]}, asc:{z:0,pK:[4.1,11.6]}
};
// Developing agents.
// k: rate constant (dose units per second at CREF, fully active form). FITTED OR ASSUMED: no absolute rate constant
//    for any agent was found in the literature, only relative scales that depend on the emulsion.
// pKa of the developing anion: measured (Mees 1942; phenidone from Horrobin, Ramsay and Mason 1963).
// ord: order in concentration. Measured for p-aminophenol (first order from M/20 to M/320) and hydroquinone (0.5 to
//    0.6, James); catechol is assumed to follow hydroquinone. Where there is no ord the agent uses a saturating
//    adsorption curve with half-saturation kad (mol/L), which is ASSUMED: no adsorption constant has been published.
// n0: activity of the un-ionised form relative to the anion. ASSUMED.
// Ea: activation energy, kJ/mol. Measured for metol and hydroquinone (Sugai and Furuichi 1953: 0.64 and 0.70 eV);
//    65 for the others is an assumption in the same range.
// e0, en: potential of the equimolar couple at pH 0 (V) and electrons transferred, for agents that act as the primary.
//    Metol and p-aminophenol: Fieser, in Mees 1942. Phenidone: one-electron half-wave potential (Horrobin et al.,
//    from the abstract only).
const AGENTS={
  metol:{n:"metol",k:.53,kad:.02,pKa:10.4,n0:.3,Ea:62,e0:.688,en:2},
  phen:{n:"phenidone",k:5.9,kad:.002,pKa:9.35,n0:.15,Ea:65,e0:.688,en:1},
  pap:{n:"p-aminophenol",k:.205,ord:1,pKa:10.3,n0:.05,Ea:65,e0:.728,en:2},
  hq:{n:"hydroquinone",k:.2,ord:.5,pKa:9.85,n0:0,Ea:68},
  cat:{n:"catechol",k:.2,ord:.5,pKa:9.3,n0:0,Ea:68},
  asc:{n:"ascorbate",k:.02,ord:1,pKa:11.6,n0:.02,Ea:65}
};
// Stock solutions in mol/L. agents: developing agents, primary first. mix: the other acids and bases (keys of ACID).
// na: strong cations minus strong anions, which with the acids and bases fixes the pH. salt: neutral salt, for ionic
// strength only. kbr: bromide. pHm: measured pH of the stock where the maker publishes one; the bath is then assumed
// to hold whatever undeclared acid or alkali brings the computed pH to that figure. Developers without pHm run at
// the computed pH. Working pH, its change on dilution and the buffering against acid from development all come out
// of bathPH; none is set by hand.
// S: superadditive gain of the primary agent while the secondary regenerates it. FITTED OR ASSUMED: no measured gain
// or regeneration rate was found. rq: smallest latent-image speck the developer will start on, relative to
// metol-hydroquinone (lower = more speed). ASSUMED, guided by the makers' speed statements.
// Fitted by tools/refit.js: Xtol's S (Tri-X, Kodak F-4017), S of both HC-110 entries (T-Max 400 and Acros in dilution B), Microphen's S
// (FP4 Plus and Pan F Plus, Ilford sheets),
// p-aminophenol's k (Tri-X in Rodinal 1+50, Massive Dev Chart). Pyrocat-HD is not fitted and is known to run fast.
const DEVS=[
 {id:"d76", n:"D-76 / ID-11", agents:{metol:.0116,hq:.0454}, mix:{so3:.7934,bor:.021}, na:1.5857, salt:.006, kbr:0, cl:0, pHm:8.65, S:0.9, rq:1, stainY:0,
  formula:"Metol 2 g, hydroquinone 5 g, sulfite 100 g, borax 2 g per litre. Ilford's specification for the stock is pH 8.60 to 8.70.",
  note:"Metol does the work and hydroquinone regenerates it. So much sulfite that it etches the grain: fine grain, moderate sharpness.",
  dil:[{l:"Stock",f:1},{l:"1+1",f:.5},{l:"1+3",f:.25}]},
 {id:"d23", n:"D-23", agents:{metol:.0436}, mix:{so3:.7934}, na:1.5432, salt:.022, kbr:0, cl:0, S:0, rq:1, stainY:0,
  formula:"Metol 7.5 g, sulfite 100 g per litre. No published pH; the model computes it.",
  note:"Two ingredients. No hydroquinone to regenerate the metol, so it runs down in dense areas and holds highlights.",
  dil:[{l:"Stock",f:1},{l:"1+1",f:.5},{l:"1+3",f:.25}]},
 // Rodinal: p-aminophenol and hydroxide from an Agfa safety data sheet (4.1% and 2.7% by weight, density 1.386),
 // second-hand. The sulfite figure is a rough estimate from the classic recipe.
 {id:"rod", n:"Rodinal", agents:{pap:.52}, mix:{so3:2.5}, na:5.667, salt:0, kbr:0, cl:0, S:0, rq:1.3, stainY:0,
  formula:"p-Aminophenol about 0.5 mol/L with a small excess of hydroxide in the concentrate. Almost unbuffered once diluted.",
  note:"High pH, tiny reserve. Each highlight uses up its own developer and acidifies itself between agitations.",
  dil:[{l:"1+25",f:1/26},{l:"1+50",f:1/51},{l:"1+100",f:1/101}]},
 // HC-110: Example 1 of the patent (US 3,552,969) scaled to the syrup's density of 1.24. Every component then falls
 // inside the weight ranges on Kodak's 2016 safety data sheet except diethanolamine, which the sheet lists lower.
 // The patent text was read from a degraded scan. This is the pre-2019 syrup.
 // Its pH cannot be computed from these figures: it hangs on the small excess of amine over sulfur dioxide, and the
 // example as read gives 7.6 where the safety data sheet states 9.0 for the concentrate. pHm is that 9.0, which no
 // one has published for the working solution, so HC-110's pH is the least certain of the set.
 {id:"hc", n:"HC-110 (old syrup)", agents:{phen:.056,hq:1.07}, mix:{so3:3.59,dea:5.43,mea:1.61}, na:-.158, salt:0, kbr:.158, cl:0, pHm:9.0, S:2.52, rq:1.03, stainY:0,
  formula:"Syrup: hydroquinone 1.07, a phenidone-type agent 0.056, sulfur dioxide 3.6, diethanolamine 5.4, ethanolamine 1.6, bromide 0.16 mol/L (patent example). Kodak states pH 9.0 for the concentrate; none is published for the working solution.",
  note:"Amine-buffered and bromide-restrained from the start: clean, low fog, little compensation.",
  dil:[{l:"B (1+31)",f:1/32},{l:"H (1+63)",f:1/64}]},
 // HC-110 as sold since 2019, a different mixture: potassium sulfite, borax and hydroxide in place of the amine and
 // sulfur dioxide. PROVISIONAL. Amounts are picked from where the weight ranges on two safety data sheets overlap
 // (Kodak Alaris 2021; Photo Systems 2024): hydroquinone 12.5%, potassium sulfite 20%, borax pentahydrate 3%,
 // potassium hydroxide 0.9%, sodium bromide 2%, diethanolamine 1%, Dimezone S 0.5%. The ranges are wide, so each
 // figure could be off by a third or more. Density is taken as 1.25 from the solids content; the 2024 sheet prints
 // 1.07, which does not fit a liquid that is nearly half dissolved solids. pHm is the 9.0 that sheet gives for the
 // concentrate (the 2021 sheet says 9.9); it also gives 9.3 "in solution" without saying at what dilution.
 // Kodak is reported to say times are unchanged from the syrup, so S is fitted to the same published times.
 {id:"hc19", n:"HC-110 (2019 formula)", agents:{phen:.030,hq:1.42}, mix:{so3:1.58,bor:.515,dea:.119}, na:3.617, salt:.243, kbr:.243, cl:0, pHm:9.0, S:1.1, rq:1.03, stainY:0,
  formula:"Provisional, from safety data sheet ranges: hydroquinone 1.4, Dimezone S 0.03, potassium sulfite 1.6, borax 0.13, bromide 0.24 mol/L of concentrate. Stated pH 9.0 (concentrate).",
  note:"Borax-buffered where the old syrup was amine-buffered, with less sulfite and more bromide in the working solution.",
  dil:[{l:"B (1+31)",f:1/32},{l:"H (1+63)",f:1/64}]},
 // Xtol: Example 1 of US 5,756,271. That the product matches the example is a common inference, not Kodak's statement.
 {id:"xtol", n:"Xtol", agents:{phen:.001,asc:.0606}, mix:{so3:.711,bor:.029}, na:1.474, salt:0, kbr:0, cl:0, pHm:8.2, S:2.53, rq:0.85, stainY:0,
  formula:"Sodium isoascorbate 12 g, Dimezone-S 0.2 g, sulfite 85 g, metabisulfite 3.5 g, metaborate 4 g per litre. Kodak's specification is pH 8.15 to 8.25.",
  note:"A phenidone-type agent regenerated by ascorbate. Develops small latent-image specks, so it finds real shadow speed.",
  dil:[{l:"Stock",f:1},{l:"1+1",f:.5}]},
 {id:"mic", n:"Microphen / ID-68", agents:{phen:.0008,hq:.0454}, mix:{so3:.674,bor:.1057}, na:1.3847, salt:.0084, kbr:.0084, cl:0, pHm:8.8, S:1.59, rq:0.75, stainY:0,
  formula:"ID-68: phenidone 0.13 g, hydroquinone 5 g, sulfite 85 g, borax 7 g, boric acid 2 g, bromide 1 g per litre. Ilford's specification for Microphen is pH 8.67 to 8.93.",
  note:"Phenidone develops the smallest specks. The usual choice for pushing.",
  dil:[{l:"Stock",f:1},{l:"1+1",f:.5}]},
 // Perceptol: the formula is a reconstruction; only the pH is Ilford's.
 {id:"perc", n:"Perceptol / Microdol-X", agents:{metol:.029}, mix:{so3:.7934}, na:1.5578, salt:.52, kbr:0, cl:.51, pHm:7.75, S:0, rq:1.25, stainY:0,
  formula:"Reconstruction: metol 5 g, sulfite 100 g, sodium chloride 30 g per litre. Ilford's specification is pH 7.68 to 7.82.",
  note:"Low activity plus chloride. Fine grain at the cost of speed.",
  dil:[{l:"Stock",f:1},{l:"1+3",f:.25}]},
 // Pyrocat-HD: Sandy King's formula, parts A and B taken together before dilution.
 {id:"pyro", n:"Pyrocat-HD", agents:{phen:.0123,cat:.454}, mix:{so3:.105,co3:5.43}, na:10.965, salt:.0084, kbr:.0084, cl:0, S:1.2, rq:1.1, stainY:.35,
  formula:"A: catechol 50 g, phenidone 2 g, metabisulfite 10 g, bromide 1 g per litre. B: potassium carbonate 750 g per litre. No published working pH; the model computes it.",
  note:"With almost no sulfite to mop it up, oxidised catechol tans the gelatin and stains it in proportion to the silver. Very small reserve, so it compensates.",
  dil:[{l:"1+1+100",f:1/102},{l:"1+1+200",f:1/202}]}
];
const AGIT=[
 {id:"rot", n:"Continuous (rotary)", mode:"cont"},
 {id:"a30", n:"Every 30 s", mode:"int", I:30},
 {id:"a60", n:"Every minute", mode:"int", I:60},
 {id:"a180", n:"Every 3 minutes", mode:"int", I:180},
 {id:"semi", n:"Semi-stand (once, halfway)", mode:"semi"},
 {id:"stand", n:"Stand", mode:"stand"}
];
// Measurable targets per stock: iso (true speed), rms (diffuse granularity x1000), dmax, coat (g silver per m^2),
// sg (log-normal width of crystal size), tab (tabular crystal thickness in um, 0 = three-dimensional crystals),
// sq (log-normal spread of sensitivity from crystal to crystal and with depth in the coating),
// r (silver atoms in a readily developable speck), tauf (fog resistance), tauR (lifetime of a single latent silver atom, s).
// rate: development rate, fitted by tools/refit.js so that D-76 stock reaches normal contrast in the published time
// (Tri-X, T-Max 400, T-Max 100: Kodak F-4017, F-4043, F-4016; HP5, FP4, Pan F: Ilford sheets; Acros: Fuji AF3-083E,
// which is the original Acros, the Acros II sheet not having been read). The other six stocks have no published
// time checked yet; their rate reproduces the time the model gave before the December 2026 review.
const STOCKS=[
 {id:"trix", n:"Kodak Tri-X 400", iso:400, box:400, rms:17, dmax:2.8, coat:3.5, sg:0.3, sq:1.5, tab:0, r:4, tauf:14, tauR:2, rate:0.952, hal:.035, sc:.18, sp:"pan",
  note:"Three-dimensional crystals with a wide spread of sizes. The big ones give speed, the small ones stretch the scale."},
 {id:"hp5", n:"Ilford HP5 Plus", iso:400, box:400, rms:16, dmax:2.7, coat:3.5, sg:0.33, sq:1.6, tab:0, r:4, tauf:14, tauR:2, rate:1.148, hal:.035, sc:.2, sp:"pan",
  note:"Close to Tri-X with a slightly wider size spread: softer gradation, very pushable."},
 {id:"tmy", n:"Kodak T-Max 400", iso:400, box:400, rms:10, dmax:3.0, coat:2.6, sg:0.25, sq:1.35, tab:.13, r:4, tauf:16, tauR:5, rate:0.606, hal:.03, sc:.12, sp:"panT",
  note:"Thin tabular crystals: a lot of light-catching area per gram of silver, narrow size spread, short toe."},
 {id:"tmx", n:"Kodak T-Max 100", iso:100, box:100, rms:8, dmax:3.1, coat:2.0, sg:0.2, sq:1.2, tab:.1, r:4, tauf:18, tauR:6, rate:0.558, hal:.025, sc:.08, sp:"panT",
  note:"Small tabular crystals, nearly all one size. Steep and sensitive to development changes."},
 {id:"fp4", n:"Ilford FP4 Plus", iso:125, box:125, rms:11, dmax:2.9, coat:2.8, sg:0.27, sq:1.35, tab:0, r:4, tauf:16, tauR:2.5, rate:0.581, hal:.03, sc:.12, sp:"pan",
  note:"Medium-speed three-dimensional crystals with a classic tonal scale."},
 {id:"panf", n:"Ilford Pan F Plus", iso:50, box:50, rms:9, dmax:3.1, coat:2.4, sg:0.2, sq:0.95, tab:0, r:4, tauf:18, tauR:2, rate:0.5, hal:.025, sc:.08, sp:"pan",
  note:"Small crystals of nearly one size, so they all cross threshold together: steep."},
 {id:"d3200", n:"Ilford Delta 3200", iso:1000, box:3200, rms:23, dmax:2.4, coat:3.8, sg:0.38, sq:1.7, tab:.16, r:4, tauf:9, tauR:3, rate:1.529, hal:.04, sc:.28, sp:"panT",
  note:"Large tabular crystals, true speed near ISO 1000. Box speed is a push: expect fog and empty shadows."},
 {id:"acros", n:"Fuji Neopan Acros 100 II", iso:100, box:100, rms:7, dmax:3.0, coat:2.0, sg:0.2, sq:1.25, tab:.1, r:4, tauf:18, tauR:60, rate:0.542, hal:.025, sc:.08, sp:"orthopan",
  note:"Orthopanchromatic. Latent image is unusually stable, so long exposures need almost no correction."},
 {id:"foma4", n:"Fomapan 400", iso:250, box:400, rms:19, dmax:2.4, coat:3.4, sg:0.36, sq:1.6, tab:0, r:4, tauf:10, tauR:.7, rate:1.655, hal:.09, sc:.25, sp:"xred",
  note:"True speed near ISO 250. Weak anti-halation layer and poor reciprocity. Extended red."},
 {id:"xx", n:"Eastman Double-X 5222", iso:250, box:250, rms:14, dmax:2.7, coat:3.2, sg:0.3, sq:1.45, tab:0, r:4, tauf:14, tauR:2, rate:1.04, hal:.05, sc:.16, sp:"pan",
  note:"Cinema negative. Tight grain for its speed with some halation."},
 {id:"r80s", n:"Rollei Retro 80S", iso:80, box:80, rms:8, dmax:3.3, coat:2.2, sg:0.18, sq:0.8, tab:0, r:4, tauf:18, tauR:2, rate:1.144, hal:.02, sc:.06, sp:"xred",
  note:"Aerial-film emulsion, extended red, nearly monodisperse crystals. Steep."},
 {id:"ortho", n:"Ilford Ortho Plus", iso:80, box:80, rms:9, dmax:3.0, coat:2.4, sg:0.24, sq:1.25, tab:0, r:4, tauf:18, tauR:2, rate:0.926, hal:.03, sc:.1, sp:"ortho",
  note:"Orthochromatic: blind to red. Reds go black, skies go pale."},
 {id:"plate", n:"Blue-sensitive dry plate", iso:12, box:12, rms:7, dmax:2.9, coat:3, sg:0.26, sq:1.1, tab:0, r:5, tauf:18, tauR:1, rate:0.905, hal:.12, sc:.1, sp:"blue",
  note:"Unsensitised silver bromide on glass. Sees only blue and violet. No anti-halation backing."}
];

/* ---------- emulsion ---------- */
function deriveStock(st,again){
  if(st.cls&&!again) return st;
  st.luts={};
  // Siedentopf: sigma^2 = 0.434 D a / A. gk corrects the grain area so that the granularity that comes out of
  // development matches the stated figure (see calibrateStock); 1 until calibrated.
  const s=st.sg, Aeff=Math.pow(st.rms/1000,2)*1810/.434*(st.gk||1);
  let d0, phi;
  if(st.tab){ phi=st.dmax*6.47*st.tab/(.434*1.741*st.coat); d0=Math.sqrt(Aeff/(phi*.785*Math.exp(6*s*s))); }
  else { d0=Math.cbrt(Aeff*.2246*st.coat/(st.dmax*Math.exp(8.5*s*s))); }
  st.d0=d0;
  st.cls=[]; ZQ.forEach((z,i)=>ZS.forEach((zs,j)=>{ const d=d0*Math.exp(s*z), a=st.tab?.785*d*d:d*d, v=st.tab?a*st.tab:.52*d*d*d; st.cls.push({d,a,v,q:Math.exp(st.sq*zs),p:WQ[i]*WS[j]}); }));
  st.sumA=st.cls.reduce((t,c)=>t+c.p*c.a,0); st.sumV=st.cls.reduce((t,c)=>t+c.p*c.v,0);   // mean projected area and volume of a crystal
  st.N=st.coat*1.741/(6.47*st.sumV);                             // crystals per um^2
  st.phi=st.dmax/(.434*st.N*st.sumA);                            // covering gain of developed silver over the crystal's own shadow
  st.aMed=st.tab?.785*d0*d0:d0*d0;
  st.agConc=st.coat/107.87/(HE*1e-6)/1000;                       // mol silver per litre of swollen emulsion
  // Poisson table: probability of n latent atoms given mean m1*a
  st.pois=new Float64Array(LUT_W*NQ*(NMAX+1));
  for(let i=0;i<LUT_W;i++){ const m1=Math.pow(10,X_MIN+(X_MAX-X_MIN)*i/(LUT_W-1));
    for(let k=0;k<NQ;k++){ const m=m1*st.cls[k].a*st.cls[k].q, o=(i*NQ+k)*(NMAX+1); let lp=-m, tail=1-Math.exp(-m);
      for(let n=1;n<NMAX;n++){ lp+=Math.log(m)-Math.log(n); const pr=Math.exp(lp); st.pois[o+n]=pr; tail-=pr; }
      st.pois[o+NMAX]=Math.max(tail,0); } }
  // absorption x quantum efficiency, fitted so the ISO speed point lands on the stated speed
  const ref=buildLUT(st,1,.3), dOf=(x,A)=>st.dmax*lutAt(ref,x,A)[0];
  const xAt=(A,D)=>{ let lo=X_MIN,hi=X_MAX; for(let i=0;i<40;i++){ const m=(lo+hi)/2; dOf(m,A)<D?lo=m:hi=m; } return (lo+hi)/2; };
  let lo=.2,hi=A_MAX; for(let i=0;i<30;i++){ const A=(lo+hi)/2, x1=xAt(A,.1); ((dOf(x1+1.5,A)-.1)/1.5<GREF)?lo=A:hi=A; }
  st.aw=Math.pow(10,xAt((lo+hi)/2,.1))/(PHOT*.8/st.iso);
  return st;
}
// LUT over (log10 mean latent atoms on a 1 um^2 crystal, development dose).
// Channels: area-weighted developed fraction, mean developed-crystal area (um^2), silver-mass-weighted developed fraction.
function buildLUT(st,rq,etch){
  const out=new Float32Array(LUT_W*LUT_H*4), g=new Float64Array(NQ*(NMAX+1)), tind=new Float64Array(NMAX+1);
  for(let n=1;n<=NMAX;n++) tind[n]= n===NMAX?0 : (n-etch>0?.25*Math.pow(st.r*rq/(n-etch),n-etch<st.r*rq?4:2.4):1e9);
  const aMax=st.cls.reduce((t,c)=>Math.max(t,c.a),0);
  for(let j=0;j<LUT_H;j++){ const A=A_MAX*Math.pow(j/(LUT_H-1),2);
    for(let k=0;k<NQ;k++){ const tg=st.cls[k].d/st.d0; for(let n=1;n<=NMAX;n++) g[k*(NMAX+1)+n]=1-Math.exp(-Math.max(A-tind[n],0)/tg); }
    for(let i=0;i<LUT_W;i++){ let fa=0,fa2=0,fm=0;
      for(let k=0;k<NQ;k++){ const o=(i*NQ+k)*(NMAX+1), og=k*(NMAX+1); let F=0; for(let n=1;n<=NMAX;n++) F+=st.pois[o+n]*g[og+n];
        const c=st.cls[k]; fa+=c.p*c.a*F; fa2+=c.p*c.a*c.a*F; fm+=c.p*c.v*F; }
      const q=(j*LUT_W+i)*4; out[q]=fa/st.sumA; out[q+1]=fa>1e-12?fa2/fa:aMax; out[q+2]=fm/st.sumV; out[q+3]=1; } }
  return out;
}
function lutAt(L,x,A){
  const u=Math.min(Math.max((x-X_MIN)/(X_MAX-X_MIN),0),1)*(LUT_W-1), v=Math.sqrt(Math.min(Math.max(A,0),A_MAX)/A_MAX)*(LUT_H-1);
  const i=Math.min(Math.floor(u),LUT_W-2), j=Math.min(Math.floor(v),LUT_H-2), fu=u-i, fv=v-j, r=[0,0,0];
  for(let c=0;c<3;c++){ const a=L[(j*LUT_W+i)*4+c], b=L[(j*LUT_W+i+1)*4+c], d=L[((j+1)*LUT_W+i)*4+c], e=L[((j+1)*LUT_W+i+1)*4+c];
    r[c]=(a+(b-a)*fu)*(1-fv)+(d+(e-d)*fu)*fv; }
  return r;
}

/* ---------- bath ---------- */
// pH of a solution from its composition: charge balance over the acid-base systems in tot (mol/L each), with na the
// strong cations less strong anions. Activity coefficients are Davies, held at an ionic strength of 0.5 above that,
// which is crude for full-strength sulfite developers (hence pHm above) and good once they are diluted.
function bathPH(tot,na,salt){
  let I=Math.abs(na)+(salt||0), pH=7;
  for(let it=0;it<5;it++){
    const i=Math.min(I,.5), sq=Math.sqrt(i), fI=.509*(sq/(1+sq)-.3*i), g1=Math.pow(10,-fI); let I2=0;
    const q=p=>{ const h=Math.pow(10,-p)/g1, oh=1e-14/(Math.pow(10,-p)*g1); let c=na+h-oh; I2=Math.abs(na)+2*(salt||0)+h+oh;
      for(const k in tot){ const a=ACID[k]; let t=1, sum=1, zs=a.z, z2=a.z*a.z;
        for(let j=1;j<=a.pK.length;j++){ const zb=a.z-j, za=zb+1; t*=Math.pow(10,p-(a.pK[j-1]-fI*(zb*zb-za*za))); sum+=t; zs+=t*zb; z2+=t*zb*zb; }
        c+=tot[k]*zs/sum; I2+=tot[k]*z2/sum; }
      return c; };
    let lo=1, hi=14.5; for(let n=0;n<44;n++){ const m=(lo+hi)/2; q(m)>0?lo=m:hi=m; }
    pH=(lo+hi)/2; q(pH); I=I2/2;
  }
  return pH;
}
// Composition of a developer at dilution factor f, and its pH as acid from development accumulates.
function bathOf(dv,f){
  dv._b=dv._b||{}; if(dv._b[f]) return dv._b[f];
  const stock=Object.assign({},dv.mix,dv.agents), at=(g,acid)=>{ const t={}; for(const k in stock) t[k]=stock[k]*g; return bathPH(t,(dv.na+dv._adj)*g-acid,(dv.salt+dv.kbr)*g+acid); };
  if(dv._adj===undefined){ dv._adj=0;
    if(dv.pHm){ let lo=-1, hi=1; for(let n=0;n<40;n++){ dv._adj=(lo+hi)/2; at(1,0)<dv.pHm?lo=dv._adj:hi=dv._adj; } } }
  const pHt=new Float32Array(NPH); for(let i=0;i<NPH;i++) pHt[i]=at(f,AMAX*Math.pow(i/(NPH-1),2));
  return dv._b[f]={pHt, pH:pHt[0], adj:dv._adj, pHstock:at(1,0)};
}
function pHat(pHt,acid){ const u=Math.sqrt(Math.min(Math.max(acid,0),AMAX)/AMAX)*(NPH-1), i=Math.min(Math.floor(u),NPH-2); return pHt[i]+(pHt[i+1]-pHt[i])*(u-i); }
// How the rate of an agent scales with its concentration (see AGENTS).
function conc(a,c){ return a.ord?a.k*Math.pow(CREF,1-a.ord)*Math.pow(c,a.ord):a.k*a.kad*c/(c+a.kad); }
function working(dv,di){
  const f=dv.dil[di].f, ids=Object.keys(dv.agents), prim=AGENTS[ids[0]], sec=ids[1]?AGENTS[ids[1]]:null;
  const cP=dv.agents[ids[0]]*f, cQ=sec?dv.agents[ids[1]]*f:0, so3=dv.mix.so3*f, cl=dv.cl*f, b=bathOf(dv,f);
  const solv=so3/.8+cl/.5;
  const w={ f, cP, cQ, so3, br0:dv.kbr*f, pH:b.pH, pHt:b.pHt,
    R0:2*(cP+cQ), K1:conc(prim,cP)*(1+(sec?dv.S*cQ/(cQ+.005):0)), pKa1:prim.pKa, n1:prim.n0,
    K2:sec?conc(sec,cQ):0, pKa2:sec?sec.pKa:14, ks:sec?.15:50, kbrF:300,
    e0:prim.e0+E_OFF, es:.0592/prim.en, Ea:prim.Ea,
    solv, etch:.3*Math.min(solv,2.5), cp:1-.08*Math.min(solv,2.5), grainF:1/(1+.3*Math.min(solv,2.5)),
    stain:dv.stainY/(1+so3/.01), rq:dv.rq };
  return w;
}
// Rate of development (a) and of fog (f) for the reducing capacity R and bromide P in a cell of emulsion.
// Bromide acts through the silver electrode: development is driven by the gap between the Ag/AgBr potential, which
// falls 59 mV per decade of bromide, and the developer's potential, which falls as pH rises. Nothing per agent is
// fitted here. A developer with a wide gap (high pH) barely notices bromide; one near the threshold is held back.
function activity(w,R,P){
  const pH=pHat(w.pHt,P-w.br0), rho=Math.max(R/w.R0,0), sat=rho*(1+w.ks)/(rho+w.ks);
  const base=sat*(w.K1*(w.n1+(1-w.n1)/(1+Math.pow(10,w.pKa1-pH)))+w.K2/(1+Math.pow(10,w.pKa2-pH)));
  const dE=E_AGBR-.0592*Math.log10(P+BR_SAT)-(w.e0-.0592*pH+w.es*Math.log10(1+Math.pow(10,pH-w.pKa1)));
  const drive=Math.min(Math.max((dE-DE_MIN)/(DE_FULL-DE_MIN),0),1);
  return {a:base*drive, f:base*(1+Math.pow(10,pH-11.5))/(1+w.kbrF*P), pH, dE};
}
// Boundary-layer schedule. Between agitations the stagnant layer grows as sqrt(pi D t) and throttles exchange with the bulk.
function bathSchedule(T,ag,dS){ dS=dS||1;
  const N=Math.min(Math.max(Math.ceil(T/5),40),160), dt=T/N, st=[]; let last=-1;
  for(let i=0;i<N;i++){ const t=(i+.5)*dt; let ts=0, mix=0;
    if(t>=30){
      if(ag.mode==="int"){ const k=Math.floor((t-30)/ag.I); ts=(t-30)-k*ag.I; if(k!==last&&last>=0){ mix=.9; } last=k; }
      else if(ag.mode==="semi"){ const h=T/2; if(t<h) ts=t-30; else { ts=t-h; if(last!==1){ mix=.9; last=1; } } }
      else if(ag.mode==="stand"){ ts=t-30; }
    } else last=ag.mode==="int"?0:-1;
    const dl=D=>15+DSAT*(1-Math.exp(-Math.sqrt(Math.PI*D*ts)/DSAT)), dR=dl(DR*dS), dP=dl(DP*dS);
    // s: share of the local bath set by the emulsion under it and around it (the rest is bulk). An emulsion cell
    // relaxes toward that local bath at rate kappa, so against the bulk its net exchange rate is kappa*(1-s).
    const sR=dR/(dR+250), sP=dP/(dP+250), kappa=DR*dS/(dR*HE), kappaP=DP*dS/(dP*HE);
    st.push({dt, mix, delta:dR, deltaP:dP, kappa, kappaP, s:sR, sP, kx:kappa*(1-sR), kxP:kappaP*(1-sP)}); }
  return st;
}
// Everything the simulation needs for the current settings.
function makeCtx(st,dv,di,ag,T,temp,vol){
  deriveStock(st);
  const w=working(dv,di), time=T;
  // Temperature: the surface reaction follows the primary agent's measured activation energy and diffusion follows
  // that of water. How much a given developer speeds up per degree then depends on which of the two limits it.
  const arr=Ea=>Math.exp(-Ea*1000/RGAS*(1/(temp+273.15)-1/293.15));
  const ctx={st,w,dv,ag,time,steps:bathSchedule(time,ag,arr(EDIFF)), kT:arr(w.Ea)*st.rate, vol};
  const key=st.id+"|"+w.rq+"|"+w.etch.toFixed(3);
  if(!st.luts) st.luts={}; ctx.lut=st.luts[key]||(st.luts[key]=buildLUT(st,w.rq,w.etch)); ctx.lutKey=key;
  // Bulk depletion from a tank load whose average frame is mid grey.
  const perF=st.coat/107.87*FILM_AREA/vol; ctx.Rb=new Float32Array(ctx.steps.length); ctx.Pb=new Float32Array(ctx.steps.length);
  ctx.bulk=perF; ctx.a0=activity(w,w.R0,w.br0).a; runPatch(Math.log10(.5*PHOT*st.aw*10/st.box),ctx,null,true);
  return ctx;
}
function runPatch(x,ctx,rec,setBulk){
  const w=ctx.w, S=ctx.steps, ag=ctx.st.agConc; let R=w.R0, P=w.br0, A=0, Af=0, pH=w.pH;
  for(let i=0;i<S.length;i++){ const s=S[i];
    if(setBulk){ const fm=lutAt(ctx.lut,x,A)[2]*ctx.bulk; ctx.Rb[i]=Math.max(w.R0-fm,0); ctx.Pb[i]=w.br0+fm; }
    const Rb=ctx.Rb[i], Pb=ctx.Pb[i];
    if(s.mix){ R+=(Rb-R)*s.mix; P+=(Pb-P)*s.mix; }
    // Exchange with the bath and consumption by development are solved together. Over a substep the silver demand g
    // is taken as proportional to R (rate c), which gives dR/dt = -kx (R - Rb) - c R an exact solution. Doing the two
    // one after the other instead caps consumption at one emulsion-volume of developer per step, which starves dilute
    // developers by an amount that depends on the step size.
    const h=s.dt/SUB; let k;
    for(let j=0;j<SUB;j++){
      k=activity(w,R,P); pH=k.pH; const dA=k.a*ctx.kT*h, dAf=k.f*ctx.kT*h;
      const g=ag*(lutAt(ctx.lut,x,A+dA)[2]-lutAt(ctx.lut,x,A)[2]);
      const c=g/(Math.max(R,1e-12)*h), lam=s.kx+c, Rs=s.kx*Rb/lam, E=Math.exp(-lam*h);
      const used=c*(Rs*h+(R-Rs)*(1-E)/lam), sc=g>0?used/g:1;      // silver actually reduced, and the share of the dose that got its developer
      R=Rs+(R-Rs)*E;
      const Ps=Pb+used/(h*s.kxP); P=Ps+(P-Ps)*Math.exp(-s.kxP*h);
      A+=dA*sc; Af+=dAf*sc;
    }
    if(rec) rec.push({rho:R/w.R0, pH, P, act:k.a/ctx.a0});
  }
  return {A,Af,R,P,pH};
}
function densOf(x,A,Af,ctx){
  const L=lutAt(ctx.lut,x,A), fog=1-Math.exp(-Math.pow(Af/ctx.st.tauf,2)), F=L[0]+(1-L[0])*fog;
  const D=ctx.st.dmax*ctx.w.cp*F; return {D, Dp:D*(1+ctx.w.stain), aEff:L[1]*ctx.st.phi*ctx.w.grainF};
}
function curveD(x,ctx){ const r=runPatch(x,ctx); return densOf(x,r.A,r.Af,ctx).Dp; }
// x (log10 latent atoms on a 1 um^2 crystal) for a relative log exposure in lux-seconds
function xOfLogH(lh,st){ return lh+Math.log10(PHOT*st.aw); }
function sensitometry(ctx){
  const st=ctx.st, fog=curveD(X_MIN,ctx); let lo=X_MIN, hi=X_MAX;
  for(let i=0;i<24;i++){ const m=(lo+hi)/2; curveD(m,ctx)-fog<.1?lo=m:hi=m; }
  const x1=(lo+hi)/2, G=(curveD(Math.min(x1+1.5,X_MAX),ctx)-curveD(x1,ctx))/1.5;
  return {fog, x1, G, iso:.8/Math.pow(10,x1-Math.log10(PHOT*st.aw))};
}
function normalTime(st,dv,di,ag,temp,vol){
  const G=T=>sensitometry(makeCtx(st,dv,di,ag,T,temp,vol)).G;
  let lo=30, hi=45, best=45, bg=0;
  for(;;){ const g=G(hi); if(g>bg){ bg=g; best=hi; } if(g>=GREF) break; if(hi>=7200) return {T:best, reached:false, G:bg}; lo=hi; hi=Math.min(hi*1.5,7200); }
  for(let i=0;i<9;i++){ const m=Math.sqrt(lo*hi); G(m)<GREF?lo=m:hi=m; }
  return {T:Math.sqrt(lo*hi), reached:true, G:GREF};
}
// RMS granularity (x1000, 48 um aperture) at net density 1.0, which is how published figures are measured.
function granularity(ctx){
  const fog=curveD(X_MIN,ctx); let lo=X_MIN, hi=X_MAX;
  for(let i=0;i<30;i++){ const m=(lo+hi)/2; curveD(m,ctx)-fog<1?lo=m:hi=m; }
  const r=runPatch(lo,ctx); return 1000*Math.sqrt(.434*densOf(lo,r.A,r.Af,ctx).aEff/1810);
}
// Two constants per stock are pinned against D-76 stock developed to normal contrast, the conditions published
// figures refer to: absorption x quantum efficiency (aw), so the ISO speed point lands on the stated speed, and the
// grain-area correction (gk), so granularity at net density 1.0 lands on the stated RMS figure. Without gk the
// stated RMS would be the figure for an unetched emulsion, and D-76's sulfite would take about 12% off it.
// Everything else about speed and grain is emergent.
function calibrateStock(st){
  if(st.cal) return st;
  const dv=DEVS[0], ag=AGIT[2], at=T=>makeCtx(st,dv,0,ag,T,20,1);
  for(let pass=0;pass<4;pass++){
    deriveStock(st,true);
    for(let i=0;i<2;i++){ const T=normalTime(st,dv,0,ag,20,1).T; st.aw*=st.iso/sensitometry(at(T)).iso; }
    if(pass<3) st.gk=(st.gk||1)*Math.pow(st.rms/granularity(at(normalTime(st,dv,0,ag,20,1).T)),2);
  }
  st.cal=true; return st;
}
if(typeof module!=="undefined") module.exports={bathPH,bathOf,pHat,ACID,AMAX,NPH,calibrateStock,granularity,AGENTS,STOCKS,DEVS,AGIT,deriveStock,makeCtx,sensitometry,normalTime,curveD,runPatch,densOf,working,activity,GREF,PHOT};
