/* ===== Monochrome Process Simulator app: optics, GPU pipeline, plots, UI ===== */
//@@DATA@@
const ISO_STD = [3,4,5,6,8,10,12,16,20,25,32,40,50,64,80,100,125,160,200,250,320,400,500,640,800,1000,1250,1600,2000,2500,3200,4000,5000,6400,8000,10000,12800,16000,20000,25600];
const VOLS = [{id:".25", n:"250 mL per roll"},{id:".3", n:"300 mL per roll"},{id:".5", n:"500 mL per roll"},{id:"1", n:"1 litre per roll"}];
const T_MIN = 1, T_MAX = 120;

/* ---------- state ---------- */
const DEFAULTS = {scene:"valley", head:1.5, lens:"planar", stop:2, filter:"y8", stock:"trix", format:"135", ei:0, shut:-7,
  dev:"d76", dil:1, temp:20, agit:"a60", vol:".3", time:9.5, autoN:true, grade:2, pe:0, tone:"n", view:"print"};
let S = Object.assign({}, DEFAULTS);
const V = {zoom:1, cx:.5, cy:.5, hold:false};
const $ = id => document.getElementById(id);
const by = (arr,id) => arr.find(o=>o.id===id) || arr[0];
let C = null;   // current simulation context and derived numbers

/* ---------- optics and exposure ---------- */
function eiExact(st){ return st.box*Math.pow(2,S.ei/3); }
function eiValue(st){ const v=eiExact(st); return ISO_STD.reduce((a,b)=>Math.abs(Math.log(b/v))<Math.abs(Math.log(a/v))?b:a); }
function interp(pts,l){ for(let i=1;i<pts.length;i++){ if(l<=pts[i][0]){ const a=pts[i-1],b=pts[i]; return a[1]+(b[1]-a[1])*(l-a[0])/(b[0]-a[0]); } } return pts[pts.length-1][1]; }
function spectral(){
  const st=by(STOCKS,S.stock), f=by(FILTERS,S.filter), pts=SP[st.sp];
  const w=[0,0,0]; let sum=0, sumNo=0; const rows=[];
  // Each pixel's linear sRGB colour stands for a smooth reflectance spectrum (BASIS) lit by daylight. What the film
  // records is that spectrum weighted by the filter and the film's sensitivity, which is linear in r, g and b, so
  // the whole integral reduces to three weights. It cannot know the true spectrum behind a colour: narrow-band
  // lights and foliage's near-infrared rise are outside what three numbers carry.
  for(let l=400;l<=700;l+=10){
    const i=(l-380)/10, e=BASIS.d65[i], s=interp(pts,l), t=Math.max(f.t(l),.002);
    w[0]+=BASIS.r[i]*e*s*t; w[1]+=BASIS.g[i]*e*s*t; w[2]+=BASIS.b[i]*e*s*t; sum+=e*s*t; sumNo+=e*s; rows.push([l,s,t]);
  }
  return {w:w.map(v=>v/sum), factor:Math.log2(sumNo/sum), rows};
}
function lensNow(){
  const L=by(LENSES,S.lens), n=S.stop, nat=Math.pow(21.6/L.f,2);
  const vig=nat+Math.max(L.vw-nat,0)*Math.exp(-n);
  return {L, vig, glow:L.glow*Math.exp(-1.1*n), field:L.field*Math.exp(-.5*n), flare:L.flare, ca:L.ca, dist:L.dist, fno:L.fmax*Math.pow(2,n/2)};
}
function fmtTime(m){ const s=Math.round(m*60); return Math.floor(s/60)+":"+String(s%60).padStart(2,"0"); }
function fmtShutter(){ const t=Math.pow(2,S.shut); return t<.7?"1/"+Math.round(1/t)+" s":(t<10?t.toFixed(t<2?0:0):Math.round(t))+" s"; }
// Low-intensity reciprocity: a lone silver atom on a crystal decays after tauR unless the next photon arrives first.
function recip(m1,st){ return 1-Math.exp(-(m1*st.aMed+2)*st.tauR/Math.pow(2,S.shut)); }

// Build the simulation context for the current controls, plus the numbers the bench shows.
const ntCache={};
function compute(){
  const st=calibrateStock(by(STOCKS,S.stock)), dv=by(DEVS,S.dev), ag=by(AGIT,S.agit), di=Math.min(S.dil,dv.dil.length-1), vol=+S.vol;
  const nk=[st.id,dv.id,di,ag.id,S.temp,vol].join("|"), nt=ntCache[nk]||(ntCache[nk]=normalTime(st,dv,di,ag,S.temp,vol));
  if(S.autoN) S.time=Math.min(Math.max(nt.T/60,T_MIN),T_MAX);
  const ctx=makeCtx(st,dv,di,ag,S.time*60,S.temp,vol), ctxN=makeCtx(st,dv,di,ag,nt.T,S.temp,vol);
  const Q=10/eiExact(st)*PHOT*st.aw/.18;                // latent atoms on a 1 um^2 crystal per unit of relative scene exposure
  const mMid=Q*.18, eta=recip(mMid,st), xMid=Math.log10(mMid*eta);
  const xs0=Math.log10(.8/st.iso*PHOT*st.aw);            // LUT x at the nominal ISO speed point
  const pts=[], ptsN=[]; for(let i=0;i<=48;i++){ const xs=-1.2+4.8*i/48; pts.push([xs,curveD(xs+xs0,ctx)]); ptsN.push([xs,curveD(xs+xs0,ctxN)]); }
  const sen=sensitometry(ctx), hi=[], lo=[];
  const rHi=runPatch(xMid+.903,ctx,hi), rLo=runPatch(xMid-.602,ctx,lo);
  C={st,dv,ag,di,ctx,nt,Q,eta,xMid,xs0,pts,ptsN,sen,hi,lo,rHi,anchor:curveD(xMid,ctx),
     zoneV:1.097+Math.log10(st.iso/eiExact(st))+Math.log10(eta)};
  return C;
}

