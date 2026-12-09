// Compare the model's normal development times with times trusted from practice.
// Usage: node tools/fit_check.js
// The fitted constants (agent rates, superadditive gains, per-stock `rate`, per-developer `rq`) get tuned against
// this table, so every row should be a time someone would actually stand behind.
const M=require(require('path').join(__dirname,'../web/model.js')); const by=(a,id)=>a.find(o=>o.id===id);

// [stock id, developer id, dilution label, agitation id, celsius, minutes, where the time comes from]
// Ids are the ones in web/model.js (stocks: trix hp5 tmy tmx fp4 panf d3200 acros foma4 xx r80s ortho plate;
// developers: d76 d23 rod hc hc19 xtol mic perc pyro; agitation: rot a30 a60 a180 semi stand).
// Published starting points, read from the makers' data sheets in December 2026 (see
// reports/Film development measured constants.md for which rows were clean). The owner prefers published figures to
// their own darkroom times as fitting targets. Rows marked as fitted in tools/refit.js match by construction.
// Caveats: Kodak aims at a lower contrast index (about 0.56) than the model's "normal" (average gradient 0.62, the
// Ilford definition), and agitates every 30 s; Ilford agitates every minute. ID-11 is the D-76 formula.
const TARGETS=[
  // The owner's priority pair, then its backup.
  ['acros','hc','B','a60',20, 4.5,'Fuji AF3-083E (original Acros), at EI 80; table read from displaced text'],
  ['tmy','hc','B','a30',20, 5.5,'Kodak F-4043, at EI 320'],
  ['acros','hc19','B','a60',20, 4.5,'same published time, 2019 formula (provisional composition)'],
  ['tmy','hc19','B','a30',20, 5.5,'same published time, 2019 formula (provisional composition)'],
  ['acros','d76','Stock','a60',20, 7.25,'Fuji AF3-083E'],
  ['acros','d76','1+1','a60',20, 10.5,'Fuji AF3-083E'],
  ['acros','xtol','Stock','a60',20, 8,'Fuji AF3-083E'],
  ['acros','perc','Stock','a60',20, 12.5,'Fuji AF3-083E'],
  ['tmy','d76','Stock','a30',20, 7.5,'Kodak F-4043'],
  ['tmy','d76','1+1','a30',20, 10.25,'Kodak F-4043'],
  ['tmy','xtol','Stock','a30',20, 6.5,'Kodak F-4043'],
  ['tmx','d76','Stock','a30',20, 6.5,'Kodak F-4016'],
  ['tmx','d76','1+1','a30',20, 9.5,'Kodak F-4016'],
  ['trix','d76','Stock','a30',20, 6.75,'Kodak F-4017, small tank'],
  ['trix','d76','1+1','a30',20, 9.75,'Kodak F-4017, small tank'],
  ['trix','xtol','Stock','a30',20, 7,'Kodak F-4017, small tank'],
  ['trix','hc','B','a30',20, 3.75,'Kodak F-4017; widely held to be too short, others publish 4:30 to 7:30'],
  ['trix','rod','1+50','a60',20, 13,'Massive Dev Chart'],
  ['trix','rod','1+100','a60',20, 20,'Massive Dev Chart'],
  ['trix','pyro','1+1+100','a60',20, 14,'Massive Dev Chart; forum reports 13 to 14 at 20-21 C'],
  ['hp5','d76','Stock','a60',20, 7.5,'Ilford HP5 Plus sheet, Nov 2018'],
  ['hp5','d76','1+1','a60',20, 13,'Ilford HP5 Plus sheet (ID-11 row; the D-76 row of the same sheet says 11)'],
  ['hp5','hc','B','a60',20, 5,'Ilford HP5 Plus sheet'],
  ['hp5','rod','1+25','a60',20, 6,'Ilford HP5 Plus sheet'],
  ['hp5','rod','1+50','a60',20, 11,'Ilford HP5 Plus sheet'],
  ['fp4','d76','Stock','a60',20, 8.5,'Ilford FP4 Plus sheet, Nov 2018'],
  ['fp4','d76','1+1','a60',20, 11,'Ilford FP4 Plus sheet'],
  ['fp4','perc','Stock','a60',20, 12,'Ilford FP4 Plus sheet'],
  ['fp4','mic','Stock','a60',20, 8,'Ilford FP4 Plus sheet'],
  ['panf','d76','Stock','a60',20, 6.5,'Ilford Pan F Plus sheet, Dec 2018'],
  ['panf','d76','1+1','a60',20, 8.5,'Ilford Pan F Plus sheet'],
  ['panf','hc','B','a60',20, 4,'Ilford Pan F Plus sheet'],
  ['panf','perc','Stock','a60',20, 14,'Ilford Pan F Plus sheet'],
  ['panf','mic','Stock','a60',20, 4.5,'Ilford Pan F Plus sheet'],
  // Temperature, which nothing is fitted to: Kodak's small-tank times for Tri-X at 65 and 75 F.
  ['trix','d76','Stock','a30',18.3, 8,'Kodak F-4017, 65 F'],
  ['trix','d76','Stock','a30',23.9, 4.75,'Kodak F-4017, 75 F'],
  ['trix','d76','1+1','a30',18.3, 10.75,'Kodak F-4017, 65 F'],
  ['trix','d76','1+1','a30',23.9, 7.75,'Kodak F-4017, 75 F'],
  ['acros','d76','Stock','a60',24, 5.25,'Fuji AF3-083E, 24 C'],
];

const f=t=>Math.floor(t)+':'+String(Math.round(t%1*60)).padStart(2,'0');
if(!TARGETS.length){ console.log('No targets yet. Add rows to TARGETS in tools/fit_check.js.'); process.exit(0); }
console.log('stock  developer        agitation  target   model   model/target   source');
for(const [sid,did,dl,aid,temp,min,src] of TARGETS){
  const st=M.calibrateStock(by(M.STOCKS,sid)), dv=by(M.DEVS,did), di=dv.dil.findIndex(d=>d.l.startsWith(dl)), ag=by(M.AGIT,aid);
  if(!st||!dv||di<0||!ag){ console.log('bad row:',sid,did,dl,aid); continue; }
  const nt=M.normalTime(st,dv,di,ag,temp,.3), m=nt.T/60;
  console.log(sid.padEnd(6),(did+' '+dv.dil[di].l).padEnd(16),aid.padEnd(10),f(min).padStart(6),(nt.reached?f(m):'never').padStart(7),(m/min).toFixed(2).padStart(10),'      ',src||'');
}
