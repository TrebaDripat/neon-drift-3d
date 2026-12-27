'use strict';
// Шейдеры улицы. Мировые координаты в кадре отсчитываются от камеры, поэтому длинная дорога не теряет точность.
(() => {
const ND = globalThis.ND;
const H = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; precision highp sampler2DArray; precision highp sampler2DShadow;
`;
const FULL = `#version 300 es
out vec2 uv; void main(){ uv=vec2((gl_VertexID<<1)&2,gl_VertexID&2); gl_Position=vec4(uv*2.-1.,0.,1.); }`;
const LIB = `
#define sat(x) clamp(x,0.,1.)
float h11(float p){ p=fract(p*.1031); p*=p+33.33; p*=p+p; return fract(p); }
float h21(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
vec2 h22(vec2 p){ vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q+=dot(q,q.yzx+33.33); return fract((q.xx+q.yz)*q.zy); }
float ign(vec2 p,float f){ p+=5.588238*f; return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
`;
// Восстановление точки по глубине. uTan: тангенсы половин угла, uCX/uCY/uCZ: оси камеры
const DEPTH = `
uniform sampler2D uDepth; uniform vec2 uTan; uniform vec3 uCX,uCY,uCZ;
const float NEAR=.35,FAR=1400.;
float lin(float z){ return z>0.?NEAR*FAR/(FAR-z*(FAR-NEAR)):FAR; } // 0: точка под салоном, мира там нет
vec3 rayAt(vec2 uv){ vec2 q=(uv*2.-1.)*uTan; return uCX*q.x+uCY*q.y-uCZ; }
`;
const SKY = `
uniform vec3 uFogC,uHaze; uniform vec4 uSky[4]; uniform float uSkyT,uFr; uniform sampler2D uNoise; // uSky: зенит и вид неба, горизонт и звёзды, зарево и сияние, сторона зарева
vec3 skyN(vec3 d){
  float y=max(d.y,0.),a=atan(d.x,-d.z); vec3 c=mix(uSky[1].rgb,uSky[0].rgb,pow(smoothstep(0.,.72,y),.5)); float g=max(dot(normalize(vec3(d.x,1e-4,d.z)),uSky[3].xyz),0.); c+=uSky[2].rgb*exp(-y*8.)*(.16+.84*g*g*g);
  vec4 cl=texture(uNoise,d.xz/(y+.16)*.05+uSkyT*.0004); c=mix(c,c*.72+uSky[1].rgb*.16,smoothstep(.50,.78,cl.r)*smoothstep(.02,.20,y)*.8);
  if(uSky[1].w>0.)for(int k=0;k<2;k++){ // звёзды: крупные и россыпь мелких, у горизонта тонут в дымке
    vec2 p=d.xz/(d.y+.42)*(k==0?38.:97.),i=floor(p),f=fract(p)-.5; float h=h21(i+float(k)*31.); if(h<(k==0?.82:.90))continue; vec2 o=(h22(i+7.)-.5)*.6; float b=k==0?.42+pow(fract(h*57.),6.)*9.:.36;
    c+=mix(vec3(1.,.84,.68),vec3(.72,.85,1.),fract(h*91.))*smoothstep(k==0?.12:.20,.0,length(f-o))*b*uSky[1].w*.075*smoothstep(.02,.20,y)*(1.-.85*smoothstep(.48,.75,cl.r))*(.74+.26*sin(uSkyT*3.+h*60.));
  }
  if(uSky[2].w>0.&&d.y>.03){ // сияние: складка занавеси одна на всех высотах, поэтому лучи встают вертикально. Слои сдвинуты шумом, TAA их сглаживает
    vec3 s=vec3(0.); float j=ign(gl_FragCoord.xy,uFr);
    for(int i=0;i<10;i++){ float k=(float(i)+j)*.1; vec2 p=d.xz/(d.y+.05)*(1.+k*1.1); float n=textureLod(uNoise,p*vec2(.021,.047)+vec2(uSkyT*.0005,.31),2.5).g+.22*(textureLod(uNoise,p*.11+vec2(.7,uSkyT*.0009),2.).r-.5),r=textureLod(uNoise,vec2(p.x*.21+n*.3,p.y*.012+uSkyT*.0014),0.).r;
      s+=mix(vec3(.08,1.,.42),vec3(.46,.12,.95),smoothstep(.15,1.,k))*smoothstep(.075,0.,abs(n-.5))*(.18+3.2*pow(r,3.))*exp(-k*2.7)*smoothstep(0.,.10,k); }
    c+=s*uSky[2].w*.060*smoothstep(.03,.11,d.y);
  }
  if(y<.12)for(int i=0;i<2;i++){ // дальняя тайга: увалы и верхушки двух размеров, шаг у каждой свой
    float fi=float(i),hill=textureLod(uNoise,vec2(a*.4774648+fi*.37,.3+fi*.21),0.).r,wood=textureLod(uNoise,vec2(a*3.3422538+fi*.19,.71),0.).g,top=0.;
    for(int j=0;j<2;j++){ float n=i==0?(j==0?683.:1129.):(j==0?389.:641.),w=a*n/6.2831853+float(j)*.41,id=mod(floor(w),n),hh=h11(id*3.17+fi*51.+float(j)*19.),f=abs(fract(w)-.5-(h11(id*1.73+9.)-.5)*.5)*2.; top=max(top,(.25+.75*hh*hh)*(1.-pow(min(f,1.),.75))*(j==0?1.:.72)); }
    if(y<(i==0?.012+.050*hill:.002+.026*hill)+(i==0?.0085:.0135)*(.45+1.1*wood)*(.30+top))c=mix(uFogC*.42,uFogC,i==0?.80:.40);
  }
  return c;
}
vec3 sky(vec3 d){
  if(uSky[0].w>.5)return skyN(d); float y=max(d.y,0.), a=atan(d.x,-d.z);
  vec3 c=mix(uFogC,uFogC*.35+vec3(.0006,.0008,.0014),smoothstep(0.,.6,y)); c+=uHaze*exp(-y*6.)*(.6+.4*sin(a*2.+1.3)*sin(a*5.))*.8;
  for(int i=0;i<2;i++){ // силуэты дальних башен
    float n=i==0?96.:58., w=a*n/6.2831853, id=floor(w), f=fract(w), hh=h11(id*7.13+float(i)*91.);
    float top=(i==0?.040:.026)+hh*hh*(i==0?.17:.12), bw=.30+.18*h11(id*3.7);
    if(abs(f-.5)<bw&&y<top){
      vec2 g=vec2(f*13.,y*(i==0?300.:230.)), cell=floor(g); float on=step(.86,h21(cell+id*17.))*step(.22,fract(g.x))*step(.42,fract(g.y));
      vec3 tint=mix(vec3(1.,.70,.42),vec3(.55,.78,1.),step(.70,h21(cell*1.3+id)));
      c=mix(uFogC*.30,uFogC,i==0?.62:.35)+tint*on*(i==0?.035:.075);
      if(hh>.72&&abs(f-.5)<.013&&y>top-.0038)c+=vec3(1.,.08,.05)*.9;
    }
  }
  return c;
}
`;

/* ── Полосы вдоль дороги ── */
const VS_STRIP = `#version 300 es
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in vec3 aU;
uniform mat4 uVP; uniform vec3 uOff; out vec3 vP,vN; out vec2 vU; out float vE; flat out int vM;
void main(){ vP=aP+uOff; vN=aN; vU=aU.xy; vM=int(aU.z+.5); vE=(aU.z-float(vM))*4.; gl_Position=uVP*vec4(vP,1.); }`;
const FS_STRIP = H + LIB + `
in vec3 vP,vN; in vec2 vU; in float vE; flat in int vM;
layout(location=0) out vec4 g0; layout(location=1) out vec4 g1; layout(location=2) out vec4 g2;
uniform sampler2D uNoise; uniform float uT,uWet,uZ; uniform vec3 uLedL,uLedR; uniform vec4 uCar[12]; uniform int uCarN;
vec2 ripple(vec2 p){
  vec2 o=vec2(0);
  for(int l=0;l<2;l++){ float z=l==0?2.6:4.3; vec2 q=p*z+float(l)*17.3,i=floor(q),f=fract(q)-.5; vec2 h=h22(i); float t=uT*1.5+h.x*7.; h=h22(i+floor(t)*13.1); float age=fract(t);
    vec2 c=f-(h-.5)*.5; float r=length(c), d=r-age*.42; o+=c/max(r,.01)*sin(d*48.)*smoothstep(.09,0.,abs(d))*(1.-age)*step(.35,h.y); }
  return o;
}
float box2(vec2 p,vec2 h){ vec2 q=abs(p)-h; return length(max(q,0.))+min(max(q.x,q.y),0.); }
void main(){
  vec3 N=normalize(vN),alb=vec3(.05),em=vec3(0); float rough=.7,spec=.3,dist=length(vP),d=vU.x,s=vU.y,fade=sat(1.-dist/70.),ad=abs(d);
  if(vM==0){
    vec4 a=texture(uNoise,vec2(d,s)*.015625), b=texture(uNoise,vec2(d,s)*.140625), c=texture(uNoise,vec2(d,s)*.875);
    float grit=(c.b-.42)*fade; alb=vec3(.036,.036,.0385)*(.50+.62*b.r+.55*grit)*(.80+.40*a.b*0.+.40*a.g);
    // Заплатки со швом из битума
    vec2 pc=vec2(d+6.,s)/vec2(4.1,9.6),pi=floor(pc),pf=(fract(pc)-.5)*vec2(4.1,9.6); vec2 ph=h22(pi+3.); if(ph.x>.70){ float pd=box2(pf,vec2(.7+ph.y*1.1,1.4+ph.y*2.6)); float in1=smoothstep(.03,-.03,pd); alb=mix(alb,alb*(ph.y>.5?.62:1.30),in1); alb*=1.-.75*smoothstep(.055,.02,abs(pd)); rough-=.12*smoothstep(.055,.02,abs(pd)); }
    alb*=1.-.55*smoothstep(.022,.0,abs(ad-1.85-.16)); float crack=smoothstep(.030,.0,abs(b.a-.5))*smoothstep(.42,.68,a.g); alb*=1.-crack*.62;
    float rq=(abs(fract(d/3.7+.5)-.5)*3.7-.8)*2.2,rut=exp(-rq*rq); alb*=1.-.16*rut;
    float w=fwidth(d)*1.2+.012,ws=fwidth(s)*1.2+.02,paint=0.; // разметка
    paint=max(paint,smoothstep(.070+w,.070-w*.2,abs(ad-1.85))*smoothstep(.02,.0,abs(fract(s/8.)-.25)-.24)); paint=max(paint,smoothstep(.09+w,.09-w*.2,abs(ad-5.25)));
    if(uZ<.5){ float k=floor(s/160.),q=s-k*160.; if(h11(k+7.)>.30&&s>200.){ paint*=1.-smoothstep(97.,97.5,q)*smoothstep(108.,107.5,q); paint=max(paint,smoothstep(.25+w,.25-w*.2,abs(fract(d/1.)-.5))*smoothstep(101.-ws,101.+ws,q)*smoothstep(105.+ws,105.-ws,q)*step(ad,5.6)); paint=max(paint,smoothstep(98.6-ws,98.6+ws,q)*smoothstep(99.+ws,99.-ws,q)*step(ad,5.3)); } }
    float as=mod(s,80.)-52.; if(uZ<.5||uZ>2.5){ float lx=d-3.7*floor(d/3.7+.5); float ar=min(box2(vec2(lx,as-1.1),vec2(.07,1.1)),max(abs(lx)*1.9+(as-3.6),-(as-2.2))); paint=max(paint,smoothstep(w,-w*.2,ar)*step(ad,5.4)); }
    paint*=sat(.30+.75*c.r*b.g+.35*b.r)*(1.-.45*rut); alb=mix(alb,vec3(.34,.335,.31),sat(paint)*.88);
    if(uZ<.5||uZ>2.5){ vec2 m=vec2(ad-1.05,mod(s+17.,64.)-32.); float r=length(m); if(r<.42){ alb=vec3(.045,.043,.040)*(.6+.7*step(.45,fract((m.x+m.y)*9.))*step(.45,fract((m.x-m.y)*9.))); rough=.34; alb*=smoothstep(.0,.03,abs(r-.36)); } } // люк
    if(uZ>1.5&&uZ<2.5){ float j=abs(mod(s+20.,40.)-20.); if(j<.26){ alb=vec3(.05); rough=.32; alb*=.4+.6*step(.06,abs(j-.12)); } } // шов моста
    float eye=mod(s,8.)-6.; if(abs(ad-1.85)<.050&&abs(eye)<.035)em=vec3(.80,.90,1.)*1.5*exp(-dist*.030)*smoothstep(9.,22.,dist); // световозвращатели
    float pud=smoothstep(.535,.625,a.r*.62+b.g*.30+rut*.09+smoothstep(4.6,6.0,ad)*.13)*uWet;
    rough=mix(mix(.62,.34,uWet)+grit*.16-rut*.06+(.62-rough)*0.,.045,pud); spec=mix(mix(.12,.62,uWet),1.,pud); alb*=mix(mix(1.,.62,uWet),.42,pud);
    vec2 g=(c.rg-.5)*.34*(1.-pud)*fade; if(pud>.05&&dist<34.)g+=ripple(vec2(d,s))*.11*pud*(1.-dist/34.)*uWet; g+=(b.rg-.5)*.012*pud;
    vec3 T=normalize(cross(N,vec3(0,0,1))); N=normalize(N+T*g.x+cross(T,N)*g.y);
    for(int i=0;i<uCarN;i++){ vec4 k=uCar[i]; vec2 p=vP.xz-k.xy; p=vec2(k.w*p.x+k.z*p.y,-k.z*p.x+k.w*p.y); if(dot(p,p)>16.)continue; float o=smoothstep(-.45,.50,box2(p,vec2(.72,2.05))); alb*=mix(.10,1.,o); spec*=mix(.25,1.,o); } // тень под машинами
    alb*=mix(.55,1.,smoothstep(6.25,5.7,ad));
  } else if(vM==1){ // тротуар: бордюр, плитка, тактильная полоса
    vec4 b=texture(uNoise,vec2(d,s)*.140625),c=texture(uNoise,vec2(d,s)*.875),a=texture(uNoise,vec2(d,s)*.015625); vec2 cs=vec2(.40,.40),q=vec2(d,s+floor(d/.4)*.2)/cs,f=abs(fract(q)-.5); float j=smoothstep(.465,.49,max(f.x,f.y))*fade,tile=h21(floor(q));
    alb=mix(vec3(.060,.059,.060),vec3(.085,.078,.072),step(.62,tile))*(.55+.55*b.r+.35*(c.b-.4)*fade)*(1.-.62*j); rough=mix(.75,.28+.30*b.g,uWet); spec=mix(.1,.75,uWet*smoothstep(.30,.60,b.a));
    if(ad<6.56){ alb=vec3(.135,.132,.128)*(.5+.6*b.r)*(1.-.7*smoothstep(.02,.0,abs(fract(s)-.5)*1.-.0)*fade); spec=.5*uWet; rough=.40; }
    if(uZ<.5&&abs(ad-7.25)<.20){ vec2 t=fract(vec2(d,s)*vec2(10.,10.))-.5; float k=smoothstep(.34,.24,length(t))*fade; alb=vec3(.30,.205,.030)*(.5+.6*b.r)*(.8+.5*k); N=normalize(N+vec3(t.x,0.,t.y)*k*.8); }
    float pud=smoothstep(.60,.68,a.g*.6+b.r*.4)*uWet; rough=mix(rough,.05,pud); spec=mix(spec,1.,pud); alb*=1.-.45*pud; N=normalize(mix(N,vec3(0.,1.,0.),pud*.5));
  } else if(vM==2){ // бетон: швы опалубки, потёки, предупреждающие полосы на поворотах
    float y=vU.x,cv=step(.5,vE); vec4 b=texture(uNoise,vec2(y*.8,s)*.140625),c=texture(uNoise,vec2(y*.9,s)*.875),k=texture(uNoise,vec2(s*.9,y*.05)); alb=vec3(.155,.152,.146)*(.42+.75*b.r+.3*(c.b-.45)*fade); alb*=1.-.55*smoothstep(.52,.72,k.r)*smoothstep(1.,.15,y); alb*=1.-.65*smoothstep(.018,.004,abs(fract(s/3.)-.5)*3.); alb*=.45+.55*smoothstep(0.,.35,y); rough=.58-.2*b.g*uWet; spec=.45*uWet;
    if(cv>.5){ float st=smoothstep(.0,.03,abs(fract((s+y*.8)/1.6)-.5)-.25); alb*=mix(vec3(.16,.15,.14),vec3(2.1,.62,.20),st); }
  } else if(vM==3){ float seg=smoothstep(.0,.03,.5-abs(fract(s/6.)-.5)-.09); em=(d<0.?uLedL:uLedR)*seg*2.4; alb=vec3(.02); } // световая полоса
  else if(vM==4){ // стена тоннеля
    vec4 b=texture(uNoise,vec2(d,s)*.09375),k=texture(uNoise,vec2(s*.45,d*.03)); vec2 q=abs(fract(vec2(d*1.6,s*.8))-.5); float j=smoothstep(.44,.49,max(q.x,q.y))*fade; float low=smoothstep(3.1,3.0,d);
    alb=mix(vec3(.05,.05,.052),vec3(.25,.255,.24),low)*(.40+.75*b.r)*(1.-.6*j); alb*=1.-.5*smoothstep(.5,.75,k.r)*low; alb*=.22+.78*smoothstep(.0,1.5,d); rough=.24+.4*b.g; spec=.6; N=normalize(N+(b.rgb-.5)*.05);
    float run=pow(.5+.5*sin(s*.0654498-uT*7.),6.); em=mix(uLedL,uLedR,step(2.4,d))*(smoothstep(.026,.014,abs(d-2.05))+smoothstep(.026,.014,abs(d-2.75)))*(.28+3.4*run);
  } else if(vM==6){ // стальной отбойник
    vec4 b=texture(uNoise,vec2(d*3.,s)*.140625),c=texture(uNoise,vec2(d*4.,s)*.875); alb=vec3(.23,.235,.24)*(.45+.65*b.r)*(1.-.5*smoothstep(.55,.75,b.g)); rough=.36+.22*c.r; spec=.85; alb*=1.-.8*smoothstep(.03,.012,abs(fract(s/4.)-.5)*4.); vec2 bl=vec2(fract(s*3.2)-.5,d); if(abs(fract(s/4.)-.5)*4.<.16)alb*=.6+.8*step(.12,length(vec2((fract(s*6.)-.5),(fract(d*9.)-.5)*.7)));
    float rf=box2(vec2(mod(s,8.)-4.,d-.605),vec2(.055,.040)); if(rf<0.){ em=vec3(1.,.42,.06)*2.6*exp(-dist*.030)*smoothstep(2.,6.,dist); alb=vec3(.3,.12,.02); }
  } else { // вода или земля далеко внизу
    vec4 b=texture(uNoise,vU*.013+uT*.004), c=texture(uNoise,(vU)*.021-uT*.006); alb=vec3(.004,.005,.007); N=normalize(vec3((b.r+c.g-1.)*.22,1.,(b.g+c.r-1.)*.22)); rough=.14; spec=.9;
  }
  g0=vec4(alb,rough); g1=vec4(N,spec); g2=vec4(em,1.);
}`;

/* ── Дома, вывески, столбы: коробки и цилиндры ── */
const VS_BOX = `#version 300 es
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN;
layout(location=2) in vec4 iP; layout(location=3) in vec4 iS; layout(location=4) in vec4 iC; layout(location=5) in float iK;
uniform mat4 uVP; uniform vec3 uOff; out vec3 vP,vN,vL,vS,vLN; flat out vec4 vC; flat out float vK;
void main(){
  vec3 l=aP*iS.xyz, n=aN; float c=cos(iS.w),s=sin(iS.w); l=vec3(l.x,c*l.y-s*l.z,s*l.y+c*l.z); n=vec3(n.x,c*n.y-s*n.z,s*n.y+c*n.z);
  c=cos(iP.w); s=sin(iP.w); l=vec3(c*l.x-s*l.z,l.y,s*l.x+c*l.z); n=vec3(c*n.x-s*n.z,n.y,s*n.x+c*n.z);
  vP=l+iP.xyz+uOff; vN=n; vL=aP; vLN=aN; vS=iS.xyz; vC=iC; vK=iK; gl_Position=uVP*vec4(vP,1.);
}`;
const FS_BOX = H + LIB + `
in vec3 vP,vN,vL,vS,vLN; flat in vec4 vC; flat in float vK;
layout(location=0) out vec4 g0; layout(location=1) out vec4 g1; layout(location=2) out vec4 g2;
uniform sampler2D uNoise,uSigns; uniform sampler2DArray uFC,uFD; uniform float uT,uWet,uSnowK; uniform vec3 uFwd;
vec3 bend(vec3 N,vec2 n){ vec3 T=normalize(cross(vec3(0.,1.,0.),N)); return normalize(N+T*n.x+vec3(0.,1.,0.)*n.y); }
void main(){
  int ty=int(vC.w+.5); vec3 N=normalize(vN),alb=vC.rgb,em=vec3(0); float rough=.6,spec=.3,dist=length(vP),lamp=.04+.96*smoothstep(0.,.4,dot(vP/dist,uFwd)); vec3 an=abs(vLN);
  vec2 u=an.x>.5?vec2(vL.z*vS.z*-sign(vLN.x),(vL.y+.5)*vS.y):an.y>.5?vL.xz*vS.xz:vec2(vL.x*vS.x*sign(vLN.z),(vL.y+.5)*vS.y);
  if(ty==0){ vec4 b=texture(uNoise,u*.14+vK),k=texture(uNoise,vec2(u.x*.6+vK,u.y*.05)); alb*=(.50+.75*b.r)*(1.-.45*smoothstep(.55,.8,k.r)*step(an.y,.5)); rough=.42+.3*b.g; spec=.45; }
  else if(ty==1){
    if(an.y>.5){ alb=vec3(.02); rough=.8; }
    else {
      float W=an.x>.5?vS.z:vS.x,Ht=vS.y; int st=int(h11(vK*913.7)*3.999); float bw=st==2?2.4:st==1?2.7:3.1,nb=max(1.,floor(W/bw+.5)),g0y=an.x>.5?3.62:.12; vec4 n1=texture(uNoise,u*.021+vK*.37),st1=texture(uNoise,vec2(u.x*.35+vK*7.,u.y*.018));
      if(u.y<g0y&&an.x>.5){ // первый этаж: витрины
        float ns=max(1.,floor(W/5.4+.5)),x=(u.x/W+.5)*ns,id=floor(x),r=h21(vec2(id,vK*517.)); int k=int(r*7.999); vec2 f=vec2(fract(x),1.-sat(u.y/3.62)),uv2=(vec2(float(k&1),float((k>>1)&1))+clamp(f,.004,.996))*.5,gx=dFdx(vec2(x,-u.y/3.62))*.5,gy=dFdy(vec2(x,-u.y/3.62))*.5; float l=4.+float(k>>2);
        vec4 C=textureGrad(uFC,vec3(uv2,l),gx,gy),D=textureGrad(uFD,vec3(uv2,l),gx,gy); vec3 col=C.rgb*C.rgb; alb=col*.42*D.a; N=bend(N,(D.xy-.5)*1.6); rough=mix(D.z,D.z*.6,uWet); spec=mix(.45,.95,step(D.z,.12)); em=col*C.a*1.05; }
      else {
        vec2 q=vec2((u.x/W+.5)*nb,(u.y-g0y)/3.25),id=floor(q),f=fract(q); float top=Ht-u.y; vec2 r2=h22(id+vK*331.); float r=h21(id*1.31+vK*771.),fl=h11(id.y+vK*300.); vec2 cell=floor(vec2(r2.x,r2.y)*3.999); if(st!=2&&nb>2.5&&id.x>nb-1.5)cell.x=3.;
        vec2 uv2=(cell+vec2(clamp(f.x,.004,.996),1.-clamp(f.y,.004,.996)))*.25,gx=dFdx(q)*vec2(.25,-.25),gy=dFdy(q)*vec2(.25,-.25); vec4 C=textureGrad(uFC,vec3(uv2,float(st)),gx,gy),D=textureGrad(uFD,vec3(uv2,float(st)),gx,gy); float gl=C.a; vec3 col=C.rgb*C.rgb;
        if(top<.95||q.y<0.){ gl=0.; col=vec3(.34)*(top<.95?.55:.8); D=vec4(.5,.5,.8,1.); if(abs(top-.95)<.07)col*=1.7; }
        float p=st==2?mix(.10,.78,step(.62,fl)):.20+.13*step(.55,h11(vK*77.)); float on=step(1.-p,r); vec3 warm=mix(vec3(1.,.60,.29),vec3(1.,.80,.56),r2.x),lc=mix(warm,mix(vec3(.72,.88,1.),vec3(.80,1.,.90),r2.y),st==2?.85:step(.78,fract(r*37.)));
        alb=col*vC.rgb*D.a*(.70+.5*n1.r)*(1.-.45*smoothstep(.50,.78,st1.r)); N=bend(N,(D.xy-.5)*(gl>.5?.4:1.9)); rough=mix(max(D.z-.18*uWet,.05),.06,gl); spec=mix(.40,1.,gl); alb*=1.-.93*gl; em=col*lc*gl*on*(st==2?.42:.30+.55*r2.y*r2.y);
        if(vK>.90&&u.y>4.){ float e=min(u.x+W*.5,W*.5-u.x); em+=mix(vec3(1.,.10,.42),vec3(.10,.80,1.),step(.95,vK))*smoothstep(.11,.05,e)*1.5; }
      }
    }
  } else if(ty==2){ em=vC.rgb; alb=vec3(.02); }
  else if(ty==3){ // вывеска: неон на металлическом коробе
    alb=vec3(.020); rough=.32; spec=.6;
    if(an.z>.5){ float k=floor(vK+.5); vec2 q=vec2(vL.x*sign(vLN.z)+.5,.5-vL.y); vec2 cell,o; if(k<16.){ cell=vec2(.25,.125); o=vec2(mod(k,2.),floor(k/2.))*cell; } else { k-=16.; cell=vec2(.0625,.5); o=vec2(.5+mod(k,8.)*.0625,floor(k/8.)*.5); }
      vec4 t=texture(uSigns,o+cell*clamp(q,.01,.99)); float fl=1.-.75*step(.985,h11(floor(uT*14.)+vK*3.1)); em=(vC.rgb*(t.g*.85+t.r*2.5)+vec3(.9)*t.r*.9)*fl; alb+=vC.rgb*.02+texture(uNoise,u*.4).r*.012; }
  } else if(ty==4){ // контейнер: гофра, двери, ржавчина
    vec4 b=texture(uNoise,u*.09+vK),k=texture(uNoise,vec2(u.x*.9+vK*3.,u.y*.06)); float end=step(.5,an.z),c=mix(sin(u.x*21.)*step(an.y,.5),0.,end); N=normalize(N+cross(vec3(0,1,0),N)*c*.42); alb*=(.42+.75*b.r)*(.85+.15*c); alb=mix(alb,vec3(.12,.045,.018),smoothstep(.60,.80,b.g*.6+k.r*.5)*.8); rough=.46+.2*b.a; spec=.5;
    if(end>.5&&an.y<.5){ float x=abs(u.x),bar=min(abs(x-.38),abs(x-.82)); alb*=1.-.7*smoothstep(.02,.008,x); alb=mix(alb,vec3(.16),smoothstep(.030,.018,bar)); } float fr=min(min(vS.x*.5-abs(vL.x*vS.x),1e3),min(u.y,vS.y-u.y)); if(an.y<.5)alb*=.72+.28*smoothstep(.05,.09,fr);
  } else if(ty==5){ // стрелки на внешней стороне поворота
    alb=vec3(.02); if(an.z>.5){ float sx=vK*(vL.x*sign(vLN.z)),q=fract(sx*1.5+abs(vL.y)*1.1+.12),on=smoothstep(.06,.0,abs(q-.35)-.20)*step(abs(vL.y),.44)*step(abs(vL.x),.47); vec2 dt=fract(vec2(vL.x*vS.x,vL.y*vS.y)*26.)-.5; float lod=sat(dist/26.); em=vC.rgb*on*mix(smoothstep(.46,.26,length(dt))*2.1,1.1,lod)*1.25; }
  } else if(ty==6){ // плакаты, автоматы, знаки, щитки из общего листа
    float k=floor(vK+.01); alb=vC.rgb; rough=.4; spec=.6; if(an.z>.5&&vLN.z>0.){ vec2 f=vec2(vL.x+.5,.5-vL.y),o=vec2(mod(k,4.),floor(k/4.)),gx=dFdx(f)*.25,gy=dFdy(f)*.25,q=(o+clamp(f,.006,.994))*.25; if(k>7.5&&k<9.5&&length(f-.5)>.485)discard; vec4 C=textureGrad(uFC,vec3(q,6.),gx,gy),D=textureGrad(uFD,vec3(q,6.),gx,gy); vec3 col=C.rgb*C.rgb; alb=col*.5*D.a; em=col*C.a*fract(vK)*4.; N=bend(N,(D.xy-.5)*1.2); rough=D.z; }
  } else if(ty==7){ // большой экран
    alb=vec3(.01); if(an.z>.5){ vec2 q=vL.xy*vec2(sign(vLN.z),1.)+.5,p=(floor(q*vec2(128.,72.))+.5)/vec2(128.,72.); float t=uT*.25+vK*9.; vec4 n=texture(uNoise,p*vec2(.7,.4)+vec2(t*.05,-t*.03)),m=texture(uNoise,p*1.7-t*.04); vec3 k=mix(vC.rgb*.9,vec3(1.,.25,.38),smoothstep(.35,.65,n.r)); k=mix(k,vec3(.08,.35,.95),smoothstep(.45,.75,m.g)*.8); k*=.25+1.1*pow(n.g,1.5); float ban=step(abs(p.y-.24),.13); k=mix(k,vec3(.9,.95,1.)*step(.5,texture(uSigns,vec2(fract(p.x*.24+t*.03)*.25,.625+(.37-p.y)*.48)).r+0.)+vC.rgb*.12,ban); vec2 px=fract(q*vec2(128.,72.)); float lod=sat(dist/45.); em=k*mix(step(.18,px.x)*step(.18,px.y)*1.45,1.,lod)*.95; }
  } else if(ty==8){ // маркиза
    vec4 b=texture(uNoise,u*.3+vK); float st=step(.5,fract(vL.x*vS.x*2.2)); alb=mix(vC.rgb,vec3(.42,.40,.36),st)*(.5+.6*b.r); rough=.75-.3*uWet; spec=.4;
  } else if(ty==9){ em=vC.rgb*step(.5,fract(uT*.85+vK)); alb=vec3(.03); } // мигающий сигнал
  else if(ty==10){ // сруб: венцы, торцы брёвен, щели
    float y=u.y/.235,f=fract(y)-.5,W=an.x>.5?vS.z:vS.x,ed=W*.5-abs(u.x); vec4 b=texture(uNoise,vec2(u.x*.22+floor(y)*.37,y*.21)),k=texture(uNoise,vec2(u.x*1.3+floor(y)*.7,y*1.4)); alb=vC.rgb*(.38+.95*b.r)*(.75+.5*k.g); alb*=mix(.10,1.,smoothstep(.50,.36,abs(f))); if(an.y<.5)N=bend(N,vec2(0.,f*2.4)); if(ed<.22){ alb*=1.25-.5*smoothstep(.0,.05,abs(fract(length(vec2(ed-.11,f*.235))*38.)-.5)); } rough=.82; spec=.2; }
  else if(ty==11){ // окно избы: рама, переплёт, занавески, тёплый свет
    vec2 q=vec2(vL.x*sign(vLN.z),vL.y),a=abs(q); alb=vec3(.42,.44,.43); rough=.6; if(an.z>.5&&a.x<.42&&a.y<.44&&a.x>.025&&abs(q.y-.14)>.025){ float cu=smoothstep(.16,.24,a.x+.10*q.y+.02*sin(q.x*70.)); em=vC.rgb*(1.15-.55*cu)*(.75+.5*exp(-dot(q-vec2(.05,.22),q-vec2(.05,.22))*18.)); alb=vec3(.02); rough=.08; spec=.8; } }
  else if(ty==12){ // щит с красными стрелками, вспыхивает в свете фар
    alb=vec3(.62); rough=.5; if(an.z>.5){ float sx=vK*(vL.x*sign(vLN.z)),q=fract(sx*1.5+abs(vL.y)*1.1+.12),on=smoothstep(.02,.0,abs(q-.35)-.21); alb=mix(vec3(.70,.71,.72),vec3(.55,.018,.012),on); em=alb*.55*exp(-dist*.020)*smoothstep(3.,12.,dist)*vC.r*lamp; } }
  else if(ty==13){ // надувная арка: ткань светится изнутри
    vec4 b=texture(uNoise,u*.35+vK); float st=step(.5,fract(u.x*.45+u.y*.45)); alb=mix(vC.rgb,vec3(.5),st*.25)*(.7+.5*b.r); em=vC.rgb*(.10+.06*b.g); rough=.5; }
  else if(ty==14){ em=vC.rgb*exp(-dist*.026)*smoothstep(2.,9.,dist)*lamp; alb=vC.rgb*.3; } // отражатель вешки
  else if(ty==15){ alb=vC.rgb; rough=.5; em=vC.rgb*.5*exp(-dist*.02); if(an.z>.5){ float r=length(vL.xy),t=vL.x; float k=smoothstep(.02,.0,abs(r-.30)-.045)+smoothstep(.02,.0,max(abs(vL.x)-.035,abs(vL.y-.09)-.13))+smoothstep(.02,.0,max(abs(vL.x-.07)-.10,abs(vL.y+.03)-.03)); alb=mix(alb,vec3(.01),sat(k)); em*=1.-sat(k); } } // отсечка: циферблат
  if(uSnowK>0.&&ty!=2&&ty!=9&&ty!=14){ float sn=smoothstep(.42,.72,normalize(vN).y+(texture(uNoise,(an.y>.5?vL.xz*vS.xz:u)*.31+vK).r-.5)*.45)*uSnowK; alb=mix(alb,vec3(.77,.81,.87),sn); rough=mix(rough,.8,sn); spec*=1.-.6*sn; N=normalize(mix(N,normalize(vN),sn*.7)); }
  g0=vec4(alb,rough); g1=vec4(N,spec*uWet+.05); g2=vec4(em,1.);
}`;

/* ── Машины и люди ── */
const VS_PROP = `#version 300 es
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in float aM; layout(location=3) in float aA; layout(location=4) in vec4 aV; layout(location=5) in vec4 iP; layout(location=6) in vec4 iC;
uniform mat4 uVP; uniform vec3 uLo,uSz; out vec3 vP,vN,vL,vLV; out float vA; flat out vec4 vC; flat out int vM;
uniform vec4 uMotion; // z осей, вращение колёс, наклон кузова
mat2 turn(float a){ float c=cos(a),s=sin(a); return mat2(c,s,-s,c); }
void main(){
  vL=uLo+uSz*aP; vM=int(aM+.5);
  vec3 p=vL,n=aN;
  if(uMotion.y>0.){
    if(vM==2||vM==3||vM==16||vM==20){
      vec2 center=vec2(.31,p.z<0.?uMotion.x:uMotion.y);
      mat2 spin=turn(uMotion.z); p.yz=center+spin*(p.yz-center); n.yz=spin*n.yz;
    }
    mat2 pitch=turn(uMotion.w); p.yz=pitch*p.yz; n.yz=pitch*n.yz;
  }
  mat2 yaw=turn(iP.w); p.xz=yaw*p.xz; n.xz=yaw*n.xz;
  vP=p+iP.xyz; vN=n; vC=iC; vA=clamp(aA*(.35+.65*aV.x+.3*aV.y),0.,1.);
  vec3 lv=-vP; lv.xz=turn(-iP.w)*lv.xz; vLV=lv;
  gl_Position=uVP*vec4(vP,1.);
}`;
const FS_PROP = H + LIB + `
in vec3 vP,vN,vL,vLV; in float vA; flat in vec4 vC; flat in int vM;
layout(location=0) out vec4 g0; layout(location=1) out vec4 g1; layout(location=2) out vec4 g2; uniform float uWet,uKind,uSnowK; uniform sampler2D uNoise,uPlates;
float seam(float a,float w){ return smoothstep(w,w*.35,abs(a)); }
void main(){
  vec3 alb=vC.rgb,em=vec3(0),N=normalize(vN); float rough=.17,spec=1.,on=step(-.5,vC.w),br=max(vC.w,0.); vec4 n=texture(uNoise,vL.zy*.35+vL.x*.2);
  // Внешние машины игроков: двухслойный металлик-лак, стекло с локальным параллаксом салона, рефлекторная оптика, диски
  bool player=uKind>=3.,bmw=uKind==3.,merc=uKind==4.,vw=uKind==5.,classic=uKind==6.;
  if(player){
    int flags=int(vC.w); float x=abs(vL.x),y=vL.y,z=vL.z;
    float stopLamp=float(flags&1), revLamp=float((flags>>1)&1), hazLamp=float((flags>>2)&1), highBeam=float((flags>>3)&1);
    vec3 V=normalize(-vP), LV=normalize(vLV); float nv=sat(dot(N,V)), fres=pow(max(1.-nv,1e-4),4.);
    vec3 Rdir=reflect(-V,N);
    // У RSX задние линзы нарисованы на общей поверхности кузова. Граница проходит внутри треугольников.
    int mat=vM; float tailD=1.;
    if(classic){
      if(z>1.75&&y>.53&&y<.907&&(vM==1||vM==0||vM==4||vM==9||vM==15||vM==19)){
        float lip=.746+.035*(x-.55);
        float xLo=.325+abs(y-lip)*.38, xHi=.792;
        vec2 q=abs(vec2(x-(xLo+xHi)*.5,y-lip))-vec2((xHi-xLo)*.5,.076)+.022;
        tailD=length(max(q,0.))+min(max(q.x,q.y),0.)-.022;
        if(z>1.855&&tailD<0.)mat=x>.702&&y<lip-.004?9:x<.442&&y<lip-.004?15:4;
        else if(z>1.845&&tailD<.0085)mat=6;
        else mat=0;
      }
      if(z< -1.62&&y>.584&&(vM==18||vM==5||vM==9))mat=x>.70?9:5;
    }
    if(mat==0){
      // Кромки дверей, арок и панелей уже есть в сетках GLB.
      // Глубокий линейный металлик с флопом: серебро уходит в жидкий металл, цвета в сочный глубокий лак
      vec3 linC=pow(max(vC.rgb,vec3(.004)),vec3(2.2));
      float maxC=max(linC.r,max(linC.g,linC.b)), minC=min(linC.r,min(linC.g,linC.b));
      float isSilver=smoothstep(.20,.05,maxC-minC)*smoothstep(.16,.34,maxC);
      float flake=.95+.10*texture(uNoise,vL.xz*16.+vL.y*11.).r;
      vec3 base=linC*mix(.52,.40,isSilver);
      vec3 paint=base*mix(.36,1.18,pow(max(nv,1e-4),.90))*flake;
      float grime=smoothstep(.30,.17,y)*(.16+.36*n.r);
      alb=mix(paint,vec3(.020,.019,.018),grime);
      rough=mix(mix(.046,.068,1.-uWet),.34,grime);
      spec=mix(1.,.42,grime);
      vec3 dropN=(texture(uNoise,vL.xz*4.5+vL.y*3.2).rgb-.5)*(.020*uWet*smoothstep(.25,.75,N.y)+.004);
      N=normalize(N+dropN);
      if(uSnowK>0.){ float sn=smoothstep(.32,.17,y)*smoothstep(.35,.72,n.g)*uSnowK*.55; alb=mix(alb,vec3(.62,.67,.74),sn); rough=mix(rough,.68,sn); spec*=1.-.6*sn; }
      em=vec3(.004,.006,.010)*fres*smoothstep(-.1,.45,Rdir.y);
    } else if(mat==1){
      // Зеркальное многослойное автостекло с геометрически точным локальным параллаксом салона и подсветки приборки
      float rear=step(vw?1.15:.68,z), frontG=step(z,-.10);
      vec3 pIn=vL-LV*.36;
      float seat=smoothstep(.15,.08,abs(abs(pIn.x)-.34))*smoothstep(1.20,1.00,pIn.y)*smoothstep(.45,.06,abs(pIn.z-.24));
      float mirIn=frontG*smoothstep(.085,.045,abs(pIn.x))*smoothstep(.038,.015,abs(pIn.y-(bmw?1.22:merc?1.26:classic?1.22:1.28)))*smoothstep(.35,.08,abs(pIn.z+.42));
      float wheelIn=frontG*smoothstep(.14,.09,length(vec2(pIn.x+.34,pIn.y-.95)))*smoothstep(.25,.05,abs(pIn.z+.46));
      float dashGlow=frontG*smoothstep(.14,.03,abs(pIn.x+.34))*smoothstep(.06,.01,abs(pIn.y-.92))*smoothstep(.35,.08,abs(pIn.z+.62));
      vec3 gCol=bmw?vec3(1.,.46,.12):merc?vec3(1.,.82,.48):classic?vec3(.30,1.,.56):vec3(.25,.58,1.);
      float defrost=rear*seam(fract(y*26.)-.5,.050)*smoothstep(.60,.46,x);
      float frit=smoothstep(.04,.0,abs(y-(bmw?1.26:merc?1.27:classic?1.30:1.35)));
      alb=vec3(.0015,.0025,.0035)+vec3(.018,.020,.024)*max(seat*.8,max(mirIn,wheelIn))*(1.-fres)*(1.-frit);
      rough=.018; spec=1.;
      em=gCol*dashGlow*.055*(1.-fres)+vec3(.014,.007,.003)*defrost;
      float stripY=vw?2.:bmw?1.032:classic?1.275:1.035;
      float strip=rear*seam(y-stripY,.012)*smoothstep(.145,.130,x);
      em+=vec3(3.4,.04,.012)*stopLamp*strip;
    } else if(mat==4||mat==9||mat==15){
      // Объёмные секционированные задние фонари с призматической линзой и горячей нитью лампы
      float prism=merc?(.50+.50*smoothstep(.08,.36,abs(fract(y*68.)-.5)))
        :(.60+.40*smoothstep(.06,.34,abs(fract(x*58.)-.5))*smoothstep(.06,.34,abs(fract(y*48.)-.5)));
      float cxL=classic?.57:vw?.622:bmw?.560:.515;
      float dxL=(x-cxL)/.115, dyL=(y-(vw?.802:classic?.748:.715))/.055, dxS=(x-(cxL+.12))/.085;
      float bulb=exp(-dxL*dxL-dyL*dyL);
      float sideBulb=exp(-dxS*dxS);
      rough=.048; spec=.98;
      if(classic&&z>0.){
        float lip=.746+.035*(x-.55);
        float edge=smoothstep(-.002,-.014,tailD);
        float divH=smoothstep(.003,.009,abs(y-(lip-.004)))+(x>.442&&x<.702?1.:0.);
        float divV=y<lip-.004?min(smoothstep(.003,.009,abs(x-.702)),smoothstep(.003,.009,abs(x-.442))):1.;
        float cellMask=edge*sat(divH)*divV;
        if(mat==4){
          float r1=length(vec2(x-.628,y-.760)), r2=length(vec2(x-.488,y-.752));
          float ring=smoothstep(.014,.004,abs(r1-.042))+smoothstep(.014,.004,abs(r2-.040));
          float core=exp(-r1*r1*950.)+exp(-r2*r2*1050.);
          float bowl=sat(smoothstep(.056,.042,r1)+smoothstep(.052,.038,r2));
          alb=mix(vec3(.028,.001,.001),vec3(.12,.003,.003),bowl)*cellMask;
          float glow=(.12+.72*ring+1.15*core+stopLamp*(.85+3.2*ring+5.4*core))*cellMask;
          em=vec3(1.,.014,.004)*(.72+.28*prism)*glow;
        } else if(mat==9){
          alb=vec3(.14,.034,.003)*cellMask;
          em=vec3(1.,.26,.004)*prism*hazLamp*(1.2+3.6*sideBulb)*cellMask;
        } else {
          float drx=(x-.388)/.052, dry=(y-.702)/.044;
          float revBulb=exp(-drx*drx-dry*dry);
          alb=vec3(.16,.17,.18)*cellMask;
          em=vec3(1.,.95,.84)*prism*revLamp*(1.2+4.2*revBulb)*cellMask;
        }
      } else if(mat==4){
        alb=vec3(.11,.002,.003);
        float glow=.22+.95*bulb+.45*sideBulb+stopLamp*(1.4+4.8*bulb+2.4*sideBulb);
        em=vec3(1.,.016,.005)*prism*glow;
      } else if(mat==9){
        alb=vw?vec3(.08,.024,.004):classic?vec3(.14,.032,.003):vec3(.24,.058,.004);
        em=vec3(1.,.26,.004)*prism*hazLamp*(1.2+3.8*sideBulb);
      } else {
        alb=vw?vec3(.09,.10,.10):vec3(.26,.27,.26);
        em=vec3(1.,.95,.84)*prism*revLamp*(1.4+4.2*bulb);
      }
    } else if(mat==5){
      // Реалистичная оптика 90-х: тёмный глубокий отражатель, френелевское стекло и точечная нить галогена
      float hy=classic?.685:bmw?.578:merc?.566:.647, hx=classic?.548:bmw?.485:merc?.522:.455;
      float lx=x-hx, ly=y-hy;
      float flute=smoothstep(.08,.36,abs(fract(x*145.)-.5));
      rough=.024; spec=1.;
      if(classic){
        float rOut=length(vec2(x-.618,y-.692)), rIn=length(vec2(x-.482,y-.674));
        float bowl=smoothstep(.060,.044,rOut)+smoothstep(.054,.038,rIn);
        float ring=smoothstep(.008,.002,abs(rOut-.049))+smoothstep(.008,.002,abs(rIn-.043));
        float coreOut=exp(-rOut*rOut*1350.)*1.0+exp(-rOut*rOut*380.)*.28;
        float coreIn=exp(-rIn*rIn*1500.)*1.0+exp(-rIn*rIn*420.)*.22;
        alb=mix(vec3(.008,.010,.013),vec3(.075,.082,.090)*(.78+.22*flute),sat(bowl));
        em=vec3(1.,.94,.82)*(8.2*coreOut+ring*.85+(.28+9.2*highBeam)*coreIn);
      } else if(bmw){
        // BMW E36 Bosch: контрастная чёрная маска + две отчётливые круглые линзы с галогеновым центром и тонким кольцом
        float rOut=length(vec2(lx-.082,ly)), rIn=length(vec2(lx+.082,ly));
        float bowl=smoothstep(.056,.042,rOut)+smoothstep(.052,.038,rIn);
        float ring=smoothstep(.007,.002,abs(rOut-.047))+smoothstep(.007,.002,abs(rIn-.044));
        float coreOut=exp(-rOut*rOut*1450.)*1.0+exp(-rOut*rOut*420.)*.28;
        float coreIn=exp(-rIn*rIn*1600.)*1.0+exp(-rIn*rIn*460.)*.22;
        alb=mix(vec3(.007,.009,.012),vec3(.065,.070,.078)*(.75+.25*flute),sat(bowl));
        em=vec3(1.,.93,.78)*(8.0*coreOut+ring*.95+(.25+9.5*highBeam)*coreIn);
      } else if(merc){
        // Mercedes 190E Bosch: широкое рифлёное прямоугольное стекло (основная фара + внутренняя ПТФ + перегородка)
        float divLine=smoothstep(.009,.002,abs(lx+.036));
        float fRib=.60+.40*flute;
        vec2 dMain=vec2((lx-.056)/.105,ly/.068), dFog=vec2((lx+.122)/.068,ly/.060);
        float mainGlow=exp(-dot(dMain,dMain)*1.8)*.95+exp(-dot(dMain,dMain)*10.)*1.3;
        float fogGlow=exp(-dot(dFog,dFog)*2.0)*.58+exp(-dot(dFog,dFog)*10.)*.75;
        float border=smoothstep(.200,.184,abs(lx))*smoothstep(.085,.070,abs(ly));
        alb=vec3(.040,.044,.048)*fRib*border*(1.-divLine*.85);
        em=vec3(1.,.88,.66)*fRib*border*(1.-divLine*.9)*(6.2*mainGlow+(1.6+4.8*highBeam)*fogGlow);
      } else {
        // Golf II: два круглых отражателя с каждой стороны и нижние противотуманки.
        float outer=length(vec2(x-.557,y-.647)),inner=length(vec2(x-.349,y-.658));
        float bowls=exp(-outer*outer*780.)*8.+exp(-inner*inner*920.)*(.36+8.*highBeam);
        alb=vec3(.18,.19,.19)*(.65+.35*flute);
        em=vec3(1.,.90,.72)*(.095+bowls)*(.74+.26*flute);
      }
    } else if(mat==8){
      // Чёткий европейский номерной знак
      float py=classic?(z>0.?.649:.483):z>0.?(bmw?.711:merc?.691:.837):(bmw?.403:merc?.382:.453);
      vec2 uv=vec2(vL.x*sign(z)/.52+.5,.5-(y-py)/.11);
      uv.y=(clamp(uv.y,.02,.98)+uKind-3.)/4.;
      alb=texture(uPlates,uv).rgb; alb*=alb*.78; em=alb*vec3(.34,.32,.28)*(z>0.?1.:.18); rough=.38; spec=.22;
    } else if(mat==7){
      // Зеркальный хром + фирменные эмблемы на капоте BMW и багажниках
      alb=vec3(.56,.58,.62); rough=.040; spec=1.; em=vec3(.012)*fres;
      bool frontBmw=bmw&&z<-1.77&&y>.64;
      bool rearEmb=bmw&&z>2.04&&y>.85&&x<.05;
      if(frontBmw||rearEmb){
        vec2 p=frontBmw?vec2(vL.x,-(z+1.801))/.037:vec2(vL.x,y-.900)/.038;
        float r=length(p);
        if(r<.92){
          alb=vec3(.008); rough=.07;
          if(r<.72)alb=p.x*p.y>0.?vec3(.78):vec3(.015,.14,.58);
          em=alb*.14;
        }
      }
    } else if(mat==20){
      // Полированная алюминиевая полка диска (у classic полка и спицы одного сплава, без стыка по высоте)
      alb=classic?vec3(.32,.34,.37):vec3(.56,.58,.62); rough=classic?.092:.042; spec=classic?.98:1.;
    } else if(mat==3){
      // Металлические литые спицы диска
      alb=merc?vec3(.34,.36,.39):classic?vec3(.32,.34,.37):vec3(.30,.32,.35); rough=classic?.092:.095; spec=.98;
    } else if(mat==16){
      // Вентилируемый тормозной диск с радиальной шлифовкой
      float rz=z<0.?z+((bmw||classic)?1.26:merc?1.30:1.02):z-((bmw||classic)?1.28:merc?1.34:1.38);
      float rr=length(vec2(y-.31,rz));
      float grooves=.74+.26*sin(rr*420.);
      alb=vec3(.24,.25,.27)*grooves; rough=.18; spec=.92;
    } else if(mat==17){
      // Тормозной суппорт
      alb=vw?vec3(.52,.014,.010):bmw?vec3(.32,.19,.04):vec3(.20,.21,.24);
      rough=.24; spec=.80;
    } else if(mat==19){
      // Глубокая сотовая сетка решётки радиатора и воздухозаборников
      float cell=smoothstep(.15,.45,abs(fract(vL.x*70.)-.5))*smoothstep(.15,.45,abs(fract(vL.y*70.)-.5));
      alb=vec3(.006+.010*cell); rough=.44; spec=.42;
    } else if(mat==18){
      // Фактурный автомобильный пластик (Sacco-накладки 190E, молдинги, сплиттер, арки GTI)
      alb=merc?vec3(.036,.039,.044):vec3(.013,.014,.016);
      N=normalize(N+(texture(uNoise,vL.xz*18.+vL.y*18.).rgb-.5)*.055);
      rough=merc?.24:.46; spec=merc?.72:.42;
    } else if(mat==2){
      // Глубокая вулканизированная резина шины с профилем боковины
      float rz=z<0.?z+((bmw||classic)?1.26:merc?1.30:1.02):z-((bmw||classic)?1.28:merc?1.34:1.38);
      float rr=length(vec2(y-.31,rz));
      float ring=.84+.16*smoothstep(.2,.8,abs(sin(rr*180.)));
      alb=vec3(.010,.011,.012)*ring; rough=.74; spec=.28;
    } else {
      alb=vec3(.006); rough=.72; spec=.18;
    }
  }
  else if(vM==0){ float x=abs(vL.x),k=0.;
    if(uKind<.5){ float sd=step(.60,x); k=max(k,seam(vL.z+.655,.009)*sd*step(.30,vL.y)*step(vL.y,.95)); k=max(k,seam(vL.z-.285,.009)*sd*step(.30,vL.y)); k=max(k,seam(vL.z-1.115+.30*max(0.,vL.y-.62),.009)*sd*step(.42,vL.y)*step(vL.y,.98)); k=max(k,seam(vL.y-.335,.010)*step(abs(vL.z),2.)); k=max(k,seam(x-.735,.008)*step(vL.z,-.82)*step(.72,vL.y)); k=max(k,seam(vL.z+.80+.055*vL.x*vL.x*2.,.011)*step(.80,vL.y)*step(x,.74)); k=max(k,seam(vL.z-1.60,.009)*step(.86,vL.y)*step(x,.74)); k=max(k,seam(vL.y-.905,.009)*step(2.1,vL.z)); }
    else { float sd=step(.7,x); k=max(k,seam(vL.z+1.22,.010)*sd*step(.32,vL.y)*step(vL.y,1.9)); k=max(k,seam(vL.z+.30,.010)*sd*step(.32,vL.y)); k=max(k,seam(vL.z-.86,.010)*sd*step(.5,vL.y)); k=max(k,seam(x,.009)*step(2.1,vL.z)*step(.36,vL.y)); k=max(k,seam(vL.y-1.24,.010)*sd); }
    float dirt=smoothstep(.75,.25,vL.y)*(.35+.65*n.r); alb=mix(alb,vec3(.045,.041,.036),dirt*.75); rough=mix(.17,.62,dirt); alb*=1.-.88*k; spec*=1.-.8*k; N=normalize(N+(texture(uNoise,vL.xz*2.7+vL.y).rgb-.5)*.05*uWet); }
  else if(vM==1){ alb=vec3(.0035); rough=.05; }
  else if(vM==2){ alb=vec3(.011); rough=.82; spec=.25; }
  else if(vM==3){ alb=vec3(.20,.205,.21)*(.5+.6*n.r); rough=.34; }
  else if(vM==4){ alb=vec3(.16,.006,.004); rough=.12; float st=.55+.45*smoothstep(.1,.3,abs(fract(vL.x*30.)-.5)),ed=smoothstep(.60,.72,abs(vL.x)); em=vec3(1.,.028,.012)*st*on*(.75+.8*ed+5.5*br); }
  else if(vM==5){ alb=vec3(.35); rough=.08; float r=length(vec2(abs(vL.x)-.60,vL.y-(uKind<.5?.632:.80))); em=vec3(1.,.95,.86)*on*(.35+16.*smoothstep(.075,.02,r)); }
  else if(vM==6){ alb=vec3(.014); rough=.55; spec=.6; } else if(vM==7){ alb=vec3(.42); rough=.16; }
  else if(vM==8){ alb=vec3(.42); rough=.5; spec=.3; float t=step(.5,h21(floor(vec2(vL.x*34.,2.))+floor(vC.rg*91.)))*step(abs(fract(vL.x*17.)-.5),.36); alb*=1.-.8*t*step(abs(vL.x),.23); em=vec3(.16,.155,.13)*on; }
  else if(vM==9){ alb=vec3(.28,.085,.008); rough=.12; }
  else if(vM==10){ alb=vC.rgb*(.6+.6*n.r); rough=.62-.2*uWet; spec=.5; } else if(vM==11){ alb=vec3(.018,.020,.027)*(.6+.7*n.g); rough=.75; spec=.3; }
  else if(vM==12){ alb=vec3(.30,.17,.115); rough=.5; spec=.4; }
  else if(vM==13){ float k=vC.w; alb=k<.35?vec3(.012):k<.55?vec3(.30,.035,.028):k<.72?vec3(.05,.24,.15):k<.88?vec3(.42,.43,.44):vec3(.035,.09,.24); rough=.26; spec=.9; em=alb*.012; }
  else { alb=vec3(.010); rough=.6; spec=.4; }
  if(uSnowK>0.&&!player){ float sn=smoothstep(.55,.80,normalize(vN).y+(n.r-.5)*.55)*uSnowK*step(.5,vA+.2); alb=mix(alb,vec3(.76,.80,.86),sn); rough=mix(rough,.82,sn); spec*=1.-.7*sn; em*=1.-sn; }
  g0=vec4(alb*mix(.18,1.,vA),rough); g1=vec4(N,spec*mix(.3,1.,vA)+(player?64.:0.)); g2=vec4(em,1.);
}`;
const VS_LEAF = `#version 300 es
layout(location=0) in vec4 iP; layout(location=1) in vec4 iN; uniform mat4 uVP; uniform vec3 uOff; uniform float uT; out vec2 vQ; out vec3 vP,vN; out float vK;
void main(){ vec2 q=vec2(gl_VertexID&1,gl_VertexID>>1)-.5; float a=iN.w*6.2831,b=iN.w*37.1; vec3 n=normalize(iN.xyz+vec3(sin(b),cos(b*1.7),sin(b*2.3))*.8),X=normalize(cross(n,vec3(.02,1.,.01))),Y=cross(X,n); q=mat2(cos(a),-sin(a),sin(a),cos(a))*q; vec3 p=iP.xyz+(X*q.x+Y*q.y)*iP.w; p.x+=sin(uT*1.7+iP.z+iN.w*9.)*.03; p.y+=sin(uT*2.3+iN.w*20.)*.02;
  vP=p+uOff; vN=normalize(iN.xyz*1.2+n*.6); vQ=vec2(gl_VertexID&1,gl_VertexID>>1); vK=iN.w; gl_Position=uVP*vec4(vP,1.); }`;
const FS_LEAF = H + LIB + `in vec2 vQ; in vec3 vP,vN; in float vK; layout(location=0) out vec4 g0; layout(location=1) out vec4 g1; layout(location=2) out vec4 g2; uniform sampler2D uLeaf; uniform float uWet;
void main(){ vec4 t=texture(uLeaf,vQ,-.7); if(t.a<.42)discard; vec3 c=t.rgb*t.rgb/max(t.a*t.a,.2); g0=vec4(c*.62*(.6+.6*fract(vK*7.3)),.36); g1=vec4(normalize(vN+(t.rgb-.4)*.5),.55*uWet); g2=vec4(0,0,0,1.); }`;

/* ── Свет ── */
const BRDF = `
vec3 shade(vec3 N,vec3 V,vec3 L,vec3 alb,float rough,float spec){
  float nl=dot(N,L),w=smoothstep(.30,.60,alb.g)*.10*sat(.5+.8*dot(V,L)); nl=(nl+w)/(1.+w); if(nl<=0.)return vec3(0); /* рыхлый снег шероховат: в скользящем свете фар он светлее гладкой плоскости */ vec3 H=normalize(V+L); float nh=sat(dot(N,H)),nv=max(dot(N,V),.03),vh=sat(dot(V,H)),a=max(rough*rough,.012),a2=a*a;
  float d=nh*nh*(a2-1.)+1.,D=a2/(3.14159*d*d),k=a*.5,G=1./((nv*(1.-k)+k)*(nl*(1.-k)+k)*4.),F=.035+.965*pow(1.-vh,5.);
  return (alb*.3183+min(D*G*F,40.)*spec)*nl;
}`;
const FS_BASE = H + LIB + DEPTH + SKY + `
in vec2 uv; out vec4 o; uniform sampler2D uG0,uG1,uG2; uniform vec3 uAmb; uniform float uSig,uAO,uHemi; uniform mat4 uVP;
float occ(vec3 P,vec3 N,float z){ // затенение в углах и под предметами
  float s=0.,a=6.2831853*ign(gl_FragCoord.xy,uFr),R=min(.9,.10+z*.035); for(int i=0;i<8;i++){ float r=R*(float(i)+.6)/8.,t=a+float(i)*2.39996; vec3 d=normalize(vec3(cos(t),sin(t*1.7),sin(t))+N*.9); vec4 q=uVP*vec4(P+N*.03+d*r,1.); vec2 e=q.xy/q.w*.5+.5; if(any(lessThan(e,vec2(0)))||any(greaterThan(e,vec2(1))))continue; float df=q.w-lin(textureLod(uDepth,e,0.).r); s+=df>.02&&df<R*2.2?1.:0.; } return 1.-s/8.; }
void main(){
  float z=texture(uDepth,uv).r; vec3 r=rayAt(uv); if(z>=1.){ o=vec4(sky(normalize(r)),1.); return; }
  float lz=lin(z),L=length(r)*lz,e=exp(-L*uSig); vec4 a=texture(uG0,uv); vec3 N=normalize(texture(uG1,uv).xyz); float k=uAO>.5&&lz<90.?occ(r*lz,N,lz):1.;
  vec3 am=uAmb*(1.-uHemi+uHemi*N.y); if(uSky[0].w>.5){ float g=max(dot(N,vec3(uSky[3].x,.35,uSky[3].z)),0.); am+=uSky[2].rgb*.075*g*g-uAmb*.18*g; } /* заря светит сбоку: бугры с одной стороны тёплые, с другой синие */ vec3 c=texture(uG2,uv).rgb+a.rgb*am*k; o=vec4(c*e+uFogC*(1.-e),mix(1.,k,.75));
}`;
const VS_LIGHT = `#version 300 es
layout(location=0) in vec4 iP; layout(location=1) in vec4 iC; layout(location=2) in vec4 iD;
uniform highp mat4 uVP; uniform highp vec3 uCZ; flat out vec4 vP,vC,vD;
void main(){
  vec2 q=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.; vP=iP; vC=iC; vD=iD; float R=iP.w,d=length(iP.xyz);
  if(d<R*1.12)gl_Position=vec4(q,0.,1.);
  else if(dot(iP.xyz,-uCZ)<-R)gl_Position=vec4(2.,2.,2.,1.);
  else { float k=R*d/sqrt(d*d-R*R); vec3 f=iP.xyz/d,r=normalize(cross(f,vec3(0.,1.,.001))),u=cross(r,f); gl_Position=uVP*vec4(iP.xyz+(r*q.x+u*q.y)*k*1.02,1.); }
}`;
const FS_LIGHT = H + LIB + DEPTH + BRDF + `
flat in vec4 vP,vC,vD; out vec4 o; uniform sampler2D uG0,uG1; uniform vec2 uRes; uniform float uSig,uScat,uFr,uCast,uBeam,uHSOn,uClose; uniform mat4 uVP,uHV; uniform sampler2DShadow uHS;
const vec2 PD[5]=vec2[](vec2(0.),vec2(-.7,.3),vec2(.3,.75),vec2(.75,-.35),vec2(-.35,-.8));
float cone(vec3 l){ // l: от источника к точке, нормированный
  if(vD.w<.5)return 1.;
  float c=dot(l,vD.xyz); if(vD.w<1.5)return smoothstep(vC.w,min(vC.w+.55,1.),c);
  vec3 r=normalize(cross(vD.xyz,vec3(0,1,0))); float ay=l.y-vD.y, ax=dot(l,r); if(c<.12)return 0.; // ближний свет с резкой верхней границей
  float hb=vC.w; return smoothstep(.12,.40,c)*((exp(-ax*ax*7.)*smoothstep(.030+max(ax,0.)*.10,-.035,ay)*exp(min(ay,0.)*5.5)*1.15+exp(-(ax*ax+ay*ay)*150.)*.5)*(1.-.62*hb)+hb*(exp(-ax*ax*18.-(ay-.045)*(ay-.045)*330.)*7.5+exp(-ax*ax*3.2-(ay-.07)*(ay-.07)*26.)*.62)); // hb: дальний
}
float head(vec3 P,float j,float w){ // тень от фар: стволы, столбы, люди
  vec4 q=uHV*vec4(P,1.); if(q.w<=.3)return 1.; vec3 s=q.xyz/q.w*.5+.5; if(any(lessThan(s.xy,vec2(.002)))||any(greaterThan(s.xy,vec2(.998)))||s.z>=1.)return 1.; if(w<=0.)return texture(uHS,s);
  float a=6.2831853*j,c=cos(a),n=sin(a),r=0.; mat2 m=mat2(c,-n,n,c); for(int i=0;i<5;i++)r+=texture(uHS,vec3(s.xy+m*PD[i]*vec2(.0009,.0018)*w,s.z)); return r*.2; }
float win(float x){ x=x*x; x=sat(1.-x*x); return x*x; }
float contact(vec3 P,vec3 L,float j){ // короткая тень по глубине кадра
  for(int i=0;i<9;i++){ float t=.05+1.9*pow((float(i)+j)/9.,1.5); vec4 q=uVP*vec4(P+L*t,1.); vec2 s=q.xy/q.w*.5+.5; if(any(lessThan(s,vec2(0)))||any(greaterThan(s,vec2(1))))return 1.; float df=q.w-lin(textureLod(uDepth,s,0.).r); if(df>.035+t*.02&&df<.28+t*.30)return smoothstep(1.2,1.95,t); } return 1.; }
void main(){
  vec2 uv=gl_FragCoord.xy/uRes; float z=texture(uDepth,uv).r; vec3 r=rayAt(uv); float rl=length(r); vec3 D=r/rl; float L=z>=1.?1000.:lin(z)*rl; vec3 C=vP.xyz; float R=vP.w,j=ign(gl_FragCoord.xy,uFr); vec3 sum=vec3(0);
  float b=dot(D,C),h2=dot(C,C)-b*b;
  if(h2>=R*R||L<b-sqrt(R*R-h2))discard; // луч мимо огня или огонь целиком за стеной
  if(uScat>0.&&vC.w>-2.5){ // −3: огонь без дымки, задние фонари стоят вплотную к камере зеркала
    float h=sqrt(max(h2,0.)+.05),w=sqrt(R*R-h2),t0=max(.4,b-w),t1=min(L,b+w);
    if(t1>t0){ float a0=atan((t0-b)/h),a1=atan((t1-b)/h),s=0.;
      int m=vD.w>1.5?6:3; float im=1./float(m); for(int i=0;i<m;i++){ float x=(float(i)+j)*im,g=1.; if(vD.w>1.5){ g=3.*x*x; x=1.-x*x*x; } float t=b+h*tan(mix(a0,a1,x)); vec3 l=D*t-C; float dl=length(l); float k=cone(l/max(dl,1e-3))*win(dl/R)*exp(-uSig*t); if(vD.w>1.5&&uHSOn>.5&&k>.001)k*=head(D*t,0.,0.); s+=k*g; }
      sum+=vC.rgb*uScat*(a1-a0)/h*s*im*(vD.w>1.5?uBeam:1.); }
  }
  if(z<1.){
    vec3 P=D*L,l=C-P; float d2=dot(l,l);
    if(d2<R*R){ float d=sqrt(d2); l/=d; vec4 a=texture(uG0,uv),n=texture(uG1,uv); bool body=n.a>=64.; if(body)n.a-=64.; float sh=floor(n.a*.5),gl=0.; n.a-=sh*2.; if(sh>15.5){ sh-=16.; gl=vD.w>1.5?1.:0.; } /* целая часть блеска: тень рельефа от фар и искра */ float k=cone(-l)*win(d/R)*(vD.w>1.5?1.-sh/15.:1.)/(d2+(vD.w>1.5?uClose:.35)); if(k>0.){ vec3 N=normalize(n.xyz); if(gl>.5){ N=normalize(N*.55-D*.95+vec3(fract(z*9173.)-.5,0.,fract(z*5281.)-.5)); a.a=.16; n.a=1.; } vec3 c=vC.rgb*k*shade(N,-D,l,a.rgb,max(a.a,body?.052:.16),n.a)*exp(-uSig*L); if(body&&a.a<.12&&n.a>.85){ float nl=dot(N,l); vec3 h=l-D; float hl2=dot(h,h); if(nl>0.&&hl2>1e-6){ float nh=sat(dot(N,h*inversesqrt(hl2))),ca=.0055,cd=nh*nh*(ca-1.)+1.; c+=vC.rgb*k*nl*min(ca/(3.14159*cd*cd),16.)*.18*exp(-uSig*L); } } if(body&&vD.w>1.5)c/=1.+max(c.r,max(c.g,c.b))*.65; /* лак держит острый блик без выгорания в белое */ if(uCast>.5&&vD.w>.5&&vD.w<1.5&&L<75.&&max(c.r,max(c.g,c.b))>.0006)c*=contact(P+N*(.02+L*.0012),l,j); if(vD.w>1.5&&uHSOn>.5&&max(c.r,c.g)>.0004)c*=head(P+N*(.04+L*.0016),j,1.); sum+=c; } }
  }
  o=vec4(min(sum,vec3(60.)),0.);
}`;

/* ── Отражения в экранном пространстве ── */
const FS_SSR = H + LIB + DEPTH + SKY + `
in vec2 uv; out vec4 o; uniform sampler2D uLit,uG0,uG1; uniform mat4 uVP; uniform float uSig,uOn;
void main(){
  vec4 b4=texture(uLit,uv); vec3 base=b4.rgb*b4.a; o=vec4(base,0.); /* альфа: сила отражения, TAA держит такие места дольше */ float z=texture(uDepth,uv).r; if(z>=1.||uOn<.5)return;
  vec4 g=texture(uG1,uv), g0v=texture(uG0,uv); bool body=g.a>=64.; g.a=mod(g.a,2.); if(g.a<.12)return; float rough=g0v.a; if(rough>.62)return;
  vec3 r=rayAt(uv); float rl=length(r); vec3 D=r/rl; float L=lin(z)*rl; vec3 P=D*L,N=normalize(g.xyz);
  float j=fract(ign(gl_FragCoord.xy,0.)+uFr*.7548777), j2=fract(ign(gl_FragCoord.yx+31.7,0.)+uFr*.5698403); float a=rough*rough; // выборка GGX
  float ph=6.2831853*j2, ct=sqrt((1.-j*.92)/(1.+(a*a-1.)*j*.92)), st=sqrt(max(0.,1.-ct*ct)); vec3 T=normalize(cross(N,vec3(.01,0,1))),B=cross(N,T); vec3 M=normalize(T*cos(ph)*st+B*sin(ph)*st+N*ct);
  vec3 R=reflect(D,M); if(dot(R,N)<.01)R=reflect(D,N);
  float ndv=sat(dot(-D,M)), F=.03+.97*pow(1.-ndv,5.), k=F*g.a*smoothstep(.62,.45,rough);
  vec3 reflTint=vec3(1.);
  if(body){
    // Двухслойный автолак, зеркальное стекло, хром и жидкий металлик-серебро
    vec3 ga=g0v.rgb; float mx=max(ga.r,max(ga.g,ga.b)), mn=min(ga.r,min(ga.g,ga.b));
    bool isGlass=rough<.023;
    bool isChrome=rough<.045&&mx>.28&&(mx-mn)<.09;
    float isMetalPaint=smoothstep(.16,.05,mx-mn)*smoothstep(.08,.22,mx)*step(.044,rough)*step(rough,.12);
    float fCoat=(isGlass?.14:.07)+(isGlass?.86:.93)*pow(max(1.-ndv,1e-4),4.0);
    float fMetal=isChrome?.84:mix(.08,.48,isMetalPaint)*step(rough,.14);
    k=clamp(max(fCoat,fMetal)*g.a*smoothstep(.62,.40,rough),0.,.96);
    if(isChrome)reflTint=mix(vec3(.92,.95,1.),ga*1.6,.45);
    else if(isMetalPaint>.1)reflTint=mix(vec3(1.),vec3(.88,.91,.96),isMetalPaint);
    else if(isGlass)reflTint=vec3(.84,.94,.96);
  }
  if(k<.02)return;
  // Если луч ушёл за кадр, берём свечение воздуха у ближайшего края: так лужа и лак кузова не обрываются в черноту
  vec3 Ru=vec3(R.x,max(R.y,.02),R.z),c=sky(Ru)*(body?1.55:.8);
  if(body){ // контрастное окружение ночного города в лаке: тёмный асфальт снизу, яркий неон у горизонта, полосы фонарей сверху
    float az=atan(R.x,R.z+1e-6);
    float hz=smoothstep(-.015,.035,R.y)*smoothstep(.20,.035,R.y);
    float neonL=pow(sat(.5+.5*sin(az*5.+.8)),6.)*hz, neonR=pow(sat(.5+.5*cos(az*7.-.5)),7.)*hz;
    float lamps=pow(sat(.5+.5*sin(az*6.+1.1)),8.)*smoothstep(.10,.36,R.y)*smoothstep(.76,.32,R.y);
    float dome=smoothstep(.05,.62,R.y);
    vec3 cityHz=(uHaze*1.25+uFogC*2.1)*hz+mix(vec3(.25,.68,1.)*neonL+vec3(1.,.48,.22)*neonR,vec3(.55,.68,.88)*(neonL+neonR)*.45,uSky[0].w);
    c+=cityHz*.68+vec3(.88,.93,1.)*lamps*.52+vec3(.16,.20,.26)*dome*.35;
    if(R.y<0.){
      float gnd=smoothstep(0.,-.10,R.y);
      vec3 wetRoad=vec3(.007,.010,.015)+vec3(.035,.045,.065)*pow(sat(.5+.5*sin(az*4.)),4.)*smoothstep(-.25,-.02,R.y);
      c=mix(c*.65,wetRoad,gnd);
    }
  }
  vec4 inf=uVP*vec4(Ru,0.); if(inf.w>.05){ vec2 s=inf.xy/inf.w*.5+.5; float over=max(s.y-1.,0.); vec3 e=min(textureLod(uLit,clamp(s,vec2(.01),vec2(.99,.985)),0.).rgb,vec3(1.6)); c=mix(c,e,(body?.52:.80)*exp(-over*1.1)*smoothstep(-.35,.05,s.x)*smoothstep(1.35,.95,s.x)); }
  float t=.12+L*.012, pt=0.; bool hit=false; vec2 hs=vec2(0);
  for(int i=0;i<30;i++){
    float tt=t*(1.+.22*j); vec4 q=uVP*vec4(P+R*tt,1.); if(q.w<NEAR)break; vec2 s=q.xy/q.w*.5+.5; if(any(lessThan(s,vec2(0)))||any(greaterThan(s,vec2(1))))break;
    float zd=lin(textureLod(uDepth,s,0.).r),df=q.w-zd;
    if(df>.002*q.w&&df<.35+tt*.30){ float lo=pt,hi=tt; for(int m=0;m<5;m++){ float mi=(lo+hi)*.5; vec4 e=uVP*vec4(P+R*mi,1.); vec2 es=e.xy/e.w*.5+.5; if(e.w>lin(textureLod(uDepth,es,0.).r))hi=mi; else lo=mi; hs=es; } hit=true; break; }
    pt=tt; t*=1.25; if(t>240.)break;
  }
  if(hit){ vec2 e=smoothstep(vec2(0),vec2(.07),hs)*smoothstep(vec2(1),vec2(.93),hs); c=mix(c,min(textureLod(uLit,hs,0.).rgb,vec3(14.)),e.x*e.y); }
  o=vec4(base*(1.-k*(body?.62:.5))+c*reflTint*k*exp(-L*uSig),k);
}`;
const FS_TAA = H + LIB + DEPTH + `
in vec2 uv; out vec4 o; uniform sampler2D uCur,uHist; uniform vec2 uRes; uniform mat4 uPrev; uniform vec3 uMove; uniform float uMix;
vec3 tm(vec3 c){ return c/(1.+max(c.r,max(c.g,c.b))); } vec3 itm(vec3 c){ return c/max(1e-3,1.-max(c.r,max(c.g,c.b))); }
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy),mx=ivec2(uRes)-1; vec4 c0=texelFetch(uCur,p,0); vec3 c=tm(c0.rgb),m1=vec3(0),m2=vec3(0); float zn=1.;
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ ivec2 q=clamp(p+ivec2(x,y),ivec2(0),mx); vec3 s=tm(texelFetch(uCur,q,0).rgb); m1+=s; m2+=s*s; zn=min(zn,texelFetch(uDepth,q,0).r); }
  m1/=9.; vec3 sd=sqrt(max(m2/9.-m1*m1,0.)); vec3 r=rayAt(uv); vec3 P=zn>=1.?r*FAR:r*lin(zn)+uMove; vec4 q=uPrev*vec4(P,1.); vec2 h=q.xy/q.w*.5+.5; float m=uMix<1.?uMix*(1.-.55*sat(c0.a*5.)):1.; if(any(lessThan(h,vec2(0)))||any(greaterThan(h,vec2(1)))||q.w<=0.)m=1.;
  vec4 hs=texture(uHist,h); if(hs.a<.99)m=1.; /* там был салон, истории нет */ vec3 hc=clamp(tm(hs.rgb),m1-sd*1.35,m1+sd*1.35); o=vec4(itm(mix(hc,c,m)),1.);
}`;

/* ── Смаз движения и дождь снаружи ── */
const FS_BLUR = H + LIB + DEPTH + `
in vec2 uv; out vec4 o; uniform sampler2D uCur; uniform mat4 uPrev; uniform vec3 uMove; uniform float uShut,uFr;
void main(){ float z=texture(uDepth,uv).r; vec3 r=rayAt(uv),P=z>=1.?r*FAR:r*lin(z)+uMove; vec4 q=uPrev*vec4(P,1.); vec2 v=(uv-(q.xy/q.w*.5+.5))*uShut; float l=length(v); v*=min(1.,.05/max(l,1e-5)); if(q.w<=0.)v=vec2(0);
  float j=ign(gl_FragCoord.xy,uFr); vec3 c=vec3(0); for(int i=0;i<7;i++)c+=texture(uCur,uv+v*((float(i)+j)/7.-.5)).rgb; o=vec4(c/7.,1.); }`;
/* ── Что закрыто салоном ── Плитка 1, если салон в ней сплошной; рисуем её, только если сплошные и все соседи на три плитки вокруг */
const FS_TILE = H + `in vec2 uv; out vec4 o; uniform sampler2D uTex; void main(){ float a=1.; for(int i=0;i<64;i++)a=min(a,texture(uTex,uv+(vec2(i&7,i>>3)-3.5)/vec2(1024.,576.)).a); o=vec4(step(.999,a)); }`;
const VS_HIDE = `#version 300 es
precision highp float; uniform sampler2D uTex; uniform vec2 uTan; uniform vec3 uCX,uCY,uCZ;
void main(){ ivec2 g=ivec2(128,72),i=ivec2(gl_InstanceID%g.x,gl_InstanceID/g.x); vec2 k=2./vec2(g),q=((vec2(i)+.5)*k-1.)*uTan; float a=step(normalize(uCX*q.x+uCY*q.y-uCZ).y,-.10); /* выше горизонта не трогаем: оттуда берут свет отражения и блики фонарей */
  for(int n=0;n<49;n++)a=min(a,texelFetch(uTex,clamp(i+ivec2(n%7,n/7)-3,ivec2(0),g-1),0).r); gl_Position=a>.5?vec4((vec2(i)+vec2(gl_VertexID&1,gl_VertexID>>1))*k-1.,-1.,1.):vec4(2.,2.,2.,1.); }`;
const VS_RAIN = `#version 300 es
precision highp float; uniform mat4 uVP; uniform vec3 uCam,uVel,uCX; uniform float uT; out float vA; out vec2 vQ; out vec4 vCl;
float h(float n){ return fract(sin(n*12.9898)*43758.5453); }
void main(){
  float id=float(gl_InstanceID); vec3 B=vec3(26.,15.,26.), s=vec3(h(id),h(id+7.7),h(id+3.3))*B, fall=vec3(1.2,-10.5-h(id+1.)*2.5,.6);
  vec3 p=mod(s+fall*uT-uCam,B)-B*.5; vec3 rel=fall-uVel; vec3 dir=normalize(rel); float len=length(rel)*.011; vec3 side=normalize(cross(dir,p)+1e-4);
  int v=gl_VertexID; float e=float(v>>1),w=float(v&1)*2.-1.; float d=length(p); vec3 q=p+dir*len*(e-.5)+side*w*(.0026+d*.0006); vQ=vec2(w,e); vA=smoothstep(13.,6.,d)*smoothstep(1.4,2.8,d); gl_Position=uVP*vec4(q,1.); vCl=gl_Position;
}`;
const FS_RAIN = H + LIB + `
in float vA; in vec2 vQ; in vec4 vCl; out vec4 o; uniform sampler2D uSoft,uDepth; uniform float uRain; const float NEAR=.35,FAR=1400.;
void main(){ vec2 s=vCl.xy/vCl.w*.5+.5; float z=texture(uDepth,s).r; if(vCl.w>NEAR*FAR/(FAR-z*(FAR-NEAR)))discard; vec3 c=textureLod(uSoft,s+vec2(0,.05),0.).rgb*1.2+vec3(.004,.005,.006); o=vec4(c*vA*(1.-vQ.x*vQ.x)*sin(vQ.y*3.14159)*uRain*.55,0.); }`;

/* ── Свечение и вывод ── */
const FS_DOWN = H + `in vec2 uv; out vec4 o; uniform sampler2D uTex; uniform vec2 uPx; uniform float uFirst; vec3 s(vec2 d){ return texture(uTex,uv+d*uPx).rgb; } float k(vec3 c){ return uFirst>.5?1./(1.+max(c.r,max(c.g,c.b))*.35):1.; }
void main(){ vec3 a=(s(vec2(-1,-1))+s(vec2(1,-1))+s(vec2(-1,1))+s(vec2(1,1)))*.25,b=(s(vec2(-2,-2))+s(vec2(0,-2))+s(vec2(-2,0))+s(vec2(0)))*.25,c=(s(vec2(2,-2))+s(vec2(0,-2))+s(vec2(2,0))+s(vec2(0)))*.25,d=(s(vec2(-2,2))+s(vec2(0,2))+s(vec2(-2,0))+s(vec2(0)))*.25,e=(s(vec2(2,2))+s(vec2(0,2))+s(vec2(2,0))+s(vec2(0)))*.25; float wa=.5*k(a),wb=.125*k(b),wc=.125*k(c),wd=.125*k(d),we=.125*k(e); o=vec4((a*wa+b*wb+c*wc+d*wd+e*we)/(wa+wb+wc+wd+we),1.); }`;
const FS_UP = H + `in vec2 uv; out vec4 o; uniform sampler2D uTex; uniform vec2 uPx; uniform float uGain; void main(){ vec3 c=vec3(0); for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++)c+=texture(uTex,uv+vec2(x,y)*uPx).rgb*float((2-abs(x))*(2-abs(y))); o=vec4(c/16.*uGain,1.); }`;
const FS_STREAK = H + `in vec2 uv; out vec4 o; uniform sampler2D uTex; uniform float uPx; void main(){ vec3 c=vec3(0); float w=0.; for(int i=-14;i<=14;i++){ float f=float(i),k=exp(-abs(f)*.17); vec3 s=max(texture(uTex,uv+vec2(f*uPx*2.6,0.)).rgb-1.6,0.); c+=min(s,vec3(9.))*k; w+=k; } o=vec4(c/w,1.); }`;
const FS_POST = H + LIB + `
in vec2 uv; out vec4 o; uniform sampler2D uTex,uBloom,uStreak; uniform vec2 uRes; uniform float uExp,uFr,uHurt,uFade,uGray;
vec3 agx(vec3 v){ v=mat3(.842479062253094,.0423282422610123,.0423756549057051,.0784335999999992,.878468636469772,.0784336,.0792237451477643,.0791661274605434,.879142973793104)*v; v=(clamp(log2(max(v,1e-10)),-12.47393,4.026069)+12.47393)/16.5; vec3 x2=v*v,x4=x2*x2; v=15.5*x4*x2-40.14*x4*v+31.96*x4-6.868*x2*v+.4298*x2+.1191*v-.00232; v=pow(max(v,0.),vec3(1.46)); float l=dot(v,vec3(.2126,.7152,.0722)); v=l+mix(1.24,.25,uGray)*(v-l); return mat3(1.19687900512017,-.0528968517574562,-.0529716355144438,-.0980208811401368,1.15190312990417,-.0980434501171241,-.0990297440797205,-.0989611768448433,1.15107367264116)*v; }
void main(){
  vec2 as=vec2(uRes.x/uRes.y,1.),d=(uv-.5)*as; float r=length(d); vec2 ca=d*r*(.0022+uHurt*.012); vec2 px=1./vec2(textureSize(uTex,0));
  vec3 c=vec3(texture(uTex,uv+ca).r,texture(uTex,uv).g,texture(uTex,uv-ca).b), n=(texture(uTex,uv+vec2(px.x,0)).rgb+texture(uTex,uv-vec2(px.x,0)).rgb+texture(uTex,uv+vec2(0,px.y)).rgb+texture(uTex,uv-vec2(0,px.y)).rgb)*.25; c=max(c+(c-n)*.30,0.);
  c+=texture(uBloom,uv).rgb*.046+texture(uStreak,uv).rgb*vec3(.60,.75,1.)*.07; c*=uExp*(1.-.42*smoothstep(.38,1.12,r)); c=mix(c,vec3(dot(c,vec3(.3)))*vec3(1.6,.32,.20),uHurt*smoothstep(.2,.95,r)*.8); c=agx(c*uFade);
  c+=(h21(gl_FragCoord.xy+fract(uFr*.618)*311.)-.5)*(.034*(1.-c)+.005); o=vec4(clamp(c,0.,1.),1.);
}`;
const FS_GHOST = H + LIB + `in vec3 vP,vN,vL,vLV; in float vA; flat in vec4 vC; flat in int vM; out vec4 o; uniform sampler2D uDepth; uniform vec2 uRes; uniform float uT; const float NEAR=.35,FAR=1400.; uniform vec3 uCZ;
void main(){ float z=texture(uDepth,gl_FragCoord.xy/uRes).r; if(dot(vP,-uCZ)>NEAR*FAR/(FAR-z*(FAR-NEAR)))discard; float f=1.-abs(dot(normalize(vN),normalize(vP))); f*=f; float s=.6+.4*sin(vL.y*90.-uT*9.); o=vec4(vC.rgb*(.03+.85*f)*s*smoothstep(3.,9.,length(vP)),0.); }`;

ND.glsl = { H, LIB, DEPTH };
ND.shaders = { FULL, VS_STRIP, FS_STRIP, VS_BOX, FS_BOX, VS_PROP, FS_PROP, VS_LEAF, FS_LEAF, FS_BASE, VS_LIGHT, FS_LIGHT, FS_SSR, FS_TAA, FS_BLUR, FS_TILE, VS_HIDE, VS_RAIN, FS_RAIN, FS_DOWN, FS_UP, FS_STREAK, FS_POST, FS_GHOST };
})();
