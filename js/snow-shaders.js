'use strict';
// Шейдеры зимы: снежный рельеф и лёд, деревья вблизи и вдали, снегопад, снежная пыль, глубина для теней от фар.
(() => {
const ND = globalThis.ND, { H, LIB } = ND.glsl;
const OUT = `layout(location=0) out vec4 g0; layout(location=1) out vec4 g1; layout(location=2) out vec4 g2;
`;
const FS_NONE = `#version 300 es
precision mediump float; void main(){}`;

/* ── Земля. aU: смещение от оси, путь, расстояние от бровки, лёд. Вблизи её заменяет сетка из relief.js, uCut: её круг ── */
const VS_SNOW = `#version 300 es
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in vec4 aU;
uniform mat4 uVP; uniform vec3 uOff,uOrg; out vec3 vP,vN; out vec4 vU; out vec2 vW; out float vY; void main(){ vP=aP+uOff; vN=aN; vU=aU; vW=aP.xz+uOrg.xz; vY=aP.y+uOrg.y; gl_Position=uVP*vec4(vP,1.); }`;
/* Карты высот: C0 подробная, C1 средняя. R высота над опорной землёй, G утоптано. BA: высота, путь, смещение, бровка; BN: наклон, лёд, зона */
const MAPS = `
uniform sampler2D uBA,uBN,uC0,uC1; uniform vec2 uT0,uT1; uniform vec4 uK; uniform vec3 uC; uniform float uS;
float amp(float dc){ return smoothstep(uC.z,uC.z*.78,dc); }
`;
const FS_SNOW = near => H + (near ? '#define NEAR\n' : '') + LIB + `
in vec3 vP,vN; in vec4 vU; in float vY; ` + OUT + `
uniform sampler2D uNoise; uniform sampler2DArray uSnT; uniform vec4 uCar[12]; uniform int uCarN;
#ifdef NEAR
in vec2 vR; in float vZ; uniform vec2 uMod; uniform vec3 uL0,uL1; uniform float uFr,uHL,uY;
#define uZ vZ
` + (near ? MAPS : '') + `
// Высота и наклон снега под точкой экрана: x высота, yz наклон, w утоптано
vec4 lay(sampler2D C,vec2 p,vec2 a,vec2 b,float k,float cell,float fw){ float E=max(cell,fw*.75); vec2 e=vec2(E*k,0.); vec2 c=textureGrad(C,p,a,b).rg; return vec4(c.r,(textureGrad(C,p+e.xy,a,b).r-textureGrad(C,p-e.xy,a,b).r)/(2.*E),(textureGrad(C,p+e.yx,a,b).r-textureGrad(C,p-e.yx,a,b).r)/(2.*E),c.g); }
vec4 relief(vec2 r,vec2 a,vec2 b,float dc){ float w=smoothstep(14.,17.5,dc),fw=min(length(a),length(b)); vec4 o=vec4(0.); if(w<1.)o=lay(uC0,(r+uT0)*uK.x,a*uK.x,b*uK.x,uK.x,uK.z,fw)*(1.-w); if(w>0.)o+=lay(uC1,(r+uT1)*uK.y,a*uK.y,b*uK.y,uK.y,uK.w,fw)*w; return o; }
float top(vec2 r,float l){ float dc=distance(r,uC.xy); return textureLod(uBA,r/uS,0.).x+(dc<15.?textureLod(uC0,(r+uT0)*uK.x,l).r:textureLod(uC1,(r+uT1)*uK.y,l-1.32).r)*amp(dc); }
// Видна ли фара из этой точки: идём к лампе над картой высот. Лампа выбирается через раз, TAA складывает две тени в одну мягкую
float lit(vec2 r,float y,float fw){ float j=ign(gl_FragCoord.xy,uFr); vec3 L=(fract(j*7.31+uFr*.5)<.5?uL0:uL1)-vec3(r.x,y,r.y); float D=length(L.xz); if(D<.9)return 1.; vec2 q=L.xz/D; float k=L.y/D,v=1.,M=min(D-.7,3.4),l0=max(0.,log2(fw/uK.z));
  for(int i=0;i<10;i++){ float t=.05+M*pow((float(i)+j)*.1,1.8); v=min(v,1.-(top(r+q*t,max(l0,log2(t*.10/uK.z)))-y-t*k-.007-t*.035)/(t*.05+.020)); /* запас: на склоне вдоль луча грани карты иначе рябят */ if(v<=0.)return 0.; } return v; }
#else
in vec2 vW; uniform float uZ; uniform vec3 uCut;
#endif
vec3 grad(vec3 p1,vec3 p2,float a,float b){ vec3 g=p1*a+p2*b; return g/max(length(g),1e-9); }
float box2(vec2 p,vec2 h){ vec2 q=abs(p)-h; return length(max(q,0.))+min(max(q.x,q.y),0.); }
void main(){
#ifdef NEAR
  float dc=distance(vR,uC.xy); if(dc>uC.z||vY<-500.)discard; vec2 vW=vR+uMod; vec4 rl=vec4(0.); float fw=length(vP)*.0012;
#else
  if(uCut.z>0.&&distance(vP.xz,uCut.xy)<uCut.z)discard;
#endif
  vec3 G=normalize(vN),N=G; float d=vU.x,s=vU.y,e=vU.z,ad=abs(d),dist=length(vP),fade=sat(1.-dist/60.);
  vec4 m=texture(uNoise,vW/128.),m2=texture(uNoise,vW/21.3333); float deep=smoothstep(-.60,.70,e+(m2.r-.5)*.7);
  vec4 a=texture(uSnT,vec3(d*.25,s*.25,0.)),b=texture(uSnT,vec3(d*.25+.37,s*.125+.21,0.)); a=mix(a,b,smoothstep(.35,.65,m2.g)); // укатанная дорога
  float rq=(ad-.84+(m.g-.5)*.34)/.34,rut=exp(-rq*rq),worn=smoothstep(.40,.66,texture(uNoise,vec2(d*.09+.3,s*.0125)).r*.62+m2.g*.38); rut*=.45+.55*worn; vec3 road=mix(vec3(.62,.655,.71),vec3(.235,.255,.285),rut*.80)*(.46+1.04*a.b); road*=1.-.26*worn*(1.-smoothstep(1.9,3.,ad));
  float tongue=smoothstep(.50,.66,texture(uNoise,vec2(d*.055+s*.0125,s*.034375)).g*.72+m2.r*.28)*(1.-.55*rut)*smoothstep(.0,2.2,ad+.9); /* языки свежего снега поперёк дороги */ road=mix(road,vec3(.23,.20,.165),smoothstep(.60,.86,m2.a*.6+a.b*.4)*(uZ>.5&&uZ<1.5?.45:.16)*(1.-smoothstep(.5,2.6,ad)*.5));
  vec4 f=texture(uSnT,vec3(vW*.25,1.)),f2=texture(uSnT,vec3(vW*.0625,1.)); vec3 fresh=vec3(.79,.825,.88)*(.74+.30*f.b+.18*f2.b); // нетронутый снег
  vec4 cl=texture(uSnT,vec3(vW*.40625,2.)); float ch=deep*smoothstep(3.4,.4,e)*smoothstep(-.7,.1,e); fresh*=mix(1.,.70+.55*cl.b,ch);
  float dp=max(deep,tongue*.80),press=0.;
#ifdef NEAR
  rl=relief(vR,dFdx(vR),dFdy(vR),dc); float am=amp(dc),pit=(rl.x-textureLod(uC1,(vR+uT1)*uK.y,4.).r)*am; rl*=am; press=sat(rl.w); // колесо прижало снег: он плотный, темнее и глаже
  dp*=1.-.75*press; road=mix(road,vec3(.36,.385,.425)*(.70+.6*a.b),press*.55); fresh*=1.+clamp(pit*2.2,-.22,.10);
#endif
  vec3 alb=mix(road,fresh,dp); float rough=mix(mix(.58,.30,rut),.82,dp),spec=mix(mix(.32,.60,rut),.20,dp); rough=mix(rough,.46,press*.6);
  vec2 ga=(a.rg-.5)*1.25,gw=(f.rg-.5)*.95+(f2.rg-.5)*.9+(cl.rg-.5)*1.5*ch; float kn=.22+.78*fade;
#ifdef NEAR
  N=normalize(vec3(G.x-rl.y*G.y,G.y,G.z-rl.z*G.y)); kn*=mix(1.,.45*(1.-.7*press),am); if(dist<12.){ vec4 g=texture(uSnT,vec3(vW*1.25,1.)); float k=(1.-dist/12.)*(1.-.6*press); g.rg-=.5; N=normalize(N+vec3(g.x,0.,g.y)*k*1.5); alb*=1.+(g.b-.5)*.55*k; } // крупное уже в карте высот, здесь только зерно
#endif
  vec3 q1=cross(dFdy(vP),G),q2=cross(G,dFdx(vP)); /* следы повёрнуты вместе с дорогой, остальной снег лежит по осям мира */ N=normalize(N+mix(grad(q1,q2,dFdx(d),dFdy(d))*ga.x+grad(q1,q2,dFdx(vU.y),dFdy(vU.y))*ga.y,vec3(gw.x,0.,gw.y),dp)*kn);
  float glint=0.; if(dist<24.){ // искры на кристаллах: ячейка растёт с расстоянием, чтобы искра была не мельче пары точек экрана и пережила сглаживание. Вспыхивает она только в луче фар, поэтому считает её свет
    float lv=max(floor(log2(dist*.36)),0.); vec2 q=vW*88.*exp2(-lv),i=floor(q),c=fract(q)-.5; glint=step(.986,h21(i+lv*17.))*step(dot(c,c),.17)*step(vU.w,.5); }
  float ice=vU.w; if(ice>.01){
    vec4 c=texture(uNoise,vW/10.6667),c2=texture(uNoise,vW/4.); float k=smoothstep(.36,.60,ice+(m2.r-.5)*.45+(a.b-.5)*.30),dust=smoothstep(.50,.70,m.r*.35+c.g*.45+a.b*.25)*.85*(1.-.8*press);
    float cr=smoothstep(.020,.002,abs(c.a-.5))+.55*smoothstep(.022,.004,abs(c2.a-.52))*step(.45,c.r); vec3 ic=vec3(.022,.037,.050)+vec3(.018,.040,.046)*smoothstep(.4,.8,c2.r)+vec3(.34,.40,.45)*cr*.65; ic=mix(ic,road*.95,dust);
    alb=mix(alb,ic,k); rough=mix(rough,mix(.10+.10*c2.g,.52,dust),k); spec=mix(spec,mix(1.,.34,dust),k); N=normalize(mix(N,G+vec3(c.r-.5,0.,c.g-.5)*.05,k*(1.-dust))); }
  float st=smoothstep(.83,.70,G.y+(m2.g-.5)*.18+(f.b-.5)*.10)*smoothstep(2.6,4.6,e); if(st>0.){ vec4 r=texture(uNoise,vec2(vY*.109375+vW.x*.03125,(vW.x+vW.y)*.046875)),r2=texture(uNoise,vec2(vW.x+vW.y,vY*2.)*.2109375); vec3 rk=vec3(.105,.098,.092)*(.35+1.0*r.r*r2.g+.4*r2.r); alb=mix(alb,rk,st); rough=mix(rough,.62,st); spec=mix(spec,.45,st); N=normalize(N+vec3(r.r-.5,r2.r-.5,r.g-.5)*1.1*st); }
  for(int i=0;i<uCarN;i++){ vec4 k=uCar[i]; vec2 p=vP.xz-k.xy; p=vec2(k.w*p.x+k.z*p.y,-k.z*p.x+k.w*p.y); if(dot(p,p)>16.)continue; float o=smoothstep(-.45,.60,box2(p,vec2(.75,2.05))); alb*=mix(.14,1.,o); }
  float mark=glint*16.; // целая часть блеска едет в свет: 0–15 тень рельефа от фар, 16 искра
#ifdef NEAR
  if(uHL>.5&&dc<uC.z*.98)mark+=floor((1.-(.10+.90*sat(lit(vR,textureLod(uBA,vR/uS,0.).x+rl.x,fw))))*15.+ign(gl_FragCoord.yx+9.,uFr)*.99);
#endif
  spec=min(spec,1.)+2.*mark;
  g0=vec4(alb,rough); g1=vec4(N,spec); g2=vec4(0.,0.,0.,1.);
}`;

/* ── Рельеф вблизи: опорная карта сверху, карта мелких высот, отпечатки, сетка ── */
const VS_RBASE = `#version 300 es
precision highp float; layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in vec4 aU; uniform vec3 uOff; uniform float uS,uZ,uS0; out vec4 a,b; void main(){ vec3 p=aP+uOff; a=vec4(p.y,aU.y+1920.*floor((uS0-aU.y)/1920.+.5),aU.x,aU.z); /* путь считаем от машины: на отметке 1920 он не должен падать в ноль посреди карты */ b=vec4(aN.xz/max(aN.y,.15),aU.w,uZ); gl_Position=vec4(p.xz/uS*2.-1.,-p.y/400.,1.); }`;
const FS_RBASE = H + `in vec4 a,b; layout(location=0) out vec4 o0; layout(location=1) out vec4 o1; void main(){ o0=a; o1=b; }`;
const FS_MICRO = H + LIB + `
out vec4 o; uniform sampler2D uBA,uBN,uNoise; uniform sampler2DArray uSnT; uniform vec2 uShift,uMod; uniform float uCell,uS,uY;
vec4 nx(vec2 p,float k){ return textureLod(uNoise,p,max(0.,log2(uCell*k*256.))); } vec4 sx(vec2 p,float l,float k){ return textureLod(uSnT,vec3(p,l),max(0.,log2(uCell*k*512.))); }
void main(){
  vec2 r=(gl_FragCoord.xy+uShift)*uCell,w=r+uMod; vec4 A=texture(uBA,r/uS),B=texture(uBN,r/uS); float d=A.z,s=A.y,e=A.w,ice=B.z,z=B.w,ad=abs(d),gy=1./sqrt(1.+dot(B.xy,B.xy));
  vec4 m=nx(w/128.,.0078),m2=nx(w/21.3333,.0469); float deep=smoothstep(-.60,.70,e+(m2.r-.5)*.7);
  vec4 a=mix(sx(vec2(d,s)*.25,0.,.25),sx(vec2(d*.25+.37,s*.125+.21),0.,.25),smoothstep(.35,.65,m2.g));
  float rq=(ad-.84+(m.g-.5)*.34)/.34,rut=exp(-rq*rq),worn=smoothstep(.40,.66,nx(vec2(d*.09+.3,s*.0125),.09).r*.62+m2.g*.38);
  float tongue=smoothstep(.50,.66,nx(vec2(d*.055+s*.0125,s*.034375),.055).g*.72+m2.r*.28)*(1.-.55*rut)*smoothstep(.0,2.2,ad+.9),ch=deep*smoothstep(3.6,.7,e)*smoothstep(-.7,.1,e);
  float c1=sx(vec2(d*.15625+.13,s*.078125),2.,.12).b, /* глыбы вытянуты вдоль вала, как их кладёт грейдер */ c2=sx(w*.40625+.31,2.,.406).b,f=sx(w*.25,1.,.25).b,f2=sx(w*.0625,1.,.0625).b,open=z>1.5?1.:.35;
  // дорога: рисунок шин, выбитые колеи с кромкой, крошка у вала и между колеями, наметённые языки
  float edge=abs(rq)-1.5,road=(a.b-.5)*.034-.026*smoothstep(1.35,.70,abs(rq)+(f-.5)*.7)*(.25+.75*worn)+.030*exp(-edge*edge*6.)*(c2-.2)*(.3+worn),crumb=smoothstep(.50,.92,c2)*(smoothstep(-1.5,-.1,e)*.055+.020*exp(-d*d*7.)); road+=crumb*(1.-rut)+tongue*(.018+.03*(f-.4));
  // вал: глыбы от грейдера, комья помельче. Дальше целина: волны, надувы, заструги на открытом месте
  float rough=.30+.95*smoothstep(.34,.62,nx(w*.0390625+.17,.039).g),bank=((c1-.38)*.36+(c2-.38)*.095)*rough, /* местами вал замело, там он гладкий */ sas=nx(vec2(dot(w,vec2(5.,3.)),dot(w,vec2(-9.,15.)))/128.,.137).r; sas=1.-abs(sas*2.-1.); float field=(f2-.5)*.13+(f-.5)*.035+sas*sas*sas*.085*open; field*=1.-.6*ch;
  float h=mix(road,field+bank*ch,deep),k=smoothstep(.36,.60,ice+(m2.r-.5)*.45+(a.b-.5)*.30); h*=1.-.92*k;
  float st=smoothstep(.83,.70,gy+(m2.g-.5)*.18+(f-.5)*.10)*smoothstep(2.6,4.6,e); if(st>0.){ vec2 v=vec2(w.x+w.y,(A.x+uY)*2.)*.0546875; h+=st*((nx(v,.1).r-.5)*.36+(nx(v*4.,.4).g-.5)*.10); }
  o=vec4(h,0.,0.,1.);
}`;
/* Отпечаток: четырёхугольник L0 R0 L1 R1, глубина, путь, занос, вид. Рисуется дважды. uDeep=0: мелкий след заменяет снег, по краям ложится валик. uDeep=1: глубокая колея и днище выбирают снег до дна, берётся меньшая высота, поэтому они не засыпают друг друга */
const VS_MARK = `#version 300 es
precision highp float; layout(location=0) in vec4 iA; layout(location=1) in vec4 iB; layout(location=2) in vec4 iC; layout(location=3) in vec4 iD; uniform vec2 uO,uShift; uniform float uCell,uN,uDeep; out vec3 q; out vec3 k; out vec2 r; flat out float kind,skew;
void main(){ bool R=(gl_VertexID&1)==1,E=gl_VertexID>1; vec2 l=E?iB.xy:iA.xy,t=E?iB.zw:iA.zw; float w=distance(l,t); q=vec3(R?1.:-1.,E?iC.w:iC.z,w); k=vec3(E?iC.y:iC.x,E?iD.y:iD.x,iC.w-iC.z); kind=iD.z; skew=iD.w; r=(R?t:l)-uO; gl_Position=vec4((r/uCell-uShift)/uN*2.-1.,0.,1.); if(uDeep>.5&&(kind>1.5&&kind<4.5||kind!=1.&&max(iC.x,iC.y)<.04))gl_Position=vec4(2.,2.,2.,1.); }`;
const FS_MARK = H + LIB + `
in vec3 q,k; in vec2 r; flat in float kind,skew; out vec4 o; uniform sampler2D uNoise; uniform float uCell,uDeep; uniform vec2 uMod;
float ell(vec2 p,vec2 c,vec2 h){ p=(p-c)/h; return smoothstep(1.,.62,length(p)); }
void main(){
  int t=int(kind+.5); float dep=k.x,sl=min(abs(k.y),1.),x=q.x*q.z*.5,ax=abs(x),v=q.y,sm=max(.016,uCell*.75); vec4 n=texture(uNoise,(r+uMod)*.25),n2=texture(uNoise,(r+uMod)*1.25);
  if(t==2){ float R=length(vec2(q.x,v/k.z*2.-1.)); o=vec4(-dep*smoothstep(1.,.10,R)*(.8+.5*n.r)+dep*.35*smoothstep(.55,.8,R)*smoothstep(1.,.8,R)*(n2.r-.2),0.,0.,0.); return; }
  if(t==3||t==4){ vec2 p=vec2(q.x,v/k.z*2.-1.); float a=t==3?max(ell(p,vec2(0.,.22),vec2(.62,.56)),ell(p,vec2(0.,-.46),vec2(.50,.34))):max(max(ell(p,vec2(-.52,.52),vec2(.34,.44)),ell(p,vec2(.52,.42),vec2(.34,.44))),max(ell(p,vec2(-.10,-.28),vec2(.24,.26)),ell(p,vec2(.12,-.74),vec2(.24,.26)))); float rim=smoothstep(1.,.7,length(p))*(1.-a); o=vec4(-dep*a+dep*.18*rim*n2.r,a*.7,0.,a); return; }
  float hw=q.z*.5-.14,old=t==5?1.:0.; if(old>.5)sm=max(sm,.045); sm=max(sm,dep*.38); /* стенка глубокой колеи осыпается */
  if(t==1){ float c=smoothstep(hw+.06,hw-.04,ax),b=(ax-hw)/.14; o=uDeep>.5?vec4(-dep+(n.r-.5)*.07+(n2.r-.5)*.03+(1.-c)*.6,1e3,0.,0.):vec4(step(0.,b)*(1.-b)*dep*.28*n.g,0.,0.,0.); return; }
  float core=smoothstep(hw+sm,hw-sm,ax+(n2.r-.5)*.03*old),fine=1.-smoothstep(.022,.040,uCell); // протектор: ёлочка из блоков и две продольные канавки, в заносе смазан в полосы
  float g=abs(fract(v/.0711111+ax*4.2)-.5),lug=smoothstep(.13,.27,g)*smoothstep(.006,.018,abs(ax-.038)); lug=(1.-lug)*(1.-sl)*fine*(1.-.7*old); float str=(texture(uNoise,vec2(x*1.9,v*.016)).b-.5)*.6+(texture(uNoise,vec2(x*.8,v*.031)).g-.5);
  float tr=min(dep*.45+.004,.014),floor_=-dep+tr*lug+str*(.004+dep*.10)*sl+(n2.g-.5)*.006*(1.+old),b=max(0.,(ax-hw)/.14),side=1.+.92*skew*sign(q.x);
  float berm=b*exp(1.-b*3.2)*3.2*(1.-b)*(dep*.60+.005)*(.25+1.25*n2.r*n.r*1.6)*side*(1.-.5*old),al=core+(1.-core)*.28*(1.-min(b,1.));
  float dp=smoothstep(.04,.06,dep),pr=core*smoothstep(-.006,.010,dep)*(1.-.45*old); o=uDeep>.5?vec4(floor_+(1.-core)*(dep*1.3+.05)+smoothstep(hw+sm*.6,hw+.14,ax)*.6+(1.-dp)*.6,1e3,0.,0.):vec4(core*(1.-dp)*floor_+(1.-core)*berm,pr,0.,al*(1.-core*dp));
}`;
const VS_NEAR = `#version 300 es
precision highp float; precision highp sampler2D; layout(location=0) in vec2 aG; layout(location=1) in vec4 iT; uniform mat4 uVP; uniform vec3 uCam; uniform vec2 uMod; uniform float uY; out vec3 vP,vN; out vec4 vU; out vec2 vR; out float vY,vZ;` + MAPS + `
void main(){
  vec2 r=(iT.xy+aG)*iT.z; float m=clamp((distance(r,uC.xy)/iT.w-.83)/.15,0.,1.); r=(iT.xy+(aG-fract(aG*.5)*2.*m))*iT.z; // у края своего круга узлы съезжают на сетку соседа покрупнее
  vec4 A=textureLod(uBA,r/uS,0.),B=textureLod(uBN,r/uS,0.); float dc=distance(r,uC.xy),l=log2(iT.z*.55)+m,w=smoothstep(14.,17.5,dc),h=0.; if(w<1.)h=textureLod(uC0,(r+uT0)*uK.x,max(0.,l-log2(uK.z))).r*(1.-w); if(w>0.)h+=textureLod(uC1,(r+uT1)*uK.y,max(0.,l-log2(uK.w))).r*w;
  vP=vec3(r.x,A.x+h*amp(dc),r.y)-uCam; vN=normalize(vec3(B.x,1.,B.y)); vU=vec4(A.z,A.y,A.w,B.z); vR=r; vY=A.x<-500.?-1e3:A.x+uY; vZ=B.w; gl_Position=uVP*vec4(vP,1.);
}`;

/* ── Дерево вблизи. iP: место и поворот, iC: рост, прозрачность перехода, наклон, оттенок ── */
const VS_TREE = `#version 300 es
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in vec2 aT; layout(location=3) in vec2 aK; layout(location=5) in vec4 iP; layout(location=6) in vec4 iC;
uniform mat4 uVP; uniform float uT,uWind; out vec3 vP,vN,vL; out vec2 vT; out float vA; flat out int vM; flat out vec4 vC;
void main(){ float c=cos(iP.w),s=sin(iP.w); vec3 p=aP*iC.x; vM=int(aK.x+.5); if(vM==1){ float k=length(aP.xz)*uWind; p.y+=sin(uT*2.1+iP.w*7.+aP.y*1.3)*k*.020; p.x+=sin(uT*1.7+iP.w*5.+aP.y)*k*.022; } p.x+=(iC.z+sin(uT*1.1+iP.w*9.)*uWind*.006)*p.y;
  vL=aP; vP=vec3(c*p.x-s*p.z,p.y,s*p.x+c*p.z)+iP.xyz; vN=vec3(c*aN.x-s*aN.z,aN.y,s*aN.x+c*aN.z); vT=aT; vA=aK.y; vC=iC; gl_Position=uVP*vec4(vP,1.); }`;
const TREE = `
in vec3 vP,vN,vL; in vec2 vT; in float vA; flat in int vM; flat in vec4 vC; uniform sampler2D uTC,uTN,uNoise; uniform float uFr;
void surf(out vec3 alb,out vec3 N,out float rough,out float spec){
  N=normalize(vN); if(vM==1){
    vec4 c=texture(uTC,vT,-.6),n=texture(uTN,vT); if(c.a<CUT)discard; vec3 p1=dFdx(vP),p2=dFdy(vP); vec2 u1=dFdx(vT),u2=dFdy(vT); vec3 F=cross(p1,p2); vec3 x=cross(p2,N),y=cross(N,p1),T=x*u1.x+y*u2.x,B=x*u1.y+y*u2.y; float k=inversesqrt(max(max(dot(T,T),dot(B,B)),1e-12)); vec2 g=(n.rg-.5)*2.; N=normalize(N+(T*g.x+B*g.y)*k*.95);
    alb=c.rgb*c.rgb*mix(vec3(.62,.66,.58),vec3(1.),n.b)*(.86+.28*vC.w); rough=mix(.58,.78,n.b); spec=mix(.30,.20,n.b); alb*=mix(.34,1.,vA)*mix(.55,1.,sat(n.a*1.5)); }
  else { vec4 a=texture(uNoise,vec2(vT.x*.75,vL.y*.075)),b=texture(uNoise,vec2(vT.x*2.25,vL.y*.36)); float cr=smoothstep(.30,.62,a.r*.55+b.g*.45); alb=vM==2?mix(vec3(.085,.062,.048),vec3(.225,.105,.048),smoothstep(4.,8.5,vL.y)):vec3(.090,.074,.062); alb*=.22+1.05*cr; N=normalize(N+vec3(a.r-.5,(b.r-.5)*.6,a.g-.5)*.9);
    float sn=smoothstep(.50,.74,dot(normalize(vN),vec3(.62,.10,-.78))*.42+.36+(b.a-.5)*.55+.35*smoothstep(.55,.0,vL.y)); alb=mix(alb,vec3(.76,.80,.86),sn); rough=.80; spec=.18; alb*=vA; }
}
`;
const FS_TREE = H + LIB + `#define CUT mix(.36,ign(gl_FragCoord.xy,uFr),.40)
` + TREE + OUT + `void main(){ if(vC.y<1.&&ign(gl_FragCoord.yx+3.7,uFr)>=vC.y)discard; vec3 a,N; float r,s; surf(a,N,r,s); g0=vec4(a,r); g1=vec4(N,s); g2=vec4(0.,0.,0.,1.); }`;
const FS_TREE_BAKE = H + LIB + `#define CUT .42
` + TREE + `layout(location=0) out vec4 o0; layout(location=1) out vec4 o1; void main(){ vec3 a,N; float r,s; surf(a,N,r,s); o0=vec4(sqrt(a),1.); o1=vec4(N*.5+.5,r); }`;
const FS_TREE_D = H + `in vec2 vT; flat in int vM; uniform sampler2D uTC; void main(){ if(vM==1&&texture(uTC,vT).a<.45)discard; }`;

/* ── Дальний лес: снимок дерева с восьми сторон. iC: рост, прозрачность перехода, вид дерева, оттенок ── */
const VS_IMP = `#version 300 es
layout(location=5) in vec4 iP; layout(location=6) in vec4 iC; uniform mat4 uVP; uniform vec4 uDim[7]; out vec2 vQ; out vec3 vP; flat out vec4 vC; flat out vec2 vR; flat out float vI;
void main(){ vec2 q=vec2(gl_VertexID&1,gl_VertexID>>1); vec4 D=uDim[int(iC.z+.5)]; vec3 f=normalize(vec3(iP.x,0.,iP.z)+1e-5),r=vec3(-f.z,0.,f.x); float c=cos(iP.w),s=sin(iP.w); vec2 l=vec2(c*f.x+s*f.z,-s*f.x+c*f.z); vI=mod(atan(l.x,-l.y)/6.2831853*8.+8.,8.); vQ=q; vC=iC; vR=vec2(c,s);
  vP=iP.xyz+r*(q.x-.5)*2.*D.y*iC.x+vec3(0.,1.,0.)*(q.y*(D.x+D.z)-D.z)*iC.x; gl_Position=uVP*vec4(vP,1.); }`;
const IMP = `
in vec2 vQ; in vec3 vP; flat in vec4 vC; flat in vec2 vR; flat in float vI; uniform sampler2D uIC,uIN; uniform float uFr;
vec2 cell(){ float j=mod(floor(vI+ign(gl_FragCoord.xy+17.,uFr)),8.); return (vec2(j,vC.z)+clamp(vQ,.004,.996))/vec2(8.,7.); }
`;
const FS_IMP = H + LIB + IMP + OUT + `void main(){ if(vC.y<1.&&ign(gl_FragCoord.yx+3.7,uFr)<1.-vC.y)discard; vec2 t=cell(),gx=dFdx(vQ)/vec2(8.,7.),gy=dFdy(vQ)/vec2(8.,7.); vec4 c=textureGrad(uIC,t,gx,gy),n=textureGrad(uIN,t,gx,gy); if(c.a<mix(.34,ign(gl_FragCoord.xy,uFr),.55))discard; vec3 N=n.xyz*2.-1.; N=normalize(vec3(vR.x*N.x-vR.y*N.z,N.y,vR.y*N.x+vR.x*N.z)); g0=vec4(c.rgb*c.rgb*(.86+.28*vC.w)*(vC.z>4.5?.80:vC.z>2.5?.76:.92),n.a); g1=vec4(N,.18); g2=vec4(0.,0.,0.,1.); }`;

/* ── Снегопад. Хлопья живут в коробке вокруг камеры, вытянуты на путь за выдержку, светятся в луче фар ── */
const VS_FLAKE = `#version 300 es
precision highp float; uniform mat4 uVP; uniform vec3 uCam,uVel,uDrift,uGust,uHP,uHD,uHC; uniform float uT,uBig; out float vA; out vec2 vQ; out vec4 vCl; out vec3 vHl;
float h(float n){ return fract(sin(n*12.9898)*43758.5453); }
void main(){
  float id=float(gl_InstanceID),z=h(id+5.1); vec3 B=vec3(34.,15.,34.),s=vec3(h(id),h(id+7.7),h(id+3.3))*B; float v=.9+z*.8; s.y-=v*uT; s+=uDrift*(.75+.5*h(id+2.2))+vec3(sin(uT*1.3+id),0.,cos(uT*1.1+id*1.7))*.22;
  vec3 p=mod(s-uCam,B)-B*.5,rel=vec3(uGust.x,uGust.y-v,uGust.z)-uVel; float d=length(p),r=(.0050+.0095*z*z+d*.00046)*uBig,L=length(rel)*.0085; vec3 al=normalize(rel+1e-4),sd=normalize(cross(al,p)+1e-5);
  int k=gl_VertexID; float e=float(k>>1),w=float(k&1)*2.-1.; vec3 q=p+al*(e-.5)*(L+r*2.)+sd*w*r; vQ=vec2(w,e*2.-1.); gl_Position=uVP*vec4(q,1.); vCl=gl_Position;
  vA=smoothstep(17.,9.,d)*smoothstep(.9,2.2,d)*min(1.,(r*2.2)/(L*.35+r)); vec3 l=p-uHP; float dl=length(l); l/=dl; vec3 rt=normalize(cross(uHD,vec3(0.,1.,0.))); float ax=dot(l,rt),ay=l.y-uHD.y,c=dot(l,uHD); vHl=uHC*(c<.2?0.:exp(-ax*ax*5.)*(smoothstep(.30,-.04,ay)*exp(min(ay,0.)*3.)))/(dl*dl+10.);
}`;
const FS_FLAKE = H + LIB + `
in float vA; in vec2 vQ; in vec4 vCl; in vec3 vHl; out vec4 o; uniform sampler2D uSoft,uDepth; uniform float uRain; uniform vec3 uAmb; const float NEAR=.35,FAR=1400.;
void main(){ vec2 s=vCl.xy/vCl.w*.5+.5; float z=texture(uDepth,s).r; if(vCl.w>NEAR*FAR/(FAR-z*(FAR-NEAR)))discard; float r=dot(vQ,vQ); vec3 c=textureLod(uSoft,s,0.).rgb*.55+uAmb*1.6+vHl; o=vec4(c*vA*smoothstep(1.,.25,r)*uRain,0.); }`;

/* ── Снежная пыль и брызги: облачка из-под колёс и от удара в вал. iP: место и размер, iC: цвет света и плотность ── */
const VS_PUFF = `#version 300 es
precision highp float; layout(location=5) in vec4 iP; layout(location=6) in vec4 iC; uniform mat4 uVP; uniform vec3 uCX,uCY; out vec2 vQ; out vec4 vCl; flat out vec4 vC; void main(){ vec2 q=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.; vQ=q; vC=iC; gl_Position=uVP*vec4(iP.xyz+(uCX*q.x+uCY*q.y)*iP.w,1.); vCl=gl_Position; }`;
const FS_PUFF = H + LIB + `
in vec2 vQ; in vec4 vCl; flat in vec4 vC; out vec4 o; uniform sampler2D uDepth,uNoise; const float NEAR=.35,FAR=1400.;
void main(){ vec2 s=vCl.xy/vCl.w*.5+.5; float z=NEAR*FAR/(FAR-texture(uDepth,s).r*(FAR-NEAR)),r=length(vQ); vec2 q=fract(floor(vC.a)*.618034)*vec2(3.1,7.7); vec4 n=texture(uNoise,vQ*.11+q),n2=texture(uNoise,vQ*.36+q.yx); float a=smoothstep(1.,.05,r+(n.r-.5)*.9+(n2.g-.5)*.6)*(.30+1.05*n2.r)*fract(vC.a)*sat((z-vCl.w)*1.6)*sat((vCl.w-.5)*1.4); if(a<=0.)discard; o=vec4(vC.rgb*a,a); }`;

Object.assign(ND.shaders, { FS_NONE, VS_SNOW, FS_SNOW: FS_SNOW(false), FS_NEAR: FS_SNOW(true), VS_NEAR, VS_RBASE, FS_RBASE, FS_MICRO, VS_MARK, FS_MARK, VS_TREE, FS_TREE, FS_TREE_BAKE, FS_TREE_D, VS_IMP, FS_IMP, VS_FLAKE, FS_FLAKE, VS_PUFF, FS_PUFF });
})();
