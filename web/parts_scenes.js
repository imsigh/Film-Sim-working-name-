/* ============================ scenes ============================ */
function hash2(x,y){ let n=Math.imul(x|0,374761393)^Math.imul(y|0,668265263); n=Math.imul(n^(n>>>13),1274126177); return ((n^(n>>>16))>>>0)/4294967295; }
function vnoise(x,y){ const xi=Math.floor(x), yi=Math.floor(y), xf=x-xi, yf=y-yi, u=xf*xf*(3-2*xf), v=yf*yf*(3-2*yf);
  const a=hash2(xi,yi), b=hash2(xi+1,yi), c=hash2(xi,yi+1), d=hash2(xi+1,yi+1); return a+(b-a)*u+(c-a)*v+(a-b-c+d)*u*v; }
function fbm(x,y,o){ let s=0,a=.5,t=0; for(let i=0;i<o;i++){ s+=a*vnoise(x,y); t+=a; x=x*2.03+11.1; y=y*2.03+7.7; a*=.5; } return s/t; }
const enc = v => { v=Math.min(Math.max(v,0),1); return 255*(v<=.0031308?12.92*v:1.055*Math.pow(v,1/2.4)-.055); };
const sm = (a,b,x) => { const t=Math.min(Math.max((x-a)/(b-a),0),1); return t*t*(3-2*t); };

