'use strict';
// Шейдеры салона, стёкол и бликов объектива.
(() => {
const ND = globalThis.ND, G = ND.models.geo, W = G.WS, f = v => { const s = String(+v.toFixed(5)); return /[.e]/.test(s) ? s : s + '.'; }, v3 = a => `vec3(${a.map(f).join(',')})`;
const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; precision highp sampler2DArray; precision highp sampler2DArrayShadow;
#define sat(x) clamp(x,0.,1.)
float h11(float p){ p=fract(p*.1031); p*=p+33.33; p*=p+p; return fract(p); }
float h21(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
vec2 h22(vec2 p){ vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q+=dot(q,q.yzx+33.33); return fract((q.xx+q.yz)*q.zy); }
float ign(vec2 p,float k){ p+=5.588238*k; return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
`;
// Проёмы стёкол: отрицательно внутри. Формулы совпадают с tools/cabin.cjs
const WIN = `
const vec3 WP=${v3(W.P)},WS=${v3(W.S)},WN=${v3(W.N)};
float smx(float a,float b,float k){ float h=max(k-abs(a-b),0.)/k; return max(a,b)+h*h*k*.25; }
float ap(float u,float v){ return smx(smx((abs(u)-(.735-.1523*v))*.989,v-(.560+.034*(1.-u*u/.4096)),.13),.012-v,.06); }
float sap(float u,float v){ return smx(smx(smx(smx((u+.885)*-.7387+v*.6741,-.778-u,.05),v-.398,.10),.004-v,.02),u-.36,.10); }
uniform vec3 uE[4]; // яркость за лобовым, левым, правым и задним стеклом
vec3 windows(vec3 P,vec3 R,float ro){
  vec3 c=vec3(0); float b=.012+ro*.24,dn=dot(WN,R);
  if(dn<-.01){ float t=dot(WN,WP-P)/dn; if(t>0.){ vec3 h=P+R*t; float v=dot(h-WP,WS); c+=uE[0]*smoothstep(b,-b,ap(h.x-.36,v))*(.45+1.1*sat(1.-v*1.5)); } }
  if(abs(R.x)>.02){ float t=((R.x<0.?-.41:1.13)-P.x)/R.x; if(t>0.){ vec3 h=P+R*t; c+=(R.x<0.?uE[1]:uE[2])*smoothstep(b,-b,sap(h.z,(h.y+.19)*1.0135)); } }
  if(R.z>.05){ float t=(1.35-P.z)/R.z; vec3 h=P+R*t; c+=uE[3]*smoothstep(b,-b,max(abs(h.x-.36)-.55,max(h.y-.22,-.10-h.y))); } return c;
}`;

const VS_CAB = `#version 300 es
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in float aM; layout(location=3) in float aA; layout(location=4) in vec4 aV;
uniform mat4 uVP,uM; uniform mat3 uNM; uniform vec3 uLo,uSz; out vec3 vP,vN,vL,vLN; out float vA; out vec4 vV; flat out int vM;
void main(){ vL=uLo+uSz*aP; vec4 p=uM*vec4(vL,1.); vP=p.xyz; vLN=aN; vN=uNM*aN; vA=aA; vV=aV; vM=int(aM+.5); gl_Position=uVP*p; }`;
const FS_DEPTH = `#version 300 es
precision mediump float; void main(){}`;

const FS_CAB = HEAD + WIN + `
in vec3 vP,vN,vL,vLN; in float vA; in vec4 vV; flat in int vM; out vec4 o;
uniform sampler2DArray uDet; uniform sampler2DArrayShadow uSM; uniform sampler2D uNoise,uSoft; uniform mat4 uSV[3],uScr; uniform mat3 uNM;
uniform vec4 uLP[3]; uniform vec3 uLC[3],uEye,uDash,uRadio,uPaint,uStitch; uniform float uClassic,uKind,uStudio,uOut,uT,uWet;
const vec2 PD[12]=vec2[](vec2(-.326,-.406),vec2(-.840,-.074),vec2(-.696,.457),vec2(-.203,.621),vec2(.962,-.195),vec2(.473,-.480),vec2(.519,.767),vec2(.185,-.893),vec2(.507,.064),vec2(.896,.412),vec2(-.322,-.933),vec2(-.050,.080));
vec4 tri(int l,float s,vec3 n){ // наклон и высота фактуры с трёх сторон
  vec3 w=pow(abs(n),vec3(5.)); w/=w.x+w.y+w.z; vec4 a=texture(uDet,vec3(vL.zy*s,l)),b=texture(uDet,vec3(vL.xz*s,l)),c=texture(uDet,vec3(vL.xy*s,l));
  return vec4(vec3(0.,a.g-.5,a.r-.5)*w.x+vec3(b.r-.5,0.,b.g-.5)*w.y+vec3(c.r-.5,c.g-.5,0.)*w.z,a.b*w.x+b.b*w.y+c.b*w.z);
}
float shadow(int i,vec3 P,vec3 N,float nl){
  vec4 q=uSV[i]*vec4(P+N*(.0035+.006*(1.-nl)),1.); vec3 s=q.xyz/q.w*.5+.5; if(any(lessThan(s.xy,vec2(.004)))||any(greaterThan(s.xy,vec2(.996))))return 0.;
  float a=6.2831853*ign(gl_FragCoord.xy,0.),c=cos(a),k=sin(a),r=0.; mat2 m=mat2(c,-k,k,c); for(int j=0;j<12;j++)r+=texture(uSM,vec4(s.xy+m*PD[j]*.0068,float(i),s.z-.0009)); return r/12.;
}
vec3 lit(vec3 N,vec3 V,vec3 L,vec3 alb,float rough,vec3 F0,float spec,float wrap){
  float nl=dot(N,L); float dif=sat((nl+wrap)/(1.+wrap)); if(dif<=0.)return vec3(0); vec3 H=normalize(V+L); float nh=sat(dot(N,H)),nv=max(dot(N,V),.04),vh=sat(dot(V,H)),a=max(rough*rough,.02),a2=a*a; nl=max(nl,0.);
  float d=nh*nh*(a2-1.)+1.,D=a2/(3.14159*d*d),k=a*.5,Gv=1./((nv*(1.-k)+k)*(nl*(1.-k)+k)*4.); vec3 F=F0+(1.-F0)*pow(1.-vh,5.); return alb*.3183*dif+min(D*Gv,30.)*F*spec*nl;
}
void main(){
  vec3 V=normalize(uEye-vP),nl=normalize(vLN),alb,F0=vec3(.04),em=vec3(0); float rough=.5,spec=1.,k=0.,sc=20.,wrap=0.,sheen=0.,cav=.35; int l=1,m=vM; vec4 g=texture(uNoise,(abs(nl.y)>.6?vL.xz:abs(nl.x)>.6?vL.zy:vL.xy)*1.7);
  if(m==0){ alb=vec3(.0215,.0210,.0215); rough=.56; l=0; sc=14.; k=.62; cav=.45; }
  else if(m==1){ alb=vec3(.0165,.0165,.0172); rough=.50; sc=24.; k=.42; cav=.25; }
  else if(m==2){ alb=vec3(.0085,.0085,.0090); rough=.20+.14*g.r; k=.03; }
  else if(m==3){ alb=vec3(.0130,.0122,.0118); rough=.36+.10*g.g; l=0; sc=20.; k=.46; cav=.4; }
  else if(m==4){ alb=vec3(.0300,.0235,.0190)*(.70+.6*g.r); rough=.60+.10*g.g; spec=.55; l=0; sc=24.; k=1.05; cav=.6; wrap=.10; sheen=.15; }
  else if(m==5){ alb=vec3(.0200,.0220,.0220); rough=.92; spec=.4; l=3; sc=26.; k=1.5; cav=.75; wrap=.25; sheen=.35; }
  else if(m==6){ alb=vec3(.0150,.0205,.0205)*(.8+.4*g.r); rough=.47+.12*g.g; l=2; sc=44.; k=.55; cav=.35; sheen=.55; wrap=.12; }
  else if(m==7){ alb=vec3(.0620,.0590,.0540)*(.8+.4*g.r); rough=.95; spec=.25; l=2; sc=30.; k=.9; cav=.5; wrap=.2; sheen=.2; }
  else if(m==8){ alb=vec3(.0330,.0325,.0325); rough=.62; sc=22.; k=.5; }
  else if(m==9){ alb=vec3(.0070); rough=.66; spec=.7; k=.10; }
  else if(m==10){ alb=vec3(0.); F0=vec3(.50,.51,.53)*(.8+.3*g.r); rough=.30; k=.05; }
  else if(m==11){ alb=uPaint*.075; rough=.10; }
  else if(m==12){ alb=vec3(.070,.260,.160)*(.8+.4*g.r); rough=.78; spec=.5; k=.2; wrap=.3; }
  else if(m==13){ alb=vec3(.360,.088,.044); rough=.75; k=.3; sc=60.; }
  else if(m==14){ alb=vec3(.20,.19,.17); rough=.25; }
  else { alb=vec3(.0125,.0160,.0235)*(.7+.6*g.r); rough=.88; spec=.4; l=2; sc=36.; k=.8; cav=.6; wrap=.15; sheen=.2; }

  if(uClassic>.5&&uKind>.5&&uKind<1.5&&m==3){ // оплётка: шов внутри обода, стежки через край
    float r=length(vL.xy); if(r>.150){ float ps=atan(vL.z,r-${f(G.rim)})-2.30,w=(ps<-3.14159?ps+6.28318:ps)*.0157,s=atan(vL.y,vL.x)*${f(G.rim)}/.0062; float y=abs(fract(s+abs(w)*105.)-.5)*.0062; float th=smoothstep(.00075,.00035,y)*smoothstep(.0040,.0034,abs(w)); alb=mix(alb*(1.-.75*smoothstep(.0011,.0003,abs(w))),vec3(.30,.33,.29),th); rough=mix(rough,.8,th); k*=1.-th; }
    else if(abs(vL.x)>.05&&r<.158){ float y=abs(vL.y+.006),h=mix(.0270,.0125,smoothstep(.05,.155,abs(vL.x)))-.0042; if(vL.z>-.03&&abs(vL.y)<.05){ float th=smoothstep(.0007,.0003,abs(y-h))*step(.24,fract(vL.x/.0060)); alb=mix(alb,vec3(.26,.29,.25),th*.8); } }
  } else if(uClassic<.5&&uKind>.5&&uKind<1.5){
    float r=length(vL.xy),ax=abs(vL.x);
    if(m==18){ // эмалевые сектора под лаком
      alb=r>.0145?vec3(.005):vL.x*vL.y<0.?vec3(.012,.22,.63):vec3(.86,.87,.84);
      rough=.17; spec=1.; k=0.; cav=0.; wrap=0.; sheen=0.;
    }
    if(m==3||m==16||m==17){
      float a=atan(vL.y,vL.x),ps=atan(vL.z,r-${f(G.rim)});
      if(m!=3){ alb=vec3(.018,.016,.015); rough=.44; spec=1.; l=0; k=.48; sc=21.; cav=.4; wrap=0.; sheen=0.; }
      if(m==16&&abs(vL.y)>.114&&r>.158){ // лакированное дерево над и под хватом
        float vein=sin(1550.*r+5.*sin(17.*a)+g.r*9.);
        alb=mix(vec3(.07,.016,.006),vec3(.39,.124,.035),.35+.23*vein+.36*g.g);
        rough=.19; spec=1.4; k=.035; cav=0.;
        if(abs(vL.y)<.117)alb=vec3(.01);
      }else if(r>.150&&!(m==17&&vL.y<-.148)){
        float w=(ps-2.30< -3.14159?ps+3.98318:ps-2.30)*.0157;
        float s=a*${f(G.rim)}/.0062,y=abs(fract(s+abs(w)*105.)-.5)*.0062;
        float th=(1.-smoothstep(.00035,.00094,y))*(1.-smoothstep(.0034,.004,abs(w)));
        alb=mix(alb*(.25+.75*smoothstep(.0003,.0011,abs(w))),uStitch*.57,th);
        rough=mix(rough,.8,th); k*=1.-th;
        if(m==17&&ax>.123){ // перфорация на боковых хватах
          vec2 uv=vec2(a*.1835,ps*.0167)/.0047; uv.x+=.5*floor(uv.y);
          float hole=1.-smoothstep(.12,.27,length(fract(uv)-.5));
          alb*=1.-.9*hole; spec*=1.-hole;
        }
        if(vL.y>.15&&ax<.009){ // метка прямого положения на спортивном ободе
          alb=m==17?vec3(.72,.014,.009):vL.x<-.003?vec3(.034,.36,.66):vL.x<.003?vec3(.02,.065,.30):vec3(.72,.018,.015);
          rough=.52; k=.2;
        }
      }else if(m!=16&&ax>.05&&abs(vL.y)<.05&&vL.z>-.03){
        float y=abs(vL.y+.006),h=mix(.027,.0125,smoothstep(.05,.155,ax))-.0042;
        float th=(1.-smoothstep(.0003,.0008,abs(y-h)))*step(.24,fract(vL.x/.006));
        alb=mix(alb,uStitch*.45,th);
      }
    }
  }
  if(uKind<.5&&m==0){ // двойная прошивка вдоль торпедо
    float w=(vL.x-.36)/.8; w*=w; float q=vL.z+.664-.036*w*w; if(vL.y>-.185&&abs(q)<.011&&vL.z<-.55){ float th=smoothstep(.0008,.0003,abs(abs(q)-.0062))*smoothstep(.12,.22,fract(vL.x/.0072))*smoothstep(.88,.78,fract(vL.x/.0072)); alb=mix(alb,uStitch*.30,th); k*=1.-th; rough=mix(rough,.8,th); }
    float sd=length(vec2(vL.z+.56,vL.y+.655)); if(sd<.072&&vL.y<-.55){ vec2 c=fract(vec2(vL.z,vL.y)/.0058)-.5; float h=smoothstep(.34,.26,length(c))*smoothstep(.072,.069,sd); alb*=1.-.92*h; spec*=1.-h; }
  }
  if(m==6){ float rip=max(smoothstep(.06,.02,abs(fract(vL.z/.0085)-.5)),smoothstep(.10,.04,abs(fract(atan(vL.y,vL.x)*7.)-.5))); alb*=1.+.22*rip; }

  vec4 d=k>0.?tri(l,sc,nl):vec4(0.,0.,0.,1.); vec3 N=normalize(uNM*normalize(nl+d.xyz*k)); alb*=mix(1.-cav,1.,d.w); rough=sat(rough+(1.-d.w)*.12*step(.05,k));
  if(m==11){ // мокрый лак
    vec2 q=vL.xz/.013,i=floor(q),e=fract(q)-.5; vec2 h=h22(i+floor(uT*.21+h21(i)*9.)*3.1); float R0=.10+.30*h.y*h.y; vec2 b=e-(h-.5)*.5; float r=length(b); if(r<R0&&uWet>.05){ N=normalize(N+vec3(b.x,0.,b.y)/R0*.75); } }
  float nv=sat(dot(N,V)),vis=sat((vV.x+vV.y+vV.z+vV.w)*2.4);
  vec3 amb=vV.x*uE[0]+vV.y*uE[1]+vV.z*uE[2]+vV.w*uE[3],Fr=F0+(max(vec3(1.-rough),F0)-F0)*pow(1.-nv,5.); if(uOut>.5)amb=uE[0]*(.5+.5*N.y)+(uE[1]+uE[2])*.25;
  vec3 c=alb*amb*vA*(1.+sheen*pow(1.-nv,2.)*2.),R=reflect(-V,N);
  if(uClassic<.5&&uKind>.5&&uKind<1.5){ // рассеянный свет от потолка и сиденья на лицевой стороне руля
    vec3 bounce=min(uE[0],vec3(1.2))*.14+uE[3]*.28+uDash*.036;
    float fromAbove=.38+.62*sat(dot(N,vec3(-.38,.68,.62)));
    c+=bounce*fromAbove*vA*(alb+F0*(m==10?1.6:.34));
  }
  if(uOut>.5){ vec4 q=uScr*vec4(R,0.); vec2 s=q.xy/max(q.w,1e-4)*.5+.5; float in1=q.w>0.?smoothstep(-.02,.06,s.x)*smoothstep(1.02,.94,s.x)*smoothstep(-.02,.06,s.y)*smoothstep(1.02,.90,s.y):0.; c+=Fr*spec*mix(uE[0]*.6,textureLod(uSoft,clamp(s,.01,.99),0.).rgb,in1)*(1.-rough*.7)*vA; }
  else c+=windows(vP,R,rough)*Fr*spec*vis*vA*(1.-rough*.45);
  for(int i=0;i<3;i++){ if(uLP[i].w<=0.)continue; vec3 L=uLP[i].xyz-vP; float d2=dot(L,L); L/=sqrt(d2); float nl2=dot(normalize(vN),L); if(nl2<-wrap)continue; float s=uOut>.5?1.:shadow(i,vP,normalize(vN),sat(nl2)); if(s>0.)c+=uLC[i]/d2*s*lit(N,V,L,alb,max(rough,.16),F0,spec,wrap)*mix(vA,1.,.45); }
  if(uOut<.5){ // свечение приборов и магнитолы
    vec3 L=vec3(0.,-.2185,-.685)-vP; float d2=dot(L,L); L/=sqrt(d2); float a=sat(dot(-L,vec3(0.,.15,.989))); c+=uDash*.0040*a/(d2+.0030)*vA*lit(N,V,L,alb,rough,F0,spec,.2);
    L=vec3(.362,-.266,-.560)-vP; d2=dot(L,L); L/=sqrt(d2); a=sat(dot(-L,vec3(-.196,.169,.966))); c+=uRadio*.0020*a/(d2+.0025)*vA*lit(N,V,L,alb,rough,F0,spec,.2); }
  if(uStudio>.5){ vec3 K=normalize(vec3(-.45,.75,.55)); c=(alb*3.+.02)*(.35+.45*N.y+.7*sat(dot(N,K)))*vA+Fr*.5*pow(sat(dot(reflect(-V,N),K)),mix(80.,6.,rough))*vA+windows(vP,R,rough)*0.; }
  o=vec4(c+em,1.);
}`;

const VS_PANEL = `#version 300 es
uniform mat4 uVP,uM; uniform vec2 uSize; out vec2 vQ; out vec3 vP; void main(){ vec2 q=vec2(gl_VertexID&1,gl_VertexID>>1); vQ=q; vec4 p=uM*vec4((q-.5)*uSize,0.,1.); vP=p.xyz; gl_Position=uVP*p; }`;
const FS_PANEL = HEAD + WIN + `
in vec2 vQ; in vec3 vP; out vec4 o; uniform sampler2D uTex,uLampT; uniform int uMode; uniform vec4 uVal,uCrop,uUV; uniform vec2 uSize; uniform vec3 uEye; uniform mat4 uM; uniform float uGain,uLamp[8],uDim,uT,uRound,uBeads;
uniform vec3 uCluster[5]; // координаты и радиусы из cabin.js, затем RGB стрелок
void hand(inout vec3 c,vec2 p,float a,float L,float w){ // стрелка с тенью и колпачком
  vec2 d=vec2(sin(a),cos(a)); float t=dot(p,d),s=dot(p,vec2(d.y,-d.x)),e=.00022; vec2 q=p-vec2(.0011,-.0014); float t2=dot(q,d),s2=abs(dot(q,vec2(d.y,-d.x))); c*=1.-.55*smoothstep(w*1.6,w*.4,s2)*step(-.010,t2)*step(t2,L);
  float W=mix(w,w*.42,sat(t/L)),b=smoothstep(W+e,W-e,abs(s))*smoothstep(-.0105,-.0100,t)*smoothstep(L+e,L-e,t); c=mix(c,vec3(1.,.13,.035)*(1.25+.5*smoothstep(W,0.,abs(s))),b); c+=vec3(1.,.13,.035)*.10*exp(-abs(s)*900.)*step(0.,t)*step(t,L); }
void cap(inout vec3 c,vec2 p,float r){ float l=length(p); c=mix(c,vec3(.0045)+vec3(.02)*smoothstep(r*.8,r,l)*sat(p.y/r),smoothstep(r+.0002,r-.0002,l)); }
void instrument(inout vec3 c,vec2 p,float a,float r,vec3 view){
  float radius=length(p);
  if(radius>r+.003)return;
  // Стрелки вынесены над циферблатом на 3 мм, стекло с фаской лежит перед ними.
  float edge=radius-r,bevel=1.-smoothstep(.0006,.0018,abs(edge));
  vec2 radial=p/max(radius,.00001);
  float light=sat(dot(radial,vec2(-.42,.91))*clamp(edge/.0006,-1.,1.));
  c=mix(c,vec3(.012,.014,.017)+vec3(.25,.24,.23)*light*light,bevel);
  p+=view.xy*(.003/max(view.z,.45));
  vec2 d=vec2(sin(a),cos(a)),n=vec2(d.y,-d.x);
  float t=dot(p,d),s=dot(p,n),w=max(.00085,.027*r),L=.855*r,e=.00033;
  vec2 q=p-vec2(.0011,-.0014);
  c*=1.-.55*(1.-smoothstep(w*.4,w*1.6,abs(dot(q,n))))*step(-r*.22,dot(q,d))*step(dot(q,d),L);
  float W=mix(w,w*.48,sat(t/L)),mask=(1.-smoothstep(W-e,W+e,abs(s)))*smoothstep(-.23*r,-.21*r,t)*(1.-smoothstep(L-e,L+e,t));
  c=mix(c,uCluster[4]*(1.6-.4*smoothstep(0.,W,abs(s))),mask);
  c+=uCluster[4]*.13*exp(-abs(s)*780.)*step(0.,t)*step(t,L);
  float cap=.145*r,l=length(p);
  c=mix(c,vec3(.005)+vec3(.08)*smoothstep(cap*.68,cap,l)*sat(p.y/cap),1.-smoothstep(cap-e,cap+e,l));
}
void main(){
  vec3 V=normalize(uEye-vP),N=normalize(uM[2].xyz); vec2 t=mix(uUV.xy,uUV.zw,vec2(vQ.x,1.-vQ.y)),p=(vQ-.5)*uSize;
  if(uMode==5){
    vec3 c=texture(uTex,t).rgb; c=c*c*1.15;
    hand(c,p-vec2(-.066,.002),uVal.x,.0455,.00115); hand(c,p-vec2(.066,.002),uVal.y,.0455,.00115); hand(c,p-vec2(-.151,-.012),uVal.z,.0205,.00075); hand(c,p-vec2(.151,-.012),uVal.w,.0205,.00075);
    cap(c,p-vec2(-.066,.002),.0088); cap(c,p-vec2(.066,.002),.0088); cap(c,p-vec2(-.151,-.012),.0044); cap(c,p-vec2(.151,-.012),.0044);
    vec2 q=vec2((p.x+.0820)/.0205,(p.y+.0755)/.0110); if(q.x>0.&&q.x<8.&&q.y>0.&&q.y<1.){ int i=int(q.x); vec3 k=texture(uLampT,vec2(q.x/8.,1.-q.y)).rgb; c+=k*k*(.010+2.4*uLamp[i]); }
    c*=uDim; o=vec4(c*uGain+windows(vP,reflect(-V,N),.05)*.045,1.);
  } else if(uMode==0){
    vec3 c=texture(uTex,t).rgb; c=c*c*1.15;
    vec3 view=V*mat3(uM);
    for(int i=0;i<4;i++)instrument(c,p-uCluster[i].xy,uVal[i],uCluster[i].z,view);
    // Две группы ламп по сторонам от ступицы. Порядок как в LAMPS.
    vec2 q=vec2((p.x-(p.x<0.?-.142:.074))/.017,(p.y+.065)/.011);
    if(q.x>0.&&q.x<4.&&q.y>0.&&q.y<1.){ if(p.x>0.)q.x+=4.; int i=int(q.x); vec3 k=texture(uLampT,vec2(q.x/8.,1.-q.y)).rgb; c+=k*k*(.010+2.4*uLamp[i]); }
    c*=uDim; o=vec4(c*uGain+windows(vP,reflect(-V,N),.05)*.045,1.);
  } else if(uMode==1){ vec3 c=texture(uTex,t).rgb; o=vec4(c*c*uGain*uDim+windows(vP,reflect(-V,N),.05)*.05,1.); }
  else if(uMode==3){ vec3 c=texture(uTex,t).rgb; o=vec4(c*c*uGain*uDim,0.); }
  else if(uMode==4){ vec2 q=abs(p)-uCrop.xy+uCrop.z; float d=length(max(q,0.))+min(max(q.x,q.y),0.)-uCrop.z,a=uCrop.w>.5?smoothstep(.0009,.0001,abs(d+.0005)):smoothstep(.0007,-.0009,d)+.35*exp(-max(d,0.)*900.); o=vec4(uVal.rgb*a*uVal.a,0.); } // подсветка кнопки: рамка или заливка
  else { // зеркало: выпуклый край, капли на наружных
    vec2 h=uSize*.5,a=abs(p)-h+uRound; float d=length(max(a,0.))+min(max(a.x,a.y),0.)-uRound; if(d>0.)discard; vec2 q=vQ; float e=smoothstep(-.006,0.,d); q+=(q-.5)*e*.12; vec3 dr=vec3(0);
    if(uBeads>.05){ for(int l=0;l<2;l++){ float cs=l==0?.0088:.0046; vec2 g=p/cs+float(l)*13.7,i=floor(g),f=fract(g)-.5,r=h22(i+floor(uT*.09+h21(i)*7.)*5.3); if(h21(i*1.7+3.)<.62*uBeads){ float R=.14+.30*r.y*r.y; vec2 b=f-(r-.5)*(1.-2.*R)*.9; b.y*=.82; float L=length(b); if(L<R){ dr=vec3(b/R,smoothstep(1.,.75,L/R)); break; } } } }
    q-=dr.xy*dr.z*vec2(.30,.55); vec3 c=texture(uTex,mix(uCrop.xy,uCrop.zw,clamp(vec2(1.-q.x,q.y),.002,.998))).rgb; c*=mix(vec3(.66,.74,.80),vec3(1.05)*(1.2-.7*dot(dr.xy,dr.xy)),dr.z); o=vec4(c*(1.-.7*e)+.0012,1.); }
}`;

const FS_GLASS = HEAD + WIN + `
in vec2 uv; out vec4 o; uniform sampler2D uW,uSoft,uNoise; uniform vec2 uTan,uWipe,uAsp; uniform vec3 uHX,uHY,uHZ,uHO; uniform float uT,uDamp,uSpd,uCrack,uCold,uFrost; uniform vec2 uSplash; uniform vec3 uLit;
// Секунды с последнего прохода щётки
float wiped(vec2 g,vec2 pv){
  vec2 d=g-pv; float r=length(d); if(r<${f(G.wiper.r[0])}||r>${f(G.wiper.r[1])}||d.y<0.)return 99.; float u=(atan(d.y,-d.x)-.05)/1.73; if(u<0.||u>1.)return 99.;
  float Tm=1.15,t1=Tm*acos(1.-2.*u)/6.2831853,t2=Tm-t1,t=uWipe.x*uWipe.y; return min(mod(t-t1,uWipe.y),mod(t-t2,uWipe.y));
}
vec3 beads(vec2 g,float cell,float age,float seed){ // xy наклон, z маска
  vec2 q=g/cell,i=floor(q),e=fract(q)-.5,h=h22(i+seed); float k=h21(i*1.3+seed+floor(uT*.11+h.x*9.)*7.),born=k*6.5,grow=smoothstep(born,born+.6,age); if(k>.34+.42*uDamp*step(50.,age)+.22*uDamp)return vec3(0);
  float r=(.09+.27*h.y*h.y*h.y)*grow; vec2 d=e-(h-.5)*(1.-2.*r)*.92; d*=1.+.22*(h22(i+seed*3.)-.5); d.y*=.88; float l=length(d); if(l>r||r<.02)return vec3(0); return vec3(d/r,smoothstep(1.,.72,l/r));
}
vec3 runs(vec2 g,float age,float up){ float w=.034; float c=floor(g.x/w),h=h11(c*3.1+7.); if(h>.5)return vec3(0); float v=(.04+.14*h11(c+2.))*(.5+min(uSpd,45.)*.035),y=fract(-g.y*up*.9+uT*v+h*13.),x=fract(g.x/w)-.5-(h11(c+9.)-.5)*.5-sin(g.y*41.+c)*.05-sin(g.y*97.+c*2.)*.02;
  vec2 d=vec2(x,(y-.955)*1.1/w*.9); float r=.13,l=length(d); if(l<r)return vec3(d/r*vec2(1,-up),smoothstep(1.,.7,l/r)*step(.4,age)); float tr=smoothstep(.042,.012,abs(x))*step(y,.955)*smoothstep(.5,.955,y); return vec3(x*10.*tr*.6,0.,tr*.42*step(.4,age)); }
// Хлопок прилип к стеклу, подтаял и исчез; щётка снимает его раньше
float stuck(vec2 g,float cell,float age,float seed){ vec2 q=g/cell,i=floor(q),e=fract(q)-.5; float per=3.4,ph=h21(i*1.7+seed)*per,tt=mod(uT+ph,per); vec2 h=h22(i+floor((uT+ph)/per)*3.7+seed); if(h21(h*91.+i)>uCold*.62||age<tt)return 0.; float life=1.-smoothstep(.9,per*.95,tt),r=(.13+.27*h.x*h.x)*(.45+.55*life); vec2 d=e-(h-.5)*.5; float a=atan(d.y,d.x); return smoothstep(r,r*.40,length(d)*(1.+.20*sin(a*6.+h.y*9.)+.12*sin(a*11.+h.x*20.)))*life; }
void main(){
  vec2 q=(uv*2.-1.)*uTan; vec3 d=uHX*q.x+uHY*q.y-uHZ,O=uHO,base=texture(uW,uv).rgb,soft=textureLod(uSoft,uv,0.).rgb; float t=dot(WN,WP-O)/dot(WN,d),age=99.,fd=1.; vec3 h=O+d*t; float u=h.x-.36,v=dot(h-WP,WS); bool front=t>0.&&ap(u,v)<.05; vec2 g; float up=uSpd>17.?1.:-1.;
  if(front){ fd=ap(u,v); g=vec2(h.x,v); age=min(wiped(g,vec2(${f(G.wiper.x[0])},${f(G.wiper.v)})),wiped(g,vec2(${f(G.wiper.x[1])},${f(G.wiper.v)}))); }
  else { if(abs(d.x)<1e-5)d.x=1e-5; t=((d.x<0.?-.41:1.13)-O.x)/d.x; h=O+d*t; g=uSpd>9.?vec2(h.y+2.,h.z+3.):vec2(h.z+3.,h.y+2.); up=uSpd>9.?1.:-1.; age=9.; }
  vec2 off=vec2(0); float m=0.; vec4 n=texture(uNoise,g*2.3),n2=texture(uNoise,g*vec2(11.,3.)+.3); float dirt=sat(n.r*1.5-.45)*(.4+.6*n2.g);
  if(uDamp>.01){
    vec3 a=beads(g,.0165,age,3.),b=beads(g+.37,.0082,age,19.),c=beads(g+.71,.0044,age,41.),r=runs(g,age,up); a.z*=uDamp; b.z*=uDamp; c.z*=uDamp*.85; r.z*=uDamp;
    off=a.xy*a.z; m=a.z; if(b.z>m){ off=b.xy*b.z; m=b.z; } if(c.z>m){ off=c.xy*c.z*.8; m=c.z; } if(r.z>m){ off=r.xy*r.z; m=r.z; } if(!front&&uSpd>9.)off=off.yx;
  }
  float film=front&&age<9.?exp(-age*5.)*.5:0.; vec3 col=mix(base,soft,sat(.03+.08*uDamp*sat(age*.2)+film*(.35+.65*n2.r))); col+=soft*(.012+.050*dirt)*(front?1.:.6); // грязная плёнка ловит встречный свет
  if(m>0.){ vec2 s=uv-off*vec2(.050,.078)*uAsp; vec3 rf=textureLod(uSoft,clamp(s,.002,.998),0.).rgb; float rim=dot(off,off); col=mix(col,rf*(1.22-.80*rim)+soft*.06,m); }
  if(uCold>0.){ // мороз: хлопья, иней от краёв, снег после удара в вал
    vec3 lum=soft*.95+uLit; float s=max(stuck(g,.0125,age,7.),stuck(g+.41,.0068,age,23.)*.9); if(front||uSpd<9.)col=mix(col,lum*1.15,s*.80);
    float ed=front?-fd:min(min(g.x-2.-(-.19),.20-(g.x-2.)),min(g.y-3.+.80,.34-(g.y-3.))),cr=texture(uNoise,g*3.1).a*.6+texture(uNoise,g*9.7).g*.4,ice=uFrost*smoothstep(.15,.0,ed+(n.r-.5)*.16)*(front?smoothstep(.62,.0,v)*.75+.25:1.); col=mix(col,lum*(.75+.55*cr),sat(ice*(.35+.95*cr)));
    if(front&&uSplash.y>0.){ float since=uSplash.x,k=smoothstep(1.02-uSplash.y,1.25-uSplash.y,texture(uNoise,g*1.3+3.).r*.55+texture(uNoise,g*5.1).g*.45+.25*(1.-v*1.6)); k*=step(since,age)*exp(-since*.22); col=mix(col,lum*(.9+.3*n2.r),k*.94); } }
  if(uCrack>0.&&front){ // трещины от удара
    vec2 e=g-vec2(.10,.33); float an=atan(e.y,e.x),rr=length(e),ray=0.; for(int i=0;i<13;i++){ float fi=float(i),z=rr*26.,k=floor(z),bend=(mix(h11(k+fi*13.),h11(k+1.+fi*13.),fract(z))-.5)*.30/(1.+rr*9.),da=abs(sin((an-fi*.483-h11(fi+3.)*.34-bend)*.5)*2.)*rr; ray=max(ray,smoothstep(.0016,.0002,da)*step(rr,uCrack*(.10+.55*h11(fi*7.)))*(1.-.5*rr)); }
    float sec=(an+3.1416)*2.07,ks=floor(sec),j1=mix(h11(ks),h11(mod(ks+1.,13.)),fract(sec)),j2=mix(h11(ks+40.),h11(mod(ks+1.,13.)+40.),fract(sec)),ring=smoothstep(.0014,.0002,abs(rr-.030-.022*j1))*step(.25,uCrack)+smoothstep(.0014,.0002,abs(rr-.080-.045*j2))*step(.5,uCrack)*step(.25,h11(ks+9.)); col+=(soft*2.2+.006)*(ray+ring*.8); }
  float bd=front?sat((fd+.018)/.018)*smoothstep(.22,.48,v):0.; if(front&&fd>-.006)col*=smoothstep(.002,-.006,fd); if(bd>0.){ vec2 c=mat2(.707,-.707,.707,.707)*g/.0030; float r=.74*sqrt(bd),dot1=smoothstep(r+.10,r-.10,length(fract(c)-.5)*1.414); col*=1.-max(dot1,smoothstep(-.012,-.007,fd)); } // чёрная точечная кайма
  o=vec4(col,1.);
}`;

/* Лучи от фонарей: рисует не воздух, а объектив */
const VS_FLARE = `#version 300 es
precision highp float; precision highp sampler2D; layout(location=0) in vec4 iP; layout(location=1) in vec4 iC; uniform mat4 uVP; uniform sampler2D uDepth; uniform float uA; out vec2 q; out vec3 c;
void main(){
  vec4 p=uVP*vec4(iP.xyz,1.); vec2 s=p.xy/p.w*.5+.5; float vis=0.; if(p.w>1.&&s.x>-.05&&s.x<1.05&&s.y>-.05&&s.y<1.05)for(int i=0;i<9;i++){ vec2 e=s+vec2(float(i%3)-1.,float(i/3)-1.)*vec2(.0022/uA,.0022); float z=textureLod(uDepth,clamp(e,.001,.999),0.).r; vis+=490./(1400.-z*1399.65)>p.w-1.1?1.:0.; }
  vis/=9.; q=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.; c=iC.rgb*vis; gl_Position=vis>0.?vec4(p.xy/p.w+q*iP.w*vec2(1./uA,1.),0.,1.):vec4(2.,2.,2.,1.);
}`;
const FS_FLARE = HEAD + `in vec2 q; in vec3 c; out vec4 o; void main(){
  float r=length(q),e=sat(1.-r); float s=0.; for(int i=0;i<3;i++){ float a=.42+float(i)*1.0472; vec2 d=vec2(cos(a),sin(a)); float t=abs(dot(q,d)),w=abs(dot(q,vec2(-d.y,d.x))); s+=exp(-w*w*5200./(1.+t*2.))*exp(-t*(i==1?6.:7.5)); }
  float h=exp(-q.y*q.y*16000.)*exp(-abs(q.x)*2.6),g=exp(-r*r*70.)*.9+exp(-r*6.5)*.10; o=vec4(c*(g+s*.42+h*.34)*e*e,0.); }`;

Object.assign(ND.shaders, { VS_CAB, FS_DEPTH, FS_CAB, VS_PANEL, FS_PANEL, FS_GLASS, VS_FLARE, FS_FLARE });
})();