//@@SCENES@@

/* ---------- WebGL ---------- */
const view = $("view");
const gl = view.getContext("webgl2",{antialias:false, alpha:false, preserveDrawingBuffer:false});
const VS = `#version 300 es
in vec2 p; out vec2 vUv; void main(){ vUv=p*.5+.5; gl_Position=vec4(p,0.,1.); }`;
const COMMON = `#version 300 es
precision highp float; precision highp int;
in vec2 vUv; out vec4 o;
float log10f(float x){ return log(x)*.4342945; }
float pow10(float x){ return exp(x*2.3025851); }
uniform sampler2D uLut;
vec4 lut(float x, float A){
  return texture(uLut, vec2((clamp((x-(${X_MIN.toFixed(1)}))/${(X_MAX-X_MIN).toFixed(1)},0.,1.)*${LUT_W-1}.+.5)/${LUT_W}.,
                            (sqrt(clamp(A/${A_MAX}.,0.,1.))*${LUT_H-1}.+.5)/${LUT_H}.)); }
vec4 blur4(sampler2D t, vec2 uv, float lod){
  vec2 px=exp2(lod)/vec2(textureSize(t,0))*.75*smoothstep(0.,1.,lod);
  vec4 s=textureLod(t,uv,lod)*.36;
  s+=.16*(textureLod(t,uv+px,lod)+textureLod(t,uv-px,lod)+textureLod(t,uv+px*vec2(1.,-1.),lod)+textureLod(t,uv+px*vec2(-1.,1.),lod));
  return s; }
`;
// Pass 1: scene through filter and lens geometry onto the film plane, as relative exposure.
const FS1 = COMMON + `
uniform sampler2D uSrc; uniform vec3 uW; uniform float uCA,uDist,uVig,uHead,uAsp;
void main(){
  vec2 d=vUv-.5; vec2 q=d*vec2(uAsp,1.); float r2=dot(q,q)/(.25*(uAsp*uAsp+1.));
  vec2 dd=d*(1.+uDist*(r2-1.));
  vec3 c; c.r=texture(uSrc,.5+dd*(1.+uCA*r2)).r; c.g=texture(uSrc,.5+dd).g; c.b=texture(uSrc,.5+dd*(1.-uCA*r2)).b;
  float m=max(c.r,max(c.g,c.b)); float e=smoothstep(.8,1.,m); c*=1.+(exp2(uHead)-1.)*e*e;
  float H=dot(c,uW); float cv=1./(1.+uVig*r2); H*=cv*cv;
  o=vec4(max(H,0.),0.,0.,1.); }`;
// Pass 2: aberration blur and flare, scatter and halation in the film, then photons to latent silver atoms
// (mean count on a 1 um^2 crystal) with reciprocity loss.
const FS2 = COMMON + `
uniform sampler2D uH; uniform float uAsp,uFlare,uGlow,uGlowLod,uField,uHal,uHalLod,uScatter,uQ,uRecA,uRecT;
void main(){
  vec2 d=vUv-.5; vec2 q=d*vec2(uAsp,1.); float r2=dot(q,q)/(.25*(uAsp*uAsp+1.));
  float Hs=blur4(uH,vUv,uField*r2).r;
  float glow=.6*blur4(uH,vUv,uGlowLod).r+.4*blur4(uH,vUv,uGlowLod+1.6).r;
  float avg=textureLod(uH,vUv,20.).r;
  float Hl=(1.-uGlow-uFlare)*Hs+uGlow*glow+uFlare*avg;
  Hl=mix(Hl,blur4(uH,vUv,1.).r,uScatter*.6);
  float hal=.55*blur4(uH,vUv,uHalLod).r+.45*blur4(uH,vUv,uHalLod+1.3).r;
  float m1=uQ*(Hl+uHal*hal);
  m1*=1.-exp(-(m1*uRecA+2.)*uRecT);
  o=vec4(m1,0.,0.,1.); }`;