function sceneValley(){
  const W=1200,H=800,cv=document.createElement("canvas"); cv.width=W; cv.height=H;
  const ctx=cv.getContext("2d"), im=ctx.createImageData(W,H), d=im.data, hz=.58;
  const patches=[[.5,.05,.04],[.7,.55,.04],[.07,.3,.06],[.06,.35,.42],[.04,.08,.4],[.4,.06,.3],[.55,.33,.24]];
  const ridge1=new Float32Array(W), ridge2=new Float32Array(W);
  for(let x=0;x<W;x++){ const u=x/W; ridge1[x]=hz-.16-.11*fbm(u*3.1+2,.3,4); ridge2[x]=hz-.025-.07*fbm(u*2.2+9,.8,3); }
  for(let y=0;y<H;y++){ const v=y/H; for(let x=0;x<W;x++){ const u=x/W; let r,g,b;
    if(v>.885){ // test strip
      r=g=b=.035; const vv=(v-.885)/.115;
      if(vv>.2&&vv<.82){
        if(u>.03&&u<.6){ const i=Math.floor((u-.03)/.57*11), fu=((u-.03)/.57*11)%1; if(fu>.06&&fu<.94){ r=g=b=Math.min(.18*Math.pow(2,(i-5)*.85),1);} }
        else if(u>.63&&u<.97){ const i=Math.floor((u-.63)/.34*7), fu=((u-.63)/.34*7)%1; if(fu>.07&&fu<.93){ [r,g,b]=patches[i]; } }
      }
    } else if(v<ridge1[x]){ // sky
      const t=v/hz, k=Math.pow(t,1.3); r=.13+(.6-.13)*k; g=.3+(.75-.3)*k; b=.72+(.92-.72)*k;
      const n=fbm(u*3.4+1.3,v*7.5+.4,5), cl=sm(.5,.7,n)*(1-.25*t), sh=fbm(u*3.4+1.42,v*7.5+.62,4);
      const cw=.62+.38*sm(.3,.7,sh); r+= (cw-r)*cl; g+=(cw*.99-g)*cl; b+=(cw*.98-b)*cl;
    } else if(v<ridge2[x]){ // far mountains with haze
      const dpt=(v-ridge1[x])/.16, n=fbm(u*14,v*22,3); const snow=sm(.6,.75,n)*sm(.35,0,dpt);
      r=.3+.1*n; g=.36+.1*n; b=.46+.1*n; r+=(.9-r)*snow; g+=(.9-g)*snow; b+=(.92-b)*snow;
    } else if(v<hz){ // wooded hills
      const n=fbm(u*60,v*90,3); r=.07+.1*n; g=.17+.2*n; b=.05+.07*n;
    } else { // wheat
      const p=1/(v-hz+.03), n=fbm(u*40*p*.2+3,p*6,3), rows=.5+.5*Math.sin((u-.5)*p*26);
      const k=.6+.5*n+.12*rows; r=.66*k; g=.52*k; b=.19*k;
    }
    // tree
    const tx=(u-.2)*1.5, ty=v-.44, tn=fbm(u*45,v*45,3);
    if(tx*tx+ty*ty<Math.pow(.105+.05*tn,2) && v<.885){ const k=.5+tn; r=.06*k; g=.2*k; b=.045*k; }
    if(Math.abs(u-.2)<.006&&v>.5&&v<.62){ r=.09; g=.07; b=.05; }
    // barn
    if(v<.885){
      const bu=(u-.71)/.1, roofY=.45-.07*(1-Math.abs(bu));
      if(Math.abs(bu)<1.08&&v>roofY-.012&&v<.47+0*bu&&v<.47){ if(v>roofY-.012){ r=.17; g=.17; b=.19; } }
      if(Math.abs(bu)<1&&v>Math.max(roofY,.38)&&v<.63&&v>=roofY){
        const board=.85+.15*Math.sin(u*900); r=.5*board; g=.075*board; b=.055*board;
        if(Math.abs(bu)<.3&&v>.52){ r=g=b=.04; if(Math.abs(bu)>.26||v<.527){ r=.88; g=.88; b=.85; } }
        if(Math.abs(bu-.62)<.14&&v>.5&&v<.55){ r=.88; g=.88; b=.85; if(Math.abs(bu-.62)<.11&&v>.507&&v<.543){ r=.1; g=.14; b=.2; } }
      }
    }
    const i=(y*W+x)*4; d[i]=enc(r); d[i+1]=enc(g); d[i+2]=enc(b); d[i+3]=255;
  }}
  ctx.putImageData(im,0,0); return cv;
}
function sceneNight(){
  const W=1200,H=800,cv=document.createElement("canvas"); cv.width=W; cv.height=H; const c=cv.getContext("2d");
  c.fillStyle="#06070b"; c.fillRect(0,0,W,H);
  for(let y=0;y<520;y+=22){ for(let x=((y/22)%2)*-30;x<W;x+=60){ const k=18+hash2(x,y)*16; c.fillStyle=`rgb(${k+10},${k},${k-4})`; c.fillRect(x+1,y+1,58,20); } }
  // shop window
  const gw=c.createLinearGradient(0,200,0,520); gw.addColorStop(0,"#3b3320"); gw.addColorStop(1,"#191510");
  c.fillStyle=gw; c.fillRect(140,210,420,310); c.strokeStyle="#0a0a0a"; c.lineWidth=10; c.strokeRect(140,210,420,310);
  c.fillStyle="#c9b98a"; c.fillRect(190,330,90,140); c.fillStyle="#7e9a66"; c.fillRect(310,360,70,110); c.fillStyle="#8a3d32"; c.fillRect(410,310,100,160);
  // figure
  c.fillStyle="#020203"; c.beginPath(); c.ellipse(660,330,26,30,0,0,7); c.fill(); c.fillRect(628,358,66,180);
  // neon
  const neon=(col,core,draw)=>{ c.save(); c.lineCap="round"; c.lineJoin="round"; c.shadowColor=col; c.shadowBlur=38; c.strokeStyle=col; c.lineWidth=12; draw(); c.shadowBlur=12; draw(); c.shadowBlur=0; c.strokeStyle=core; c.lineWidth=4; draw(); c.restore(); };
  c.font="bold 110px Arial, sans-serif"; c.textBaseline="middle";
  neon("#ff1a0d","#fff3ee",()=>c.strokeText("OPEN",770,150));
  neon("#1947ff","#eef2ff",()=>{ c.beginPath(); c.roundRect(745,70,400,160,26); c.stroke(); });
  neon("#18e06a","#f0fff5",()=>{ c.beginPath(); c.moveTo(820,320); c.lineTo(1080,320); c.moveTo(1040,290); c.lineTo(1085,320); c.lineTo(1040,350); c.stroke(); });
  // bulbs
  for(let i=0;i<13;i++){ const x=60+i*90, y=40+Math.sin(i/12*Math.PI)*40;
    const g=c.createRadialGradient(x,y,0,x,y,70); g.addColorStop(0,"rgba(255,214,150,.55)"); g.addColorStop(1,"rgba(255,180,90,0)");
    c.fillStyle=g; c.fillRect(x-70,y-70,140,140); c.fillStyle="#fffdf6"; c.beginPath(); c.arc(x,y,7,0,7); c.fill(); }
  // wet pavement
  c.save(); c.globalAlpha=.42; c.translate(0,1060); c.scale(1,-1); c.drawImage(cv,0,260,W,260,0,260,W,280); c.restore();
  c.fillStyle="rgba(6,7,11,.35)"; c.fillRect(0,540,W,260);
  for(let i=0;i<260;i++){ const y=540+hash2(i,3)*260, x=hash2(i,9)*W; c.fillStyle=`rgba(255,255,255,${.02+.05*hash2(i,5)})`; c.fillRect(x,y,30+hash2(i,7)*110,1.5); }
  c.fillStyle="#040406"; c.fillRect(0,520,W,22);
  return cv;
}

