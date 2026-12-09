const M=require(require('path').join(__dirname,'../web/model.js'));
const by=(a,id)=>a.find(o=>o.id===id);
const ag=by(M.AGIT,'a60');
const f=t=>Math.floor(t/60)+":"+String(Math.round(t%60)).padStart(2,'0');
console.log('--- stocks (derived) ---');
for(const st of M.STOCKS){ M.calibrateStock(st); console.log(st.id.padEnd(6),'d0',st.d0.toFixed(2),'phi',st.phi.toFixed(2),'N',st.N.toFixed(1),'aw',st.aw.toFixed(3),'agConc',st.agConc.toFixed(2)); }
console.log('--- trix x devs, agit 60s, 20C, 300mL ---');
const st=by(M.STOCKS,process.argv[2]||'trix');
for(const dv of M.DEVS) dv.dil.forEach((d,di)=>{
  const t0=Date.now(); const nt=M.normalTime(st,dv,di,ag,20,.3), T=nt.T; const c=M.makeCtx(st,dv,di,ag,T,20,.3); const s=M.sensitometry(c);
  const hi=M.runPatch(s.x1+2.1,c), sh=M.runPatch(s.x1+.3,c);
  const cs=M.makeCtx(st,dv,di,by(M.AGIT,'stand'),T,20,.3), ss=M.sensitometry(cs);
  console.log((dv.id+' '+d.l).padEnd(18),'N',f(T).padStart(7),'G',s.G.toFixed(2),'ISO',s.iso.toFixed(0).padStart(4),'fog',s.fog.toFixed(2),'D(+2.1)',M.densOf(s.x1+2.1,hi.A,hi.Af,c).Dp.toFixed(2),'rhoHi',(hi.R/c.w.R0).toFixed(2),'pHhi',hi.pH.toFixed(2),'/',c.w.pH.toFixed(2),'A sh/hi',sh.A.toFixed(2),hi.A.toFixed(2),'| standG',ss.G.toFixed(2),nt.reached?"":"UNREACHED");
});