// Development step. State per cell of emulsion: R reducing capacity left (eq/L), P bromide and acid released (mol/L),
// A accumulated development dose, Af accumulated fog dose.
const FSD = COMMON + `
uniform sampler2D uState,uFilm;
uniform float uDt,uKr,uKp,uSr,uSp,uMix,uLodR,uLodP,uRb,uPb;
uniform float uR0,uBr0,uKs,uK1,uPKa1,uN1,uK2,uPKa2,uE0,uEs,uKbrF,uKT,uAg;
uniform float uPHt[${NPH}];
void main(){
  vec4 s=texture(uState,vUv); float R=mix(s.r,uRb,uMix), P=mix(s.g,uPb,uMix), A=s.b, Af=s.a;
  float Rn=mix(blur4(uState,vUv,uLodR).r,uRb,uMix), Pn=mix(blur4(uState,vUv,uLodP).g,uPb,uMix);
  // Same scheme as runPatch in the model: exchange and consumption solved together in ${SUB} substeps. The local bath
  // is bulk plus a share of the neighbourhood; the neighbourhood's offset from this cell is held for the pass.
  float kx=uKr*(1.-uSr), kxP=uKp*(1.-uSp), h=uDt/${SUB}.;
  float Rt=max(uRb+uSr*(Rn-R)/(1.-uSr),0.), Pt=max(uPb+uSp*(Pn-P)/(1.-uSp),0.);
  float x=log10f(max(textureLod(uFilm,vUv,1.).r,1e-8));
  for(int j=0;j<${SUB};j++){
    float u=sqrt(clamp((P-uBr0)/${AMAX},0.,1.))*${NPH-1}.; int iu=int(min(floor(u),${NPH-2}.)); float pH=mix(uPHt[iu],uPHt[iu+1],u-float(iu));
    float rho=max(R/uR0,0.), sat=rho*(1.+uKs)/(rho+uKs);
    float base=sat*(uK1*(uN1+(1.-uN1)/(1.+pow10(uPKa1-pH)))+uK2/(1.+pow10(uPKa2-pH)));
    // bromide through the silver electrode, as in activity() in the model
    float dE=${E_AGBR}-.0592*log10f(P+${BR_SAT})-(uE0-.0592*pH+uEs*log10f(1.+pow10(pH-uPKa1)));
    float dA=base*clamp((dE-${DE_MIN})/${(DE_FULL-DE_MIN).toFixed(4)},0.,1.)*uKT*h, dAf=base*(1.+pow10(pH-11.5))/(1.+uKbrF*P)*uKT*h;
    float g=max(uAg*(lut(x,A+dA).b-lut(x,A).b),0.);
    float c=g/(max(R,1e-9)*h), lam=kx+c, Rs=kx*Rt/lam, E=exp(-lam*h);
    float used=c*(Rs*h+(R-Rs)*(1.-E)/lam), sc=g>0.?used/g:1.;
    R=Rs+(R-Rs)*E;
    float Ps=Pt+used/(h*kxP); P=Ps+(P-Ps)*exp(-kxP*h);
    A+=dA*sc; Af+=dAf*sc; }
  o=vec4(R,P,A,Af); }`;
// Final pass: developed silver from latent image and dose, grain from crystal statistics, stain, then print or negative.
const FS3 = COMMON + `
uniform sampler2D uF, uSrc, uState; uniform int uMode;
uniform vec2 uCenter, uUm; uniform float uZoom,uDmax,uTauF,uPhiG,uStain,uSoft;
uniform float uCell,uApert,uDanchor,uPS,uPM,uPE,uPDmax; uniform vec3 uBase,uEx;
float h(ivec2 q){ uint n=uint(q.x)*1597334677u ^ uint(q.y)*3812015801u; n=(n^(n>>15))*2246822519u; n^=n>>13; n*=3266489917u; n^=n>>16; return float(n>>8)*(2./16777216.)-1.; }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); ivec2 q=ivec2(i);
  return mix(mix(h(q),h(q+ivec2(1,0)),f.x),mix(h(q+ivec2(0,1)),h(q+ivec2(1,1)),f.x),f.y); }
vec3 enc(vec3 c){ c=clamp(c,0.,1.); return mix(12.92*c,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c)); }
void main(){
  vec2 uv=uCenter+(vUv-.5)/uZoom;
  if(uMode==2){ float l=dot(texture(uSrc,uv).rgb,vec3(.2126,.7152,.0722)); o=vec4(enc(vec3(l)),1.); return; }
  vec4 cs=texture(uState,uv);
  float x=log10f(max(textureLod(uF,uv,uSoft).r,1e-8));
  vec4 L=lut(x,cs.b);
  float fog=1.-exp(-pow(cs.a/uTauF,2.)), F=L.r+(1.-L.r)*fog;
  float D=uDmax*F;
  // Siedentopf: variance of density = 0.434 D a / A, with a the mean developed-grain area and A the area one pixel sees
  float cell=max(uCell,uApert); vec2 p=uv*uUm/cell;
  float n=(vn(p)+vn(p*1.93+31.7)+.5*vn(p*.53+11.3))*1.57;
  float Dg=max(D+n*sqrt(.434*D*L.g*uPhiG)/cell,0.);
  float Dp=Dg+uStain*D;
  if(uMode==1){
    vec3 t=vec3(pow10(-(Dg+.22)))*pow(vec3(.93,.8,.55),vec3(uStain*D*2.2));
    o=vec4(enc(t*1.5),1.); return; }
  float lE=-(Dp-uDanchor)+uPE*.30103;
  float dp=uPDmax/(1.+exp(-uPS*(lE-uPM)));
  vec3 col=uBase*pow(vec3(pow10(-dp)),uEx);
  o=vec4(enc(col),1.); }`;

let P1,P2,PD,P3,texSrc,texA,texB,fbA,fbB,texLut,stT=[],stF=[],bufW=0,bufH=0,chW=0,chH=0,srcAsp=1.5,glOK=false,lutKey="";
function prog(fs){ const mk=(t,s)=>{ const sh=gl.createShader(t); gl.shaderSource(sh,s); gl.compileShader(sh);
    if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh)); return sh; };
  const p=gl.createProgram(); gl.attachShader(p,mk(gl.VERTEX_SHADER,VS)); gl.attachShader(p,mk(gl.FRAGMENT_SHADER,fs));
  gl.bindAttribLocation(p,0,"p"); gl.linkProgram(p); if(!gl.getProgramParameter(p,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u={}, n=gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS); for(let i=0;i<n;i++){ const a=gl.getActiveUniform(p,i); u[a.name]={l:gl.getUniformLocation(p,a.name), t:a.type}; }
  return {p,u}; }
