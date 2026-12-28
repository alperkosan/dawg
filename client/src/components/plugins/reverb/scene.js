import { networkOf } from '@/lib/audio/effects/reverb/rules';
export function canvas(el){
 const w=el.clientWidth,h=el.clientHeight,r=devicePixelRatio;
 const c=el.getContext('2d');
 if(el.width!==Math.round(w*r)||el.height!==Math.round(h*r)){el.width=Math.round(w*r);el.height=Math.round(h*r)}
 c.setTransform(r,0,0,r,0,0);c.clearRect(0,0,w,h);
 return {c,w,h};
}
// Mimariyi ortak bir kaçış noktasına çiz. Ölçek, en uzun gerçek gidiş dönüşten gelir.
export function paint(el, a, mini, lit, rate){
 const {c,w,h}=canvas(el),t=mini?20:0,H=h-t;
 if(!w||H<=0)return;
 const frames=s=>networkOf(s,rate).lines.at(-1).frames;
 const id=a.reverbAlgorithm,z=frames(a)/frames({...a,size:1,decay:20});
 c.save();c.translate(w/2,t);c.scale(w/800,H/240);
 const fill=k=>{c.fillStyle=k;c.fill()};
 const rect=(k,...r)=>{c.fillStyle=k;c.fillRect(...r)};
 const poly=(k,...p)=>{c.beginPath();for(let i=0;i<p.length;i+=2)c.lineTo(p[i],p[i+1]);c.closePath();fill(k)};
 const line=(k,x,y,X,Y,l=1)=>{c.strokeStyle=k;c.lineWidth=l;c.beginPath();c.moveTo(x,y);c.lineTo(X,Y);c.stroke()};
 const oval=(k,x,y,A,B=A)=>{c.beginPath();c.ellipse(x,y,A,B,0,0,Math.PI*2);fill(k)};
 const both=f=>{for(const s of [1,-1]){c.save();c.scale(s,1);f(s);c.restore()}};
 const ink='#292943',deep='#373854',sky='#e1daf2';
 const blue=lit?'#c8caf8':'#646791',mid=lit?'#dddfff':'#8e92b8',soft=lit?'#fff4d7':'#c3c3e4';
 const skyLine=()=>{
  rect(sky,-400,0,800,160);oval('#fff1cd',-42,46,26);
  for(let i=0;i<3;i++){
    const pts=[-400,160];for(let j=-10;j<=10;j++)pts.push(j*41,77+i*18+Math.sin(j*3.6+i*2)*12+Math.sin(j*1.7+i)*19);
    poly([soft,'#aaaace',mid][i],...pts,400,160);
  }
 };
 function floor(y,k){
  rect(k,-400,y,800,240-y);
  for(let j=-5;j<=5;j++)line('#2a284435',j*32,y,j*160,240,1.3);
  for(const u of [.09,.24,.49,.87])rect('#29284140',-400,y+(240-y)*u,800,1.3);
 }
 if(id===4){
   skyLine();
   const scale=1.32-z*.42;
   // Successive stone vaults. Each block is a sector with a separate soffit.
   for(const [size,front,side,baseColor] of [[.41,'#a6a9cb','#9396ba','#c9c9e5'],[.66,'#888cb4','#707399','#b6badd'],[1,blue,'#505378','#999dca'],[1.55,'#49496e',deep,'#74789f'],[2.22,deep,ink,blue]]){
    const f=size*scale,y=113-f*5,b=116+42*f;
    both(()=>{
     c.save();c.translate(0,y);c.scale(f,f);
     const arch=(R,k)=>{c.beginPath();c.moveTo(0,-400);c.lineTo(1000,-400);c.lineTo(1000,(b-y)/f);c.lineTo(R,(b-y)/f);c.lineTo(R,0);c.bezierCurveTo(R,-R*.73,R*.46,-R,0,-R);c.closePath();fill(k)};
     arch(119,lit?'#abaadd':side);arch(137,front);
     // Radiating joints in the face of the arch.
     for(let i=1;i<=9;i++){
       const th=i*Math.PI/18,X=Math.cos(th),Y=-Math.sin(th);
       line(side,X*136,Y*136,X*200,Y*200,1.2);
     }
     const cap=lit?'#fff0c6':baseColor;
     rect(cap,114,-8,64,4);rect(side,117,-4,58,4);rect(cap,119,0,8,(b-y)/f);
     rect('#24224330',135,0,4,(b-y)/f);
     for(let a=13;a<(b-y)/f-2;a+=15)rect(side,139,a,55,1);
     rect(side,113,(b-y)/f-7,72,7);rect(cap,113,(b-y)/f-8,72,2);
     c.restore();
    });
   }
   floor(128,'#8588af');
   both(()=>{for(let i=0;i<5;i++){
     let f=[.41,.66,1,1.55,2.22][i]*scale;
     let y=116+42*f;
     poly([mid,'#787aa2',blue,'#505378',deep][i],115*f,y,400,y,400,240,340,240);
     rect([mid,'#8587a9','#76799f',blue,'#4a4b6e'][i],115*f,y,400,2*f);
   }});
   poly('#c3c2e153',-40,128,35,128,258,232,-151,232);
 }else if(id===0){
   const x=282-148*z,y=181-41*z,u=(220-x)*.28;
   rect(lit?'#e4dafa':'#adafd3',-400,0,800,240);
   both(s=>{
    poly(s>0?blue:'#8184af',x,u,400,-20,400,240,x,y);
    for(let i=0;i<3;i++){let X=x+38+i*62;
      poly(s>0?'#484b70':'#646893',X,u+18-i*14,X+45,u+7-i*14,X+45,y-18+i*13,X,y-23+i*13);
    }
    rect(deep,x-15,u,16,y-u);
    for(let j=0;j<3;j++)rect(blue,x-22-j*6,u,3,y-u);
   });
   poly('#555880',-400,-20,400,-20,x,u,-x,u);
   const X=x*.63;rect(deep,-X,20,2*X,96);
   for(let i=0;i<4;i++)rect(i<2?sky:soft,-X+6+i*(X*.5-1.5),26,X*.5-7,84);
   rect('#8586af',-X-5,116,2*X+10,5);
   floor(y,'#6c6f98');
   for(let j=-2;j<2;j++)poly('#babbde',j*X*.52,y+3,j*X*.52+X*.47,y+3,(j+1)*X*.94+63,237,j*X*.94+73,237);
 }else if(id===1){
   const x=280-139*z;
   rect(deep,-400,0,800,240);
   both(()=>{
    for(let i=0;i<13;i++){
      const u=x/13*i,y=26+37*Math.sin(i*.34);
      rect(lit?'#ffe9c5':i%3?'#aca5c1':'#d3bfd0',u,y,x/13-3,150-y);rect(blue,u,y+22,x/13-3,3);
    }
    for(let i=0;i<12;i++)rect(i%2?'#554569':'#745b80',x+i*10,0,10,160);
    for(let i=0;i<3;i++){
     let y=50+i*42;
     poly(ink,x+52,y,400,y-96+i*36,400,y+15,x+52,y+21);
     poly(lit?'#ebbdc2':'#9783a8',x+52,y,400,y-96+i*36,400,y-78+i*36,x+52,y+11);
     line('#edd5ac',x+52,y,400,y-96+i*36,3);
     for(let j=0;j<10;j++)oval('#f7dfae',x+67+j*21,y+6-(15+j*21)/(348-x)*(96-i*36),2);
    }
   });
   floor(149,'#716480');
   for(let i=0;i<4;i++)rect(i%2?deep:'#9f8ca6',-240-i*12,146+i*5,480+i*24,5);
   both(()=>{for(let i=0;i<3;i++)for(let j=0;j<7;j++){
     const X=184+i*28+j*35,Y=185+i*22-j*1.7;
     oval(ink,X,Y,16,10);rect(ink,X-16,Y,32,22);rect('#886780',X-14,Y-4,28,3);
   }});
 }else if(id===5){
   // Kapalı beşik tonoz. Kirişler, yan duvarlar ve döşeme aynı noktaya kaçar.
   rect('#494969',-400,0,800,240);
   const depth=1.46-.61*z,horizon=127;
   floor(horizon,'#73769d');
   both(()=>{
    poly('#4b4d73',0,horizon,400,-48,400,240);
    for(let j=1;j<7;j++){
     const u=j*Math.PI/14;
     line('#292a48',0,horizon,860*Math.cos(u),horizon-750*Math.sin(u)-295,5);
    }
    for(let i=0;i<10;i++){
     const f=.06*1.51**i*depth,x=195*f,y=horizon-72*f,b=horizon+55*f;
     const face=['#a3a4c6','#9da0c4','#9699bf','#8588b3','#777ca7',blue,'#575a83','#484a71',deep,ink][i];
     // Incurved roof ribs close over the nave.
     c.beginPath();c.moveTo(x,b);c.lineTo(x,y);
     c.bezierCurveTo(x,y-95*f,x*.56,y-156*f,0,y-156*f);
     c.lineTo(0,y-183*f);c.bezierCurveTo(x*.67,y-183*f,x*1.13,y-107*f,x*1.13,y);
     c.lineTo(x*1.13,b+7*f);c.closePath();fill(face);
     rect(lit?'#fff0c9':'#c1c2e0',x,y,f*5,127*f);
     rect(ink,x-6*f,y-3*f,32*f,9*f);
     rect(mid,x-9*f,b-10*f,37*f,10*f);
     for(let j=0;j<3;j++){
       const X=x*(1.16+.11*j),Y=horizon-(horizon-y)*X/x;
       poly(lit?'#fff4d4':'#9497bd',X,Y,X+11*f,Y-4*f,X+11*f,Y+77*f,X,Y+79*f);
     }
     poly('#24233c66',x,b,x*1.14,b+7*f,x*1.75,240,x*1.46,240);
     line('#cbcde966',0,b,x,b,1.5*f);
     line(lit?'#ffe5af':'#a3a5c8',x,b-22*f,x*1.51,b-6*f,3*f);
    }
   });
 }else{
   rect(deep,-400,0,800,240);floor(182,ink);
   const X=140+z*215;
   if(id===2){
     c.save();c.transform(1,-.045,0,1,0,0);
     both(()=>{line(soft,X-32,-20,X-32,35,3);rect(ink,X-46,14,28,24)});
     rect(ink,-X-4,32,X*2+8,157);rect('#d1d4eb',-X,26,2*X,155);rect(mid,-X+4,30,2*X-8,147);
     for(const [k,u,v] of [[soft,-.99,-.48],[sky,-.45,-.31],['#686c97',-.31,.1],[soft,.1,.58]]){
       poly(k,u*X,30,v*X,30,(v+.35)*X,177,(u+.35)*X,177);
     }
     both(()=>{for(let j of [43,164]){oval(deep,X-32,j,8);oval(soft,X-32,j,4)}});
     c.restore();
   }else{
     both(()=>{rect(ink,X-6,10,36,163);rect(mid,X-10,12,23,157);
      for(let y of [36,92,148]){rect(soft,X-26,y-9,40,18);oval(deep,X+1,y,6);line(sky,X-50,y,X-26,y,3)}});
     for(let j=0;j<3;j++){
      const y=36+j*56;
      for(const back of [true,false]){
       c.strokeStyle=back?(lit?'#e9c397':'#72769e'):lit?'#fff7cc':j===1?'#ffe7b5':'#cbcde6';c.lineWidth=back?3:4;
       c.beginPath();
       for(let i=0;i<28;i++){
        const a=2*(X-44)/28,x=44-X+i*a;
        c.moveTo(x,y-17);c.bezierCurveTo(x+(back?15:-15),y-17,x+(back?15:-15)+(back?0:a),y+17,x+(back?0:a),y+17);
       }c.stroke();
      }
     }
   }
 }
 poly('#25253dee',-400,197,-90,232,90,232,400,197,400,240,-400,240);
 c.restore();
 return {w,H,t};
}
