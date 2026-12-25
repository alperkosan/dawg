// Pad kayitlarina kanal efektlerini isler: node miks.mjs KIT  (istemci localhost:5173'te acik olmali)
// Kit tek enstruman oldugu icin her davulun esitleyicisi ve doygunlugu kayda girer; ortak bus efektleri kitin kanalinda kalir.
// Ciktilar Kick_mix_v1_1.flac diye yazilir; ham kayitlar durur, cunku ilk surumle kaydedilen projeler onlari calar.
import { launch, sleep } from './tarayici.mjs'; import fs from 'fs'; import os from 'os'; import path from 'path'; import { execFileSync } from 'child_process';
const grit = (distortion, wet) => ['Saturator', { distortion, wet, driveCurve: 3, tapeWow: 0.15 }];
const band = (n, type, frequency, gain, q = 0.71) => ({ id: `band-${n}`, type, frequency, gain, q, active: true });
const eq = (hp, [bodyHz, bodyDb], [highHz, highDb], lp, lowDb = 0) => ['MultiBandEQ', { bands: [band(1, 'highpass', hp, 0), band(2, 'lowshelf', 120, lowDb), band(3, 'peaking', bodyHz, bodyDb, 1), band(4, 'highshelf', highHz, highDb), band(5, 'lowpass', lp, 0)] }];
const ZINCIR = {
  'boom-bap': {
    Kick: [grit(0.55, 0.68), eq(22, [700, 4], [6000, 1], 12000, 2)],
    Snare: [['TransientDesigner', { attack: 2 }], grit(0.5, 0.7), eq(130, [3000, 3], [6000, -2], 10000, 1)],
    Ghost_Snare: [eq(80, [1000, 1], [3000, 6], 16000)], Hat: [eq(400, [5000, 0], [6000, -2], 11000)],
  },
  lofi: {
    Kick: [eq(28, [150, -4], [6000, 0], 5000, 2)], Snare: [eq(120, [900, 1], [6000, -1], 8000)],
    Hat: [eq(350, [3000, 0], [6000, -2], 9000)], Open_Hat: [eq(350, [3000, 0], [6000, -2], 9000)],
  },
  house: { Kick: [eq(28, [148, -3], [6000, 0], 14000, 1)], Snare: [eq(140, [364, 2], [6000, 0], 14000)], Conga: [eq(120, [400, -2], [6000, 0], 12000)] },
  techno: { Kick: [eq(32, [500, -3], [6000, 0], 9000)] },
  trap: { Kick: [eq(28, [300, -2], [6000, 0], 12000)], Snare: [eq(130, [1500, 1], [6000, 0], 14000)], Clap: [eq(200, [900, 0], [6000, 0], 14000)] },
};
const kit = process.argv[2], K = path.resolve(import.meta.dirname, '../../client/public/audio/samples/drums/kits', kit), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'miks-'));
const b = await launch(), p = await b.page('http://localhost:5173/render'); await sleep(2500);
for (const [davul, efekt] of Object.entries(ZINCIR[kit])) {
  const ad = fs.readdirSync(K).filter((f) => new RegExp(`^${davul}_v\\d_\\d\\.flac$`).test(f)).sort();
  // Doygunluk seviyeye duyarlidir: her katman, o sertlikte calinirken enstrumandan ciktigi seviyede gecer
  const kat = Math.max(...ad.map((f) => +f.match(/_v(\d)/)[1])), sert = { 1: [100], 2: [60, 110], 3: [45, 85, 115], 4: [35, 65, 95, 118] }[kat];
  const seviye = ad.map((f) => (sert[f.match(/_v(\d)/)[1] - 1] / 127) * 0.8 * 0.85 * 0.8);
  const r = JSON.parse(await p.ev(`const [{RenderEngine},{EffectFactory}]=await Promise.all([import('/src/lib/audio/RenderEngine.js'),import('/src/lib/audio/effects/EffectFactory.js')]);
    const G=${JSON.stringify(seviye)},R=44100,E=${JSON.stringify(efekt)}.map(([type,s],i)=>({id:'e'+i,type,bypass:false,settings:{...(EffectFactory.getDefaultSettings?.(type)||{}),...s}}));
    const bufs=await Promise.all(${JSON.stringify(ad)}.map(async f=>new OfflineAudioContext(2,1,R).decodeAudioData(await (await fetch('/audio/samples/drums/kits/${kit}/'+f)).arrayBuffer())));
    const at=[];let n=R/10;for(const x of bufs){at.push(n);n+=x.length+R/2|0}
    const c=new OfflineAudioContext(2,n,R),e=new RenderEngine();await e._loadEffectWorklets(c,E.map(x=>x.type),{includeCore:false});
    const g=c.createGain(),o=await e._applyEffectChain(E,g,c);o.connect(c.destination);bufs.forEach((x,i)=>{const s=c.createBufferSource(),v=c.createGain();s.buffer=x;v.gain.value=G[i];s.connect(v).connect(g);s.start(at[i]/R)});
    const y=await c.startRendering(),lat=E.reduce((a,x)=>a+EffectFactory.getLatencySamples(x.type,x.settings,R),0),ch=[0,1].map(k=>y.getChannelData(k));bufs.forEach((x,i)=>{for(const d of ch)for(let j=0;j<x.length;j++)d[at[i]+lat+j]/=G[i]});
    let top=0;for(const d of ch)for(let i=0;i<d.length;i++)top=Math.max(top,Math.abs(d[i]));const k=.891/top;
    const mono=ch[0].every((v,i)=>Math.abs(v-ch[1][i])<1e-6),nc=mono?1:2;
    return JSON.stringify({db:20*Math.log10(k),lat,nc,w:bufs.map((x,i)=>{const L=x.length,z=new Int16Array(L*nc);for(let j=0;j<L;j++){const fade=Math.min(1,(L-j)/441);for(let q=0;q<nc;q++)z[j*nc+q]=Math.round(ch[q][at[i]+lat+j]*k*fade*32767)}let s='';const u=new Uint8Array(z.buffer);for(let j=0;j<u.length;j+=32768)s+=String.fromCharCode(...u.subarray(j,j+32768));return btoa(s)})})`));
  ad.forEach((f, i) => {
    const d = Buffer.from(r.w[i], 'base64'), h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(r.nc, 22); h.writeUInt32LE(44100, 24); h.writeUInt32LE(88200 * r.nc, 28); h.writeUInt16LE(2 * r.nc, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40);
    const w = path.join(tmp, 'x.wav'); fs.writeFileSync(w, Buffer.concat([h, d]));
    execFileSync('gst-launch-1.0', ['-q', 'filesrc', `location=${w}`, '!', 'wavparse', '!', 'audioconvert', '!', 'flacenc', 'quality=8', '!', 'filesink', `location=${path.join(K, f.replace('_v', '_mix_v'))}`]);
  });
  console.log(kit, davul, ad.length, `pad sesine ${(-r.db).toFixed(1)} dB ekle`, `gecikme ${r.lat}`, r.nc === 1 ? 'mono' : 'stereo');
}
fs.rmSync(tmp, { recursive: true }); await b.close(); process.exit(0);