function U(P,o){ gl.useProgram(P.p); for(const k in o){ const u=P.u[k]; if(!u) continue; const v=o[k];
  if(v instanceof Float32Array) gl.uniform1fv(u.l,v); else if(Array.isArray(v)) (v.length===2?gl.uniform2fv(u.l,v):gl.uniform3fv(u.l,v)); else if(u.t===gl.SAMPLER_2D||u.t===gl.INT) gl.uniform1i(u.l,v); else gl.uniform1f(u.l,v); } }
function initGL(){
  if(!gl || !(gl.getExtension("EXT_color_buffer_float")||gl.getExtension("EXT_color_buffer_half_float"))) return false;
  P1=prog(FS1); P2=prog(FS2); PD=prog(FSD); P3=prog(FS3);
  const b=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,b); gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
  texSrc=gl.createTexture(); texLut=gl.createTexture(); return true;
}
function clampTex(min){ gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,min); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE); }
function floatTarget(w,h){ const t=gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D,t);
  gl.texStorage2D(gl.TEXTURE_2D,Math.floor(Math.log2(Math.max(w,h)))+1,gl.RGBA16F,w,h); clampTex(gl.LINEAR_MIPMAP_LINEAR);
  const f=gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER,f); gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t,0);
  return [t,f]; }
function setSource(cv){
  let w=cv.width,h=cv.height; const sc=Math.min(1,2048/Math.max(w,h));
  if(sc<1){ const c2=document.createElement("canvas"); c2.width=Math.round(w*sc); c2.height=Math.round(h*sc); c2.getContext("2d").drawImage(cv,0,0,c2.width,c2.height); cv=c2; w=c2.width; h=c2.height; }
  srcAsp=w/h;
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,texSrc); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.SRGB8_ALPHA8,gl.RGBA,gl.UNSIGNED_BYTE,cv); gl.generateMipmap(gl.TEXTURE_2D); clampTex(gl.LINEAR_MIPMAP_LINEAR);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
  const s2=Math.min(1,1536/Math.max(w,h)); bufW=Math.max(4,Math.round(w*s2)); bufH=Math.max(4,Math.round(h*s2));
  chW=Math.max(2,bufW>>1); chH=Math.max(2,bufH>>1);
  [texA,texB,...stT].forEach(t=>t&&gl.deleteTexture(t)); [fbA,fbB,...stF].forEach(f=>f&&gl.deleteFramebuffer(f));
  [texA,fbA]=floatTarget(bufW,bufH); [texB,fbB]=floatTarget(bufW,bufH);
  stT=[]; stF=[]; for(let i=0;i<2;i++){ const [t,f]=floatTarget(chW,chH); stT.push(t); stF.push(f); }
  V.zoom=1; V.cx=V.cy=.5; fit(); dirty=true; schedule();
}

