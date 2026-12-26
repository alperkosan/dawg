/**
 * The window in GLSL: a place out of focus, one lamp for every note, mist on the glass and the glass itself.
 * Uniform names are the keys Scene.js hands over.
 */
/* eslint-disable */
const SHARED = `#version 300 es
precision highp float;
float dice(float n){return fract(sin(n*127.1)*43758.5453);}
float dice2(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(dice2(i),dice2(i+vec2(1,0)),f.x),mix(dice2(i+vec2(0,1)),dice2(i+vec2(1,1)),f.x),f.y);}
float cloud(vec2 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*noise(p);p=p*2.03+17.;a*=.5;}return s;}
`;
export const CORNERS = `#version 300 es
in vec2 p;out vec2 uv;void main(){uv=p*.5+.5;gl_Position=vec4(p,0,1);}`;
/** A lens out of focus: bright points become discs, not stains. Drawn once per photograph. */
export const LENS = `#version 300 es
precision highp float;in vec2 uv;out vec4 o;uniform sampler2D s;uniform float r,height;void main(){vec3 c=vec3(0);float w=0.;const int N=170;float lod=max(0.,log2(r*height*1.9/sqrt(float(N))));
  for(int i=0;i<N;i++){float k=(float(i)+.5)/float(N),a=float(i)*2.3999632,q=sqrt(k);vec2 d=vec2(cos(a),sin(a))*q*r*vec2(1./1.5,1.);vec3 t=textureLod(s,clamp(uv+d,.002,.998),lod).rgb;float l=dot(t,vec3(.3,.6,.1));t*=1.+5.*smoothstep(.35,.95,l);float g=(1.+9.*l*l)*(.8+.45*smoothstep(.75,1.,q));c+=t*g;w+=g;}o=vec4(c/w,1.);}`;
