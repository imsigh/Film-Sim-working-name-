const M=require(require('path').join(__dirname,'../web/model.js')); const by=(a,id)=>a.find(o=>o.id===id);
const st=M.calibrateStock(by(M.STOCKS,'trix')), dv=by(M.DEVS,'d76'), ag=by(M.AGIT,'a60');
const N=M.normalTime(st,dv,0,ag,20,.3).T;
for(const [lab,T,temp] of [['N',N,20],['N x0.6',N*.6,20],['N x1.6',N*1.6,20],['N x2.5',N*2.5,20],['N @24C',N,24]]){
  const c=M.makeCtx(st,dv,0,ag,T,temp,.3), s=M.sensitometry(c); let row='';
  for(let x=s.x1-0.6;x<s.x1+3.4;x+=.4) row+=M.curveD(x,c).toFixed(2)+' ';
  console.log(lab.padEnd(8),'G',s.G.toFixed(2),'ISO',s.iso.toFixed(0),'fog',s.fog.toFixed(2),'|',row);
}
const c=M.makeCtx(st,dv,0,ag,N,20,.3); const L=M.densOf(Math.log10(5),.6,0,c); console.log('aEff um2',L.aEff.toFixed(2),'=> RMS@D1', (1000*Math.sqrt(.434*L.aEff/1810)).toFixed(1));