let dirty=true, raf=0, needSync=true, stCur=0;
function schedule(){ if(!raf) raf=requestAnimationFrame(()=>{ raf=0; if(needSync){ needSync=false; syncUI(); } render(); }); }
function render(){
  if(!glOK||!texA||!C) return;
  const {st,ctx}=C, w=ctx.w, sp=spectral(), ln=lensNow(), fm=by(FORMATS,S.format).mm, wMm=srcAsp>=1?fm:fm*srcAsp, wUm=wMm*1000;
  const pxPerMm=bufW/wMm, dxChem=wUm/chW;
  if(dirty){
    if(lutKey!==ctx.lutKey){ gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D,texLut);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,LUT_W,LUT_H,0,gl.RGBA,gl.FLOAT,ctx.lut); clampTex(gl.LINEAR); lutKey=ctx.lutKey; }
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D,texLut);
    // exposure
    gl.viewport(0,0,bufW,bufH);
    gl.bindFramebuffer(gl.FRAMEBUFFER,fbA); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,texSrc);
    U(P1,{uSrc:0,uW:sp.w,uCA:ln.ca,uDist:ln.dist,uVig:ln.vig,uHead:S.head,uAsp:srcAsp}); gl.drawArrays(gl.TRIANGLES,0,3);
    gl.bindTexture(gl.TEXTURE_2D,texA); gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindFramebuffer(gl.FRAMEBUFFER,fbB);
    U(P2,{uH:0,uAsp:srcAsp,uFlare:ln.flare,uGlow:ln.glow,uGlowLod:Math.log2(bufW/1536*12)+.01,uField:ln.field,
          uHal:st.hal,uHalLod:Math.max(Math.log2(.25*pxPerMm),.5),uScatter:st.sc,uQ:C.Q,uRecA:st.aMed,uRecT:st.tauR/Math.pow(2,S.shut)}); gl.drawArrays(gl.TRIANGLES,0,3);
    gl.bindTexture(gl.TEXTURE_2D,texB); gl.generateMipmap(gl.TEXTURE_2D);
    // development: reaction and transport, stepped through the whole time in the bath
    gl.viewport(0,0,chW,chH);
    gl.bindFramebuffer(gl.FRAMEBUFFER,stF[0]); gl.clearBufferfv(gl.COLOR,0,[w.R0,w.br0,0,0]);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D,stT[0]); gl.generateMipmap(gl.TEXTURE_2D);
    U(PD,{uState:1,uFilm:0,uLut:2,uR0:w.R0,uBr0:w.br0,uKs:w.ks,uK1:w.K1,uPKa1:w.pKa1,uN1:w.n1,uK2:w.K2,uPKa2:w.pKa2,
          uE0:w.e0,uEs:w.es,"uPHt[0]":w.pHt,uKbrF:w.kbrF,uKT:ctx.kT,uAg:st.agConc});
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,texB);
    let cur=0; const lod=d=>Math.max(Math.log2(1.5*d/dxChem),0);
    ctx.steps.forEach((s,i)=>{
      gl.bindFramebuffer(gl.FRAMEBUFFER,stF[1-cur]); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D,stT[cur]);
      U(PD,{uDt:s.dt,uKr:s.kappa,uKp:s.kappaP,uSr:s.s,uSp:s.sP,uMix:s.mix,uLodR:lod(s.delta),uLodP:lod(s.deltaP),uRb:ctx.Rb[i],uPb:ctx.Pb[i]});
      gl.drawArrays(gl.TRIANGLES,0,3); cur=1-cur;
      gl.bindTexture(gl.TEXTURE_2D,stT[cur]); gl.generateMipmap(gl.TEXTURE_2D);
    });
    stCur=cur; dirty=false;
  }
  const tn=by(TONES,S.tone), gi=Math.floor(S.grade), R=GRADE_R[gi]+(GRADE_R[Math.min(gi+1,5)]-GRADE_R[gi])*(S.grade-gi);
  const ps=6.09/R, tgt=.745/tn.dmax, pm=-Math.log(tgt/(1-tgt))/ps;      // mid grey prints at 18% reflectance
  gl.bindFramebuffer(gl.FRAMEBUFFER,null); gl.viewport(0,0,view.width,view.height);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,texB); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D,texSrc);
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D,texLut); gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D,stT[stCur]);
  U(P3,{uF:0,uSrc:1,uLut:2,uState:3,uMode:V.hold?2:(S.view==="neg"?1:0),uCenter:[V.cx,V.cy],uUm:[wUm,wUm/srcAsp],uZoom:V.zoom,
        uDmax:st.dmax*w.cp,uTauF:st.tauf,uPhiG:st.phi*w.grainF,uStain:w.stain,uSoft:Math.min(w.solv,2.5)*.12,
        uCell:4*Math.sqrt(st.aMed*st.phi),uApert:wUm/(view.width*V.zoom),uDanchor:C.anchor,uPS:ps,uPM:pm,uPE:S.pe,uPDmax:tn.dmax,uBase:tn.base,uEx:tn.ex});
  gl.drawArrays(gl.TRIANGLES,0,3);
  const um=wUm/(view.width*V.zoom);
  $("zoomtag").textContent = (V.zoom>1.01?V.zoom.toFixed(1)+"× · ":"")+(um<10?um.toFixed(1):um.toFixed(0))+" µm/px";
}

/* ---------- plots ---------- */
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
function setupCanvas(cv){ const dpr=Math.min(window.devicePixelRatio||1,2), w=cv.clientWidth, h=cv.clientHeight;
  if(cv.width!==Math.round(w*dpr)||cv.height!==Math.round(h*dpr)){ cv.width=Math.round(w*dpr); cv.height=Math.round(h*dpr); }
  const c=cv.getContext("2d"); c.setTransform(dpr,0,0,dpr,0,0); c.clearRect(0,0,w,h); return [c,w,h]; }
function wl2rgb(l){ let r=0,g=0,b=0;
  if(l<440){r=(440-l)/60*.7;b=1}else if(l<490){g=(l-440)/50;b=1}else if(l<510){g=1;b=(510-l)/20}else if(l<580){r=(l-510)/70;g=1}else if(l<645){r=1;g=(645-l)/65}else{r=1}
  return `rgb(${r*255|0},${g*255|0},${b*255|0})`; }
