const M=require(require('path').join(__dirname,'../web/model.js')); const by=(a,id)=>a.find(o=>o.id===id);
const out=[];
for(const [sid,did,di,aid,temp,vol] of [['trix','d76',1,'a60',20,.3],['trix','rod',2,'stand',20,.3],['tmx','xtol',0,'rot',24,.5],['foma4','pyro',0,'semi',20,.3],['d3200','mic',0,'a30',20,.3],['panf','perc',1,'a180',18,1]]){
  const st=M.calibrateStock(by(M.STOCKS,sid)), dv=by(M.DEVS,did), ag=by(M.AGIT,aid);
  const nt=M.normalTime(st,dv,di,ag,temp,vol), c=M.makeCtx(st,dv,di,ag,nt.T,temp,vol), s=M.sensitometry(c);
  out.push({sid,did,di,aid,temp,vol,aw:st.aw,d0:st.d0,phi:st.phi,T:nt.T,reached:nt.reached,G:s.G,iso:s.iso,fog:s.fog,d:M.curveD(s.x1+1.2,c)});
}
console.log(JSON.stringify(out));