/** The place: the photograph as blurred as it is far, sharp where a bar is wiped. The lamps light its walls and its water. */
export const PLACE = SHARED + `
in vec2 uv;out vec4 o;uniform sampler2D f0,f1,f2,f3,f4,glow,mistMap;uniform vec2 size,crop,shift;uniform float t,blur_,exposure,horizon,small,dry;uniform int motion;
vec3 photo(vec2 i,float s){vec3 a;if(s<1.){vec3 k=texture(f0,i).rgb;a=mix(k*(1.+1.6*smoothstep(.5,1.,k.g)),texture(f1,i).rgb,s);}else if(s<2.)a=mix(texture(f1,i).rgb,texture(f2,i).rgb,s-1.);else if(s<3.)a=mix(texture(f2,i).rgb,texture(f3,i).rgb,s-2.);else a=mix(texture(f3,i).rgb,texture(f4,i).rgb,min(1.,s-3.));return a;}
void main(){
  vec2 i=(uv-.5)*crop+.5+shift;float te=small>0.?0.:texture(mistMap,uv).a;te=max(te,dry);
  float y=i.y,d=max(0.,horizon-y);
  if(motion==1&&y<horizon)i+=vec2((noise(vec2(i.x*26.,y*95.-t*.5))-.5)*.0042,(noise(vec2(i.x*14.+4.,y*70.+t*.35))-.5)*.0034)*smoothstep(0.,.1,d);
  if(motion==2)i+=(vec2(noise(vec2(i.x*5.-t*.05,y*5.-t*.22)),noise(vec2(i.x*5.+7.,y*5.-t*.25)))-.5)*.013*smoothstep(.12,.35,y)*smoothstep(.75,.5,y);
  if(motion==3)i.x+=.0055*sin(t*.55+i.x*7.+y*1.7)*smoothstep(1.,.2,y)*smoothstep(.14,.24,y);
  if(motion==4)i+=vec2(sin(t*.6+y*17.),cos(t*.5+i.x*13.))*.0021+(noise(vec2(i.x*9.+t*.1,y*9.-t*.12))-.5)*.004*smoothstep(.55,1.,y);
  if(motion==5&&y>horizon)i.x+=(noise(vec2(i.x*4.+t*.05,y*2.))-.5)*.012*smoothstep(horizon+.1,.8,y);
  if(motion==6)i.x+=.0016*sin(t*.9+i.x*40.+noise(i*30.)*5.)*smoothstep(.35,.1,y);
  i=clamp(i,.002,.998);float s=blur_*(1.-te);vec3 a=photo(i,s);float l=dot(a,vec3(.3,.6,.1));
  float yy=1.;if(motion==4)yy+=.22*(noise(vec2(uv.x*3.+t*.12,t*.15))-.5)*smoothstep(.2,.9,uv.y);if(motion==5&&y>horizon)yy+=.35*(noise(vec2(i.x*3.-t*.06,t*.13))-.5);
  if(motion==2)yy+=(.5*noise(vec2(t*2.1,3.))+.3*noise(vec2(t*5.3,8.))-.4)*.55*smoothstep(.2,.7,a.r)*step(y,.3);
  vec3 c=a*exposure*yy*.62;float tl=dot(c,vec3(.3,.6,.1));c*=1./(1.+tl*mix(1.6,.9,te));c*=1.+1.05*te;c*=mix(.42,1.,smoothstep(.02,.42,uv.y));
  vec3 light=texture(glow,uv).rgb;vec3 surface=mix(vec3(l),a,.75)/(l+.12);c+=light*surface*(.16+.5*smoothstep(.01,.2,l))*1.15;
  o=vec4(max(c,0.),1.);
}`;
/** Notes: every one of them is a lamp. Its echoes, its reflection and its run down the glass use the same program. */
export const LAMP_V = `#version 300 es
in vec2 p;in vec4 n;in vec4 e; // n: beat, height, length, strength   e: which echo, two dice, how much later
uniform vec2 size;uniform float beat,loop_,far,playing,beatSeconds,t,mirror,horizon,ana,nefesAl;uniform vec4 field;uniform vec3 ra,rb,rc;uniform float echoLevel,shake,trail,bars;out vec2 ek;uniform float wiped[32];
out vec2 q;out vec3 tint;out float power;out float focus;
float dice(float n){return fract(sin(n*127.1)*43758.5453);}
void main(){
  float tb=n.x+e.w,age=mod(beat-tb+loop_*8.,loop_)*beatSeconds;float held=n.z*beatSeconds;float hit=exp(-age*7.);
  float g=playing*(age<held?.42+.58*hit:.42*exp(-(age-held)*2.6))*smoothstep(0.,.012,age);
  float yk=e.x;float s=n.w;
  float still=yk>0.?0.:(.13+.16*s)*(1.-.35*playing);
  float kk=yk>0.?pow(echoLevel,yk)*.75:1.;
  float tt=1.-shake*.5*step(.72,dice(floor(t*13.)+e.y*9.));
  float tm=bars>0.?wiped[int(clamp(floor(mod(tb,loop_)/loop_*bars),0.,31.))]:0.;float uzk=mix(far,.03,tm);if(yk>0.)kk*=1.-tm;float r=mix(3.2+3.2*s,30.+34.*s,pow(uzk,1.15))*size.y/760.;r*=1.+.16*hit*playing*step(age,2.)+(yk>0.?-.18*yk:0.);focus=uzk;power=(still+g*(.5+1.1*s))*kk*(1.+.5*tm)*tt;
  float X=field.x+(tb<loop_?tb:tb-loop_)/loop_*(field.z-field.x);float Y=field.y+n.y*(field.w-field.y);
  X+=sin(t*.35+e.y*6.28)*.0012*(1.+2.*far);Y+=cos(t*.29+e.y*9.)*.0016;if(yk>0.)Y-=.012*yk;
  vec2 m=vec2(X,Y);float pay=mix(5.5,1.45,smoothstep(.05,.5,uzk));vec2 ol=vec2(r*pay);
  if(mirror>0.){float dy=Y-horizon;m.y=horizon-dy*.75;ol=vec2(r*pay*.62+3.,r*pay*2.6+size.y*.07);power*=.5*mirror*step(horizon-.02,Y);}
  if(trail>0.){float yk2=clamp(age*1.1,0.,1.);ol=vec2(max(2.,r*.34),(26.+120.*n.w)*yk2*size.y/760.);m.y-=ol.y/size.y;power=playing*(yk>0.?0.:1.)*s*exp(-age*.85)*smoothstep(0.,.25,age)*trail;}
  tint=e.z<.62?ra:e.z<.88?rb:rc;q=p*(mirror>0.||trail>0.?1.:pay);vec2 px=m*size+p*ol;ek=px/size;gl_Position=vec4(px/size*2.-1.,0,1);if(power<.004)gl_Position=vec4(2.,2.,0.,1.);
}`;
/** The shape of a lamp out of focus belongs to the place: discs, windows, hexagons, crystals. */
export const LAMP_F = SHARED + `
in vec2 q;in vec3 tint;in float power;in float focus;out vec4 o;uniform int shape;uniform float mirror,trail,horizon,t;in vec2 ek;uniform vec2 crop,shift;uniform sampler2D f1;
float polygon(vec2 p,float k){float a=atan(p.y,p.x)+.26,s=6.2831853/k;return cos(floor(.5+a/s)*s-a)*length(p);}
void main(){
  if(trail>0.){float d=abs(q.x);float y=q.y*.5+.5;float a=exp(-d*d*5.)*smoothstep(0.,.12,y)*pow(y,1.2);o=vec4(tint*a*power*.3,1.);return;}
  if(mirror>0.){if(ek.y>horizon)discard;vec2 i=(ek-.5)*crop+.5+shift;float compile=horizon-ek.y;float dal=noise(vec2(ek.x*34.,ek.y*150.-t*.6))+.5*noise(vec2(ek.x*80.,ek.y*320.+t*.9));float d=abs(q.x+(dal-.75)*(.35+compile*2.));vec3 f=texture(f1,i).rgb;float surface=.22+2.1*dot(f,vec3(.33));float a=exp(-d*d*3.6)*exp(-q.y*q.y*2.2)*smoothstep(0.,.02,compile)*(.35+.9*smoothstep(.45,1.05,dal));o=vec4(tint*a*power*surface*.75,1.);return;}
  float d=length(q),s=d;
  if(shape==1){vec2 k=abs(q)*vec2(1.18,.92);s=mix(max(k.x,k.y),d,.12);}
  if(shape==2)s=polygon(q,6.);if(shape==4)s=length(q*vec2(1.32,.8));
  if(shape==5)s=min(length(q+vec2(.24,.05)),length(q-vec2(.24,.05)));
  float soft_=shape==6?.5:mix(.4,.09,smoothstep(.1,.6,focus));
  float disc=smoothstep(1.,1.-soft_,s),edge=smoothstep(1.-soft_*3.,1.-soft_,s)*disc;
  float insideNow=shape==6?disc*(.55+.45*exp(-s*s*2.)):disc*(.6+.5*edge);
  if(shape==1&&focus<.75)insideNow*=.72+.28*smoothstep(.02,.08,min(abs(q.x),abs(q.y+.1)));
  if(shape==3){float a=atan(q.y,q.x);float k=pow(abs(cos(a*3.)),40.),k2=pow(abs(sin(a*3.)),60.);insideNow=disc*.3+edge*.3+exp(-d*1.5)*k*2.6*smoothstep(1.4,.3,d)+exp(-d*3.)*k2*1.2;}
  if(shape==5)insideNow+=.35*smoothstep(1.,1.-soft_,length(q+vec2(.24,.05)))*smoothstep(1.,1.-soft_,length(q-vec2(.24,.05)));
  float near_=1.-smoothstep(.05,.5,focus);float core=exp(-d*d*1.6)*2.6+exp(-d*.95)*.34;
  float a=mix(insideNow*.62,core*(shape==1?.35:1.)+(shape==1?insideNow*1.6:0.),near_);a*=smoothstep(mix(1.45,5.5,near_),mix(1.,3.,near_),d);
  vec3 r=mix(tint,vec3(1.),clamp(exp(-d*d*2.4)*near_*.75+.12*power*disc,0.,.8));
  o=vec4(r*a*power,1.);
}`;
export const SMALLER = `#version 300 es
precision highp float;in vec2 uv;out vec4 o;uniform sampler2D s;uniform vec2 px;void main(){vec3 c=vec3(0);for(int i=0;i<4;i++)for(int j=0;j<4;j++)c+=min(texture(s,uv+(vec2(i,j)-1.5)*px).rgb,vec3(6.));o=vec4(c/16.,1);}`;
export const BLUR = `#version 300 es
precision highp float;in vec2 uv;out vec4 o;uniform sampler2D s;uniform vec2 px;void main(){vec3 c=texture(s,uv).rgb*.1964;float w[6]=float[6](.1747,.1209,.0650,.0271,.0088,.0022);for(int i=0;i<6;i++){vec2 d=px*(float(i)*1.+1.);c+=(texture(s,uv+d).rgb+texture(s,uv-d).rgb)*w[i];}o=vec4(c,1);}`;
/** The face of the glass, fed by its own past: R mist, G wet, B breath, A wiped. */
export const MIST = SHARED + `
in vec2 uv;out vec4 o;uniform sampler2D s;uniform vec2 size;uniform float t,dt,thick,textBand,first;uniform float wiped[32];uniform float bars;uniform vec4 field;uniform vec4 stroke[24];uniform float strokeR[24];uniform float strokeG[24];uniform vec4 breath[4];uniform float seed;
void main(){
  vec4 a=texture(s,uv);float en=size.x/size.y;vec2 q=vec2(uv.x*en,uv.y);
  float blot=cloud(q*2.3+seed)*.7+cloud(q*7.+seed*2.)*.3;float T=thick*(.62+.75*blot);T*=.82+.3*smoothstep(.9,.1,uv.y)+.12*smoothstep(.35,.5,abs(uv.x-.5));
  float x=(uv.x-field.x)/(field.z-field.x)*bars;int b=int(floor(clamp(x,0.,bars-.001)));float te=0.,eg_=min(1.5,bars/8.)*1.9;
  for(int j=-1;j<=1;j++){int c=b+j;if(c<0||c>=int(bars)||wiped[c]<=0.)continue;float B=float(c),f=x-B;
    float ks=(.2*(noise(vec2(B*3.1+seed,uv.y*3.4))-.5)+.05*(noise(vec2(uv.y*19.,B))-.5))*eg_,kg=(.2*(noise(vec2((B+1.)*3.1+seed,uv.y*3.4))-.5)+.05*(noise(vec2(uv.y*19.,B+1.))-.5))*eg_;
    float left_=c>0&&wiped[c-1]>.5?min(1.,(f+.03)*9.):f+ks,right_=c<int(bars)-1&&wiped[c+1]>.5?min(1.,(1.03-f)*9.):1.-f-kg;float edge=min(left_,right_);
    float corners=pow(smoothstep(.034*bars,0.,edge),2.);float top_=.965-.05*noise(vec2(uv.x*5.3,seed))-.012*noise(vec2(uv.x*31.,seed))-.1*corners,bottom_=textBand+.05+.085*noise(vec2(uv.x*34.,seed+2.))+.05*corners;
    te=max(te,wiped[c]*smoothstep(-.005,.03,edge)*smoothstep(bottom_-.012,bottom_+.02,uv.y)*smoothstep(top_,top_-.022,uv.y));}
  float film=smoothstep(.62,.95,noise(vec2((uv.x*en+.16*sin(uv.y*2.6+float(b)))*46.,uv.y*3.2+float(b))))*.13;
  T=mix(T,T*film,te);T=max(T,smoothstep(textBand+.1,textBand-.12,uv.y)*(.8+.18*blot));float A=mix(a.a,te,1.-exp(-dt*(te>a.a?9.:1.6)));
  float speed=T<a.r?5.5:1.15;float R=mix(a.r,T,1.-exp(-dt*speed));float G=a.g*exp(-dt*.5),B=a.b*exp(-dt*1.05);
  for(int i=0;i<24;i++){if(strokeR[i]<=0.)continue;vec2 A=stroke[i].xy*vec2(en,1.),C=stroke[i].zw*vec2(en,1.),pa=q-A,ba=C-A;float h=clamp(dot(pa,ba)/max(dot(ba,ba),1e-7),0.,1.);float d=length(pa-ba*h)+.006*(noise(q*60.)-.5);float m=smoothstep(strokeR[i],strokeR[i]*.78,d);
    if(strokeG[i]>0.){R*=1.-m*.96;B*=1.-m;A=max(A,m*strokeG[i]);float k=smoothstep(strokeR[i]*1.22,strokeR[i],d)*(1.-m);G=min(1.,G+k*.9);}else{R=mix(R,min(1.,thick*.9+.3),m*.6);A*=1.-m;}}
  for(int i=0;i<4;i++){if(breath[i].w<=0.)continue;vec2 d=(q-breath[i].xy*vec2(en,1.))/breath[i].z;float g=exp(-dot(d,d)*(1.15+.5*cloud(q*5.+t*.2)));B=max(B,g*breath[i].w);}
  if(first>0.){R=T;G=0.;B=0.;A=te;}
  o=vec4(R,G,B,A);
}`;
/** Everything together: the sharp place, light through the mist, drops, frost, and the name written with a finger. */
export const GLASS = SHARED + `
in vec2 uv;out vec4 o;uniform sampler2D s,b1,b2,mistMap,writing,writingOld;uniform vec2 size;uniform float t,far,rain,beads,frost,snow,fringe,writeIn,writeOut,small,thick,dry,life,dim;uniform vec3 mistTint,ra;uniform float textBand;uniform vec4 dropList[20];
float leaf(vec2 p,float R,float sd){float r=length(p);if(r>R)return 0.;float a=atan(p.y,p.x)+sd*6.28,s=1.0471976;a=abs(mod(a+s*.5,s)-s*.5);vec2 k=vec2(cos(a),sin(a))*r;float w=.0018+.0032*(1.-r/R);float kol=smoothstep(w,0.,k.y);float t=k.x-k.y*.577,ar=max(.0085,R*.045),b=abs(fract(t/ar)-.5)*ar,L=(.5+.35*dice(floor(t/ar)+sd*9.))*(R-t)*.62;float dal=smoothstep(w*.8,0.,b)*step(k.y,L)*step(.02*R,t);float u=k.y-t*.0,ar2=ar*.42,b2=abs(fract((k.x+k.y*.577)/ar2)-.5)*ar2;float ince=smoothstep(w*.55,0.,b2)*step(k.y,L*.72)*smoothstep(ar*.32,0.,b)*.55;return max(kol,max(dal*.85,ince))*smoothstep(R,R*.8,r);}
vec3 running(vec2 q,float k,float tt){ // k columns of rain: xy bends the light, z is water
  vec2 g=q*vec2(k,k*.17);float id=floor(g.x);g.y+=dice(id+k)*7.;float hz=.35+.9*dice(id+3.1);float yy=g.y+tt*hz*.12;float iy=floor(yy);float r=dice2(vec2(id,iy)+k);if(r>.55)return vec3(0);
  vec2 f=vec2(fract(g.x)-.5-(r-.27)*1.1-.07*sin(q.y*34.+id),fract(yy));float a=.18+.6*r+.12*sin(tt*hz*.8+r*30.);vec2 d=vec2(f.x,(f.y-a)*(k/(k*.17))*.62);float R=.17+.12*r;float dropList=smoothstep(R,R*.55,length(d));
  float trail=smoothstep(R*.62,R*.2,abs(f.x))*smoothstep(a,a+.04,f.y)*smoothstep(a+.62,a+.1,f.y);float bo=smoothstep(.55,.8,fract(f.y*9.+r*4.))*trail;return vec3(d*dropList*2.6+vec2(f.x*2.,0.)*bo,max(dropList,trail*.62+bo*.3));}
vec3 resting(vec2 q,float k,float ol){vec2 g=q*k,i=floor(g),f=fract(g)-.5;float r=dice2(i+k);if(r>=ol)return vec3(0);vec2 m=(vec2(dice2(i+7.),dice2(i+13.))-.5)*.6;vec2 d=(f-m)*vec2(1.,.86);float R=.12+.24*dice2(i+3.);float a=smoothstep(R,R*.62,length(d));return vec3(d/R*a,a);}
void main(){
  float en=size.x/size.y;vec2 q=vec2(uv.x*en,uv.y);vec4 F=texture(mistMap,uv);
  if(small>0.){float blot=cloud(q*2.3)*.7+cloud(q*7.)*.3;F=vec4(thick*(.62+.75*blot)*(.82+.3*smoothstep(.9,.1,uv.y)),0.,0.,1.);F.r=max(F.r,smoothstep(.42,.0,uv.y)*.8);}
  float yT=texture(writing,uv).r*writeIn,yE=texture(writingOld,uv).r*writeOut,Y=max(yT,yE);
  vec2 e=vec2(1.5)/size;vec2 yn=vec2(texture(writing,uv+vec2(e.x,0)).r-texture(writing,uv-vec2(e.x,0)).r,texture(writing,uv+vec2(0,e.y)).r-texture(writing,uv-vec2(0,e.y)).r)*writeIn;
  vec3 D=vec3(0);float ds=beads*(.35+.65*smoothstep(.2,.7,F.r));if(rain>.05)D+=resting(q,44.,.3*ds);D+=resting(q+3.3,22.,.2*ds);D+=resting(q+7.7,12.,.09*beads);
  if(rain>0.){vec3 a=running(q,7.,t),b=running(q+1.7,12.,t*1.15);D+=a*rain+b*rain*.9;}
  for(int i=0;i<20;i++){if(dropList[i].z<=0.)continue;vec2 k=(q-dropList[i].xy*vec2(en,1.))/dropList[i].z;k.y*=k.y>0.?.62:1.;float a=smoothstep(1.,.72,length(k));D=mix(D,vec3(k*.95,1.),a*dropList[i].w);}
  vec2 be=vec2(2.6)/size;vec2 slope=vec2(texture(mistMap,uv+vec2(be.x,0)).a-texture(mistMap,uv-vec2(be.x,0)).a,texture(mistMap,uv+vec2(0,be.y)).a-texture(mistMap,uv-vec2(0,be.y)).a);float ridge=small>0.?0.:4.*F.a*(1.-F.a)*smoothstep(.02,.14,length(slope));float beadOn=smoothstep(.45,.95,.6*noise(q*47.)+.55*noise(q*vec2(121.,97.)));ridge*=.45+.55*beadOn;
  D.z=clamp(D.z,0.,1.);
  float bg=clamp(F.r+F.b*.95,0.,1.);
  float frostLight=0.;if(frost>0.){
    float w=0.,ka=0.;vec2 qb=q+(vec2(noise(q*9.),noise(q*9.+7.))-.5)*.035;for(int i=0;i<18;i++){float n=float(i)*1.7+.4,z=dice(n);vec2 m=i<5?vec2((float(i)+z)*.2*en,1.02-.05*dice(n+2.)):i<8?vec2(-.02+.05*z,.95-.22*(float(i)-5.)-.1*dice(n+3.)):i<11?vec2(en+.02-.05*z,.95-.22*(float(i)-8.)-.1*dice(n+3.)):vec2((float(i)-11.+z)*.143*en,1.-.16*dice(n+3.));float R=(i<11?.2+.24*dice(n+4.):.07+.09*dice(n+4.))*(.75+.5*thick);float y=leaf(qb-m,R,dice(n+6.))*(.7+.3*dice(n));w=max(w,y);ka=max(ka,smoothstep(R,R*.15,length(q-m)));}
    float clock=.55+.45*dice2(floor(q*420.));bg=clamp(mix(bg,bg*.8+ka*.26,frost)+w*.62*frost,0.,1.);frostLight=w*frost*clock;}
  bg*=1.-D.z*.93;bg*=1.-Y*.985;bg*=1.-dry*(1.-smoothstep(textBand+.12,textBand-.1,uv.y));
  vec2 bend=-D.xy*(.055+.05*D.z)+yn*.012+slope*ridge*.11;vec2 u2=clamp(uv+bend*vec2(1./en,1.),.002,.998);
  float ay=fringe*(.0012+.0016*length(uv-.5));vec3 S=vec3(texture(s,u2+vec2(ay,0)).r,texture(s,u2).g,texture(s,u2-vec2(ay,0)).b);
  vec3 K=texture(b1,u2).rgb,G=texture(b2,uv).rgb;
  float beat=max(max(G.r,G.g),G.b);vec3 mist=mistTint*(.15+.17*(cloud(q*3.+vec2(t*.01,0.))))+K*min(1.,.26/(dot(K,vec3(.33))+.001))*.85+G*.45+mistTint*min(beat,.6)*.4;
  vec3 c=mix(S,mist,bg*.955);
  c+=mistTint*F.b*.16;
  float pr=dot(D.xy,normalize(vec2(-.5,.8)));c+=(K*1.1+G*.8+mistTint*.1)*pow(max(0.,-pr),1.5)*D.z*1.3;c+=(mistTint*.5+.25)*smoothstep(.2,.02,length(D.xy-vec2(-.28,.42)))*D.z*step(.4,D.z)*.5;float pk=dot(normalize(slope+1e-5),normalize(vec2(-.45,-.9)));c+=(K*1.2+mistTint*.32+.05)*ridge*max(0.,pk)*.5;c*=1.-.5*ridge*max(0.,-pk);
  c+=(mistTint*.42+K*.8+.05)*frostLight*(1.-Y)*.8;
  vec3 yk=S*.2/(1.+2.*dot(S,vec3(.33)))+K*.03;float ys=smoothstep(.36,.12,uv.y)*(1.-Y);c+=mistTint*.1*ys*(1.-small);c=mix(c,yk,Y*.94);float ky=dot(yn,normalize(vec2(-.4,.9)));c+=(mistTint*.35+K*.4)*max(0.,ky)*1.3;c*=1.-.45*max(0.,-ky);
  if(snow>0.){for(int i=0;i<3;i++){float n=float(i);vec2 g=q*(5.+n*4.)+vec2(sin(t*.3+n)*.5,t*(.32+.13*n));vec2 id=floor(g),f=fract(g)-.5;float r=dice2(id+n*11.);vec2 m=(vec2(dice2(id+5.),dice2(id+9.))-.5)*.7;float R=(.03+.06*r)*(1.+1.6*far);c+=vec3(.75,.82,.95)*smoothstep(R,R*.2,length(f-m))*step(r,.6)*.32*snow*(1.-.5*bg);}}
  vec2 v=uv-.5;c*=1.-dot(v,v)*.75;c*=1.-dim;
  c=c/(1.+max(max(c.r,c.g),c.b)*.42);c=pow(max(c,0.),vec3(1./2.2));c+=(dice2(gl_FragCoord.xy+fract(t)*61.)-.5)*.018;
  o=vec4(c,1.);
}`;