function plotSpec(sp){
  const [c,w,h]=setupCanvas($("pSpec")), L=6,R=6,T=6,B=22, X=l=>L+(l-400)/300*(w-L-R), Y=v=>T+(1-v)*(h-T-B);
  const ink=css("--ink"), mut=css("--muted"), line=css("--line"), red=css("--safelight");
  c.strokeStyle=line; c.lineWidth=1; c.beginPath(); for(let l=400;l<=700;l+=50){ c.moveTo(X(l)+.5,T); c.lineTo(X(l)+.5,h-B); } c.stroke();
  for(let l=400;l<700;l+=5){ c.fillStyle=wl2rgb(l); c.fillRect(X(l),h-B,Math.ceil((w-L-R)/60),3); }
  c.fillStyle=mut; c.font="10px "+css("--mono"); c.textAlign="center"; for(let l=400;l<=700;l+=100) c.fillText(l+(l===700?" nm":""), Math.min(Math.max(X(l),14),w-22), h-6);
  const path=f=>{ c.beginPath(); sp.rows.forEach((r,i)=>{ const y=Y(Math.min(f(r),1)); i?c.lineTo(X(r[0]),y):c.moveTo(X(r[0]),y); }); };
  path(r=>r[1]*r[2]); c.lineTo(X(700),Y(0)); c.lineTo(X(400),Y(0)); c.closePath(); c.fillStyle=red+"44"; c.fill();
  path(r=>r[1]*r[2]); c.strokeStyle=red; c.lineWidth=2; c.stroke();
  path(r=>r[2]); c.setLineDash([4,3]); c.lineWidth=1.2; c.stroke(); c.setLineDash([]);
  path(r=>r[1]); c.strokeStyle=ink; c.lineWidth=1.5; c.stroke();
}
function plotCurve(){
  const [c,w,h]=setupCanvas($("pCurve")), L=30,R=8,T=6,B=30, x0=-1.2,x1=3.6,dm=3.2;
  const X=x=>L+(x-x0)/(x1-x0)*(w-L-R), Y=d=>T+(1-Math.min(d,dm)/dm)*(h-T-B);
  const ink=css("--ink"), mut=css("--muted"), line=css("--line"), red=css("--safelight"), amb=css("--amber");
  c.font="10px "+css("--mono"); c.fillStyle=mut; c.strokeStyle=line; c.lineWidth=1;
  c.textAlign="right"; c.beginPath(); for(let d=0;d<=3;d++){ c.moveTo(L,Y(d)+.5); c.lineTo(w-R,Y(d)+.5); c.fillText(d.toFixed(1),L-5,Y(d)+3); }
  const off=Math.log10(.8/C.st.iso); c.textAlign="center";
  for(let a=Math.ceil(x0+off);a<=x1+off;a++){ const x=X(a-off); c.moveTo(x+.5,T); c.lineTo(x+.5,h-B); c.fillText((a>0?"+":"")+a+".0",x,h-B+11); }
  c.stroke(); c.textAlign="right"; c.fillText("log H, lux·s",w-R,h-B-4);
  const draw=(pts,col,dash)=>{ c.beginPath(); pts.forEach((p,i)=>i?c.lineTo(X(p[0]),Y(p[1])):c.moveTo(X(p[0]),Y(p[1])));
    c.strokeStyle=col; c.lineWidth=dash?1.3:2; c.setLineDash(dash?[5,3]:[]); c.stroke(); c.setLineDash([]); };
  draw(C.ptsN,amb,true); draw(C.pts,red,false);
  const Z=["0","I","II","III","IV","V","VI","VII","VIII","IX","X"]; c.textAlign="center";
  Z.forEach((z,i)=>{ const x=C.zoneV+(i-5)*.30103; if(x<x0||x>x1) return; const px=X(x);
    c.fillStyle=i===5?ink:mut; c.fillRect(px-.5,h-14,1,-4); if(i%2) c.fillText(z,px,h-3);
    if(i===5){ c.beginPath(); c.arc(px,Y(C.anchor),3.5,0,7); c.fillStyle=ink; c.fill(); } });
}
// Developer activity inside the emulsion through the development, as a share of the fresh bath.
function plotBath(){
  const [c,w,h]=setupCanvas($("pBath")), L=30,R=8,T=6,B=22, n=C.hi.length, X=i=>L+i/(n-1)*(w-L-R), Y=v=>T+(1-Math.min(v,1.1)/1.1)*(h-T-B);
  const ink=css("--ink"), mut=css("--muted"), line=css("--line"), red=css("--safelight");
  c.font="10px "+css("--mono"); c.fillStyle=mut; c.strokeStyle=line; c.lineWidth=1; c.textAlign="right"; c.beginPath();
  for(const v of [0,.5,1]){ c.moveTo(L,Y(v)+.5); c.lineTo(w-R,Y(v)+.5); c.fillText(Math.round(v*100)+"%",L-4,Y(v)+3); } c.stroke();
  c.textAlign="left"; c.fillText("0",L,h-6); c.textAlign="right"; c.fillText(fmtTime(C.ctx.time/60)+" min",w-R,h-6);
  c.fillStyle=mut; C.ctx.steps.forEach((s,i)=>{ if(s.mix) c.fillRect(X(i),h-B,1,4); });
  const draw=(a,col)=>{ c.beginPath(); a.forEach((p,i)=>i?c.lineTo(X(i),Y(p.act)):c.moveTo(X(i),Y(p.act))); c.strokeStyle=col; c.lineWidth=1.6; c.stroke(); };
  draw(C.lo,ink); draw(C.hi,red);
}
function readouts(sp){
  const {st,ctx,sen,nt,rHi}=C, w=ctx.w, speed=sen.iso, r10=v=>v>90?Math.round(v/10)*10:Math.round(v);
  $("rG").textContent=sen.G.toFixed(2);
  $("rN").textContent=nt.reached?fmtTime(nt.T/60):"not reached";
  $("rS").textContent="ISO "+r10(speed);
  $("rFog").textContent=sen.fog.toFixed(2);
  const L=densOf(C.xs0+1.6,ctx.steps.length?C.rHi.A:1,0,ctx);
  $("rR").textContent=(1000*Math.sqrt(.434*L.aEff/1810)).toFixed(0);
  $("rPH").textContent=w.pH.toFixed(1)+" → "+rHi.pH.toFixed(1);
  $("rDev").textContent=Math.round(100*rHi.R/w.R0)+"%";
  $("rBr").textContent=(rHi.P*119).toFixed(2)+" g/L";
  const rl=-Math.log2(C.eta); $("rRec").textContent=rl<.05?"none":"−"+rl.toFixed(1)+" stop";
  $("rF").textContent=sp.factor<.05?"none":(sp.factor>8?">8 stops":"+"+sp.factor.toFixed(1)+" stop");
}

