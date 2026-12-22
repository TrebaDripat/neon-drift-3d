'use strict';
// Шейдеры зимы: снежный рельеф и лёд, деревья вблизи и вдали, снегопад, снежная пыль, глубина для теней от фар.
(() => {
const ND = globalThis.ND, { H, LIB } = ND.glsl;
const OUT = `layout(location=0) out vec4 g0; layout(location=1) out vec4 g1; layout(location=2) out vec4 g2;
`;
const FS_NONE = `#version 300 es
precision mediump float; void main(){}`;

/* ── Рельеф. aU: смещение от оси, путь, расстояние от бровки, лёд ── */
const VS_SNOW = `#version 300 es
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in vec4 aU;
uniform mat4 uVP; uniform vec3 uOff,uOrg; out vec3 vP,vN; out vec4 vU; out vec2 vW; out float vY; void main(){ vP=aP+uOff; vN=aN; vU=aU; vW=aP.xz+uOrg.xz; vY=aP.y+uOrg.y; gl_Position=uVP*vec4(vP,1.); }`;
const FS_SNOW = H + LIB + `
in vec3 vP,vN; in vec4 vU; in vec2 vW; in float vY; ` + OUT + `
uniform sampler2D uNoise; uniform sampler2DArray uSnT; uniform float uZ; uniform vec4 uCar[12]; uniform int uCarN;
vec3 grad(vec3 p1,vec3 p2,float a,float b){ vec3 g=p1*a+p2*b; return g/max(length(g),1e-9); }
float box2(vec2 p,vec2 h){ vec2 q=abs(p)-h; return length(max(q,0.))+min(max(q.x,q.y),0.); }
void main(){
  vec3 G=normalize(vN),N=G; float d=vU.x,s=vU.y,e=vU.z,ad=abs(d),dist=length(vP),fade=sat(1.-dist/60.);
  vec4 m=texture(uNoise,vW/128.),m2=texture(uNoise,vW/21.3333); float deep=smoothstep(-.60,.70,e+(m2.r-.5)*.7);
  vec4 a=texture(uSnT,vec3(d*.25,s*.25,0.)),b=texture(uSnT,vec3(d*.25+.37,s*.125+.21,0.)); a=mix(a,b,smoothstep(.35,.65,m2.g)); // укатанная дорога
  float rq=(ad-.84+(m.g-.5)*.34)/.34,rut=exp(-rq*rq),worn=smoothstep(.40,.66,texture(uNoise,vec2(d*.09+.3,s*.0125)).r*.62+m2.g*.38); rut*=.45+.55*worn; vec3 road=mix(vec3(.62,.655,.71),vec3(.235,.255,.285),rut*.80)*(.46+1.04*a.b); road*=1.-.26*worn*(1.-smoothstep(1.9,3.,ad));
  float tongue=smoothstep(.50,.66,texture(uNoise,vec2(d*.055+s*.0125,s*.034375)).g*.72+m2.r*.28)*(1.-.55*rut)*smoothstep(.0,2.2,ad+.9); /* языки свежего снега поперёк дороги */ road=mix(road,vec3(.23,.20,.165),smoothstep(.60,.86,m2.a*.6+a.b*.4)*(uZ>.5&&uZ<1.5?.45:.16)*(1.-smoothstep(.5,2.6,ad)*.5));
  vec4 f=texture(uSnT,vec3(vW*.25,1.)),f2=texture(uSnT,vec3(vW*.0625,1.)); vec3 fresh=vec3(.79,.825,.88)*(.74+.30*f.b+.18*f2.b); // нетронутый снег
  vec4 cl=texture(uSnT,vec3(vW*.40625,2.)); float ch=deep*smoothstep(3.4,.4,e)*smoothstep(-.7,.1,e); fresh*=mix(1.,.70+.55*cl.b,ch);
  float dp=max(deep,tongue*.80); vec3 alb=mix(road,fresh,dp); float rough=mix(mix(.58,.30,rut),.82,dp),spec=mix(mix(.32,.60,rut),.20,dp);
  vec2 ga=(a.rg-.5)*1.25,gw=(f.rg-.5)*.95+(f2.rg-.5)*.9+(cl.rg-.5)*1.5*ch; vec3 q1=cross(dFdy(vP),G),q2=cross(G,dFdx(vP)); /* следы повёрнуты вместе с дорогой, остальной снег лежит по осям мира */ N=normalize(N+mix(grad(q1,q2,dFdx(d),dFdy(d))*ga.x+grad(q1,q2,dFdx(vU.y),dFdy(vU.y))*ga.y,vec3(gw.x,0.,gw.y),dp)*(.22+.78*fade));
  if(dist<24.){ // искры на кристаллах: ячейка растёт с расстоянием, чтобы искра была не мельче пары точек экрана и пережила сглаживание
    float lv=max(floor(log2(dist*.36)),0.); vec2 q=vW*88.*exp2(-lv),i=floor(q),c=fract(q)-.5; if(h21(i+lv*17.)>.986&&dot(c,c)<.17){ vec2 r=h22(i+3.)-.5; N=normalize(N*.55-vP/dist*.95+vec3(r.x,0.,r.y)*1.1); rough=.15; spec=1.; }
  }
  float ice=vU.w; if(ice>.01){
    vec4 c=texture(uNoise,vW/10.6667),c2=texture(uNoise,vW/4.); float k=smoothstep(.36,.60,ice+(m2.r-.5)*.45+(a.b-.5)*.30),dust=smoothstep(.50,.70,m.r*.35+c.g*.45+a.b*.25)*.85;
    float cr=smoothstep(.020,.002,abs(c.a-.5))+.55*smoothstep(.022,.004,abs(c2.a-.52))*step(.45,c.r); vec3 ic=vec3(.022,.037,.050)+vec3(.018,.040,.046)*smoothstep(.4,.8,c2.r)+vec3(.34,.40,.45)*cr*.65; ic=mix(ic,road*.95,dust);
    alb=mix(alb,ic,k); rough=mix(rough,mix(.10+.10*c2.g,.52,dust),k); spec=mix(spec,mix(1.,.34,dust),k); N=normalize(mix(N,G+vec3(c.r-.5,0.,c.g-.5)*.05,k*(1.-dust))); }
  float st=smoothstep(.83,.70,G.y+(m2.g-.5)*.18+(f.b-.5)*.10)*smoothstep(2.6,4.6,e); if(st>0.){ vec4 r=texture(uNoise,vec2(vY*.11+vW.x*.03125,(vW.x+vW.y)*.046875)),r2=texture(uNoise,vec2(vW.x+vW.y,vY*2.)*.2109375); vec3 rk=vec3(.105,.098,.092)*(.35+1.0*r.r*r2.g+.4*r2.r); alb=mix(alb,rk,st); rough=mix(rough,.62,st); spec=mix(spec,.45,st); N=normalize(N+vec3(r.r-.5,r2.r-.5,r.g-.5)*1.1*st); }
  for(int i=0;i<uCarN;i++){ vec4 k=uCar[i]; vec2 p=vP.xz-k.xy; p=vec2(k.w*p.x+k.z*p.y,-k.z*p.x+k.w*p.y); if(dot(p,p)>16.)continue; float o=smoothstep(-.45,.60,box2(p,vec2(.75,2.05))); alb*=mix(.14,1.,o); }
  g0=vec4(alb,rough); g1=vec4(N,spec); g2=vec4(0.,0.,0.,1.);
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
void main(){ vec2 s=vCl.xy/vCl.w*.5+.5; float z=NEAR*FAR/(FAR-texture(uDepth,s).r*(FAR-NEAR)),r=length(vQ); vec4 n=texture(uNoise,vQ*.11+fract(floor(vC.a)*.618034)*vec2(3.1,7.7)); float a=smoothstep(1.,.15,r+(n.r-.5)*.75)*fract(vC.a)*sat((z-vCl.w)*1.6)*sat((vCl.w-.5)*1.4); if(a<=0.)discard; o=vec4(vC.rgb*a,a); }`;

Object.assign(ND.shaders, { FS_NONE, VS_SNOW, FS_SNOW, VS_TREE, FS_TREE, FS_TREE_BAKE, FS_TREE_D, VS_IMP, FS_IMP, VS_FLAKE, FS_FLAKE, VS_PUFF, FS_PUFF });
})();
