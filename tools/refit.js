// Refit the hand-set constants in web/model.js against published development times, and print the values to paste in.
// Usage: node tools/refit.js
// It changes nothing on disk. Run it after any change to the model that moves development times, copy the printed
// values into web/model.js, then run tools/fit_check.js to see the whole table.
//
// What is fitted, and to what:
//   per-stock `rate`    D-76 / ID-11 stock time for that stock (RATE_TARGETS below)
//   Xtol `S`            Tri-X in Xtol stock
//   p-aminophenol `k`   Tri-X in Rodinal 1+50
//   HC-110 `S` (both)   T-Max 400 and Acros in dilution B, the owner's priority pair, split evenly between them
//   Microphen `S`       FP4 Plus and Pan F Plus in Microphen stock (Ilford sheets), split evenly
// Pyrocat-HD is reported but not fitted: its error is too large to be a matter of one constant.
// Everything else in fit_check.js (dilutions, other developers, other stocks in those developers) is left to emerge.
const M=require(require('path').join(__dirname,'../web/model.js')); const by=(a,id)=>a.find(o=>o.id===id);

// [stock, agitation, seconds, source]. Stocks with no published time checked yet keep the time the model gave before
// the December 2026 review, so that review does not silently change their behaviour; they are marked "kept".
const RATE_TARGETS=[
  ['trix','a30',405,'Kodak F-4017'], ['hp5','a60',450,'Ilford data sheet'], ['fp4','a60',510,'Ilford data sheet'], ['panf','a60',390,'Ilford data sheet'],
  ['tmy','a30',450,'Kodak F-4043'], ['tmx','a30',390,'Kodak F-4016'], ['d3200','a60',678,'kept'], ['acros','a60',435,'Fuji AF3-083E, original Acros'], ['foma4','a60',449,'kept'],
  ['xx','a60',376,'kept'], ['r80s','a60',152,'kept'], ['ortho','a60',273,'kept'], ['plate','a60',273,'kept'],
];
const d76=by(M.DEVS,'d76'), fmt=t=>Math.floor(t/60)+':'+String(Math.round(t%60)).padStart(2,'0');
const recal=st=>{ st.cal=false; return M.calibrateStock(st); };

console.log('--- per-stock rate ---');
for(const [sid,aid,target,src] of RATE_TARGETS){
  const st=by(M.STOCKS,sid), ag=by(M.AGIT,aid); let T=0;
  for(let i=0;i<4;i++){ recal(st); T=M.normalTime(st,d76,0,ag,20,.3).T; st.rate*=T/target; }
  recal(st); T=M.normalTime(st,d76,0,ag,20,.3).T;
  const c=M.makeCtx(st,d76,0,by(M.AGIT,'a60'),M.normalTime(st,d76,0,by(M.AGIT,'a60'),20,.3).T,20,.3);
  console.log(sid.padEnd(6),'rate',st.rate.toFixed(3).padStart(6),'  D-76 stock',fmt(T),'target',fmt(target),`(${src})`,'  RMS',M.granularity(c).toFixed(1),'stated',st.rms,'  gk',st.gk.toFixed(3),'d0',st.d0.toFixed(3));
}

// One constant, one or more targets: bisect the constant until the model's times match the published ones on
// average (geometric mean of model/published = 1). Targets are [stock, developer, dilution label, agitation, seconds].
function solve(label,get,set,lo,hi,targets){
  const err=v=>{ set(v); let e=0; for(const [sid,dv,dil,aid,t] of targets){ const n=M.normalTime(by(M.STOCKS,sid),dv,dv.dil.findIndex(d=>d.l.startsWith(dil)),by(M.AGIT,aid),20,.3); e+=Math.log((n.reached?n.T:1e5)/t); } return e/targets.length; };
  const before=get(), eLo=err(lo), eHi=err(hi);
  if(eLo*eHi>0){ const v=Math.abs(eLo)<Math.abs(eHi)?lo:hi; set(v); console.log(label.padEnd(18),'cannot reach the target: model/published runs',Math.exp(eLo).toFixed(2),'to',Math.exp(eHi).toFixed(2),'-> set to',v); return; }
  for(let i=0;i<18;i++){ const m=(lo+hi)/2; (err(m)*eLo>0)?lo=m:hi=m; }
  const v=(lo+hi)/2; set(v); console.log(label.padEnd(18),before,'->',v.toFixed(3));
  for(const [sid,dv,dil,aid,t] of targets){ const n=M.normalTime(by(M.STOCKS,sid),dv,dv.dil.findIndex(d=>d.l.startsWith(dil)),by(M.AGIT,aid),20,.3); console.log('   ',sid,dv.id,dil,'model',fmt(n.T),'published',fmt(t)); }
}
console.log('--- developer constants ---');
const xtol=by(M.DEVS,'xtol'), rod=by(M.DEVS,'rod'), hc=by(M.DEVS,'hc');
solve('Xtol S',()=>xtol.S,v=>xtol.S=v,0,12,[['trix',xtol,'Stock','a30',420]]);
solve('p-aminophenol k',()=>M.AGENTS.pap.k,v=>M.AGENTS.pap.k=v,.02,3,[['trix',rod,'1+50','a60',780]]);
solve('HC-110 S',()=>hc.S,v=>hc.S=v,0,12,[['tmy',hc,'B','a30',330],['acros',hc,'B','a60',270]]);
const mic=by(M.DEVS,'mic');
solve('Microphen S',()=>mic.S,v=>mic.S=v,0,12,[['fp4',mic,'Stock','a60',480],['panf',mic,'Stock','a60',270]]);
const hc19=by(M.DEVS,'hc19');
solve('HC-110 (2019) S',()=>hc19.S,v=>hc19.S=v,0,12,[['tmy',hc19,'B','a30',330],['acros',hc19,'B','a60',270]]);