/* ---------- UI ---------- */
function fill(sel,arr){ sel.innerHTML=""; arr.forEach((o,i)=>{ const op=document.createElement("option"); op.value=o.id!==undefined?o.id:i; op.textContent=o.n; sel.appendChild(op); }); }
const t2v = t => Math.log(t/T_MIN)/Math.log(T_MAX/T_MIN), v2t = v => T_MIN*Math.pow(T_MAX/T_MIN,v);
function syncUI(){
  compute(); const {st,dv,ctx,nt}=C, w=ctx.w, sp=spectral(), ln=lensNow();
  for(const k of ["scene","lens","filter","stock","format","dev","agit","tone","vol"]) $(k).value=S[k];
  fill($("dil"),dv.dil.map((d,i)=>({id:i,n:d.l}))); $("dil").value=C.di;
  $("head").value=S.head; $("headO").textContent="+"+S.head.toFixed(2).replace(/\.?0+$/,"")+" stop";
  $("stop").value=S.stop; $("stopO").textContent="f/"+(ln.fno<10?ln.fno.toFixed(1):Math.round(ln.fno));
  $("ei").value=S.ei; $("eiO").textContent="EI "+eiValue(st);
  $("shut").value=S.shut; $("shutO").textContent=fmtShutter();
  $("temp").value=S.temp; $("tempO").textContent=S.temp.toFixed(1)+" °C";
  $("time").value=t2v(S.time); $("timeO").textContent=fmtTime(S.time);
  $("autoN").checked=S.autoN;
  $("grade").value=S.grade; $("gradeO").textContent=S.grade.toFixed(1).replace(".0","");
  $("pe").value=S.pe; $("peO").textContent=(S.pe>0?"+":S.pe<0?"−":"")+Math.abs(S.pe).toFixed(2)+" stop";
  $("vPrint").setAttribute("aria-pressed",S.view!=="neg"); $("vNeg").setAttribute("aria-pressed",S.view==="neg");
  $("stockNote").textContent=st.note;
  $("stockD").textContent=`${st.tab?"tabular":"3-D"} crystals, median ${st.d0.toFixed(2)} µm · ${st.N.toFixed(0)} per µm² · ${st.coat} g Ag/m² · absorption × quantum efficiency ${st.aw.toFixed(2)} (fitted to ISO ${st.iso})`;
  $("devNote").textContent=dv.note+(S.autoN&&!nt.reached?" This bath runs out before normal contrast is reached; the time shown gives the most it can.":"");
  $("devF").textContent=`${dv.formula} Working bath: pH ${w.pH.toFixed(1)}, ${(w.R0*1000).toFixed(0)} meq/L reducing capacity, sulfite ${(w.so3*126).toFixed(0)} g/L.`;
  $("lensNote").textContent=ln.L.note;
  const E=$("edge"); E.innerHTML="";
  [st.n, dv.n+" "+dv.dil[C.di].l, fmtTime(S.time)+" @ "+S.temp.toFixed(1)+" °C", "EI "+eiValue(st), C.ag.n, "Grade "+$("gradeO").textContent]
    .forEach((s,i)=>{ if(i){ const sep=document.createElement("i"); sep.textContent="▸"; E.appendChild(sep);} E.appendChild(document.createTextNode(s)); });
  plotSpec(sp); plotCurve(); plotBath(); readouts(sp);
}
function change(){ needSync=true; dirty=true; schedule(); }
let userCanvas=null;
function loadScene(){
  if(S.scene==="user"&&!userCanvas) S.scene="valley";
  setSource(S.scene==="night"?sceneNight():S.scene==="user"?userCanvas:sceneValley());
}
function fit(){
  const stg=$("stage"), W=stg.clientWidth, H=stg.clientHeight; if(!W||!H) return;
  let w=W, h=w/srcAsp; if(h>H){ h=H; w=h*srcAsp; }
  const dpr=Math.min(window.devicePixelRatio||1,2);
  view.style.width=Math.round(w)+"px"; view.style.height=Math.round(h)+"px";
  const bw=Math.round(w*dpr), bh=Math.round(h*dpr); if(view.width!==bw||view.height!==bh){ view.width=bw; view.height=bh; }
  schedule();
}
function clampView(){ V.zoom=Math.min(Math.max(V.zoom,1),32); const m=.5/V.zoom; V.cx=Math.min(Math.max(V.cx,m),1-m); V.cy=Math.min(Math.max(V.cy,m),1-m); }
function zoomAt(f,ux,uy){
  const px=V.cx+(ux-.5)/V.zoom, py=V.cy+(uy-.5)/V.zoom; V.zoom*=f; clampView(); V.cx=px-(ux-.5)/V.zoom; V.cy=py-(uy-.5)/V.zoom; clampView(); schedule(); }

function bind(){
  fill($("scene"),SCENES); fill($("lens"),LENSES); fill($("filter"),FILTERS); fill($("stock"),STOCKS); fill($("format"),FORMATS);
  fill($("dev"),DEVS); fill($("agit"),AGIT); fill($("tone"),TONES); fill($("vol"),VOLS);
  const sel=(id,fn)=>$(id).addEventListener("change",e=>{ fn(e.target.value); change(); });
  sel("scene",v=>{ if(v==="user"&&!userCanvas){ $("file").click(); return; } S.scene=v; loadScene(); });
  sel("lens",v=>S.lens=v); sel("filter",v=>S.filter=v); sel("format",v=>S.format=v); sel("agit",v=>S.agit=v); sel("tone",v=>S.tone=v); sel("vol",v=>S.vol=v);
  sel("stock",v=>{ S.stock=v; S.ei=0; }); sel("dev",v=>{ S.dev=v; S.dil=0; }); sel("dil",v=>S.dil=+v);
  const rng=(id,fn)=>$(id).addEventListener("input",e=>{ fn(+e.target.value); change(); });
  rng("head",v=>S.head=v); rng("stop",v=>S.stop=v); rng("ei",v=>S.ei=v); rng("shut",v=>S.shut=v); rng("temp",v=>S.temp=v);
  rng("time",v=>{ S.time=v2t(v); S.autoN=false; });
  const pr=(id,fn)=>$(id).addEventListener("input",e=>{ fn(+e.target.value); needSync=true; schedule(); });   // print controls do not redevelop
  pr("grade",v=>S.grade=v); pr("pe",v=>S.pe=v);
  $("tone").addEventListener("change",()=>{});
  $("autoN").addEventListener("change",e=>{ S.autoN=e.target.checked; change(); });
  $("panel").addEventListener("submit",e=>e.preventDefault());
  $("vPrint").onclick=()=>{ S.view="print"; needSync=true; schedule(); }; $("vNeg").onclick=()=>{ S.view="neg"; needSync=true; schedule(); };
  const hb=$("holdSrc"), hold=v=>{ V.hold=v; schedule(); };
  hb.addEventListener("pointerdown",()=>hold(true)); ["pointerup","pointerleave","pointercancel","blur"].forEach(ev=>hb.addEventListener(ev,()=>hold(false)));
  hb.addEventListener("keydown",e=>{ if(e.key===" "||e.key==="Enter") hold(true); }); hb.addEventListener("keyup",()=>hold(false));
  $("zIn").onclick=()=>zoomAt(1.6,.5,.5); $("zOut").onclick=()=>zoomAt(1/1.6,.5,.5); $("zFit").onclick=()=>{ V.zoom=1; clampView(); schedule(); };
  view.addEventListener("wheel",e=>{ e.preventDefault(); const r=view.getBoundingClientRect(); zoomAt(Math.exp(-e.deltaY*.0015),(e.clientX-r.left)/r.width,1-(e.clientY-r.top)/r.height); },{passive:false});
  let drag=null;
  view.addEventListener("pointerdown",e=>{ drag={x:e.clientX,y:e.clientY}; view.setPointerCapture(e.pointerId); view.classList.add("drag"); });
  view.addEventListener("pointermove",e=>{ if(!drag) return; const r=view.getBoundingClientRect(); V.cx-=(e.clientX-drag.x)/r.width/V.zoom; V.cy+=(e.clientY-drag.y)/r.height/V.zoom; drag={x:e.clientX,y:e.clientY}; clampView(); schedule(); });
  const end=()=>{ drag=null; view.classList.remove("drag"); }; view.addEventListener("pointerup",end); view.addEventListener("pointercancel",end);
  view.addEventListener("dblclick",e=>{ const r=view.getBoundingClientRect(); zoomAt(V.zoom>1.5?1/V.zoom:6,(e.clientX-r.left)/r.width,1-(e.clientY-r.top)/r.height); });
  const openFile=f=>{ if(!f||!f.type.startsWith("image/")) return; const url=URL.createObjectURL(f), im=new Image();
    im.onload=()=>{ const c=document.createElement("canvas"), sc=Math.min(1,2048/Math.max(im.naturalWidth,im.naturalHeight)); c.width=Math.round(im.naturalWidth*sc); c.height=Math.round(im.naturalHeight*sc);
      c.getContext("2d").drawImage(im,0,0,c.width,c.height); URL.revokeObjectURL(url); userCanvas=c; S.scene="user"; loadScene(); change(); };
    im.onerror=()=>{ URL.revokeObjectURL(url); $("lensNote").textContent="That file could not be read as an image. Try a JPEG or PNG."; };
    im.src=url; };
  $("file").addEventListener("change",e=>{ openFile(e.target.files[0]); e.target.value=""; });
  const stg=$("stage"); stg.addEventListener("dragover",e=>e.preventDefault()); stg.addEventListener("drop",e=>{ e.preventDefault(); openFile(e.dataTransfer.files[0]); });
  new ResizeObserver(()=>{ fit(); needSync=true; schedule(); }).observe(stg);
}

function start(saved){
  if(saved&&saved.stock) S=Object.assign({},DEFAULTS,saved); if(S.scene==="user") S.scene="valley";
  if(!DEVS.some(d=>d.id===S.dev)){ S.dev="d76"; S.dil=1; }
  bind();
  try{ glOK=initGL(); }catch(err){ glOK=false; console.error(err); }
  if(!glOK){ const m=$("msg"); m.style.display="flex"; m.textContent="This browser cannot render floating-point WebGL2 buffers, which the film simulation needs. The curves below still respond to the controls."; }
  syncUI(); needSync=false;
  if(glOK) loadScene();
  if(document.fonts&&document.fonts.ready) document.fonts.ready.then(()=>{ needSync=true; schedule(); });
  window.claude?.hot?.snapshot?.(()=>S);
}
window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data ?? {});
