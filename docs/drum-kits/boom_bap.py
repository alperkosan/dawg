import warnings; warnings.filterwarnings('ignore')
import numpy as np,os,subprocess,sys,json,shutil
import scipy.io.wavfile as W
from scipy.signal import resample_poly
from concurrent.futures import ThreadPoolExecutor
from olc import oku
H=sys.argv[1]; R=44100; TMP='cikti'; shutil.rmtree(TMP,ignore_errors=True); os.makedirs(TMP); os.makedirs(H,exist_ok=True)
db=lambda d:10**(d/20)
def st(x): return np.repeat(x,2,1) if x.shape[1]==1 else x
def al(n):  # 44.1k stereo, vurus 2 ms'de baslar
    r,x=oku(('eski/' if n[0].isupper() else 'wav/')+n+'.wav'); x=st(x); x=x if r==R else resample_poly(x,147,160,axis=0)
    m=np.abs(x).max(1); i=max(0,int(np.argmax(m>m.max()*.08))-int(.002*R)); return x[i:]
def topla(parca):
    n=max(len(x) for x,_ in parca); y=np.zeros((n,2))
    for x,g in parca: y[:len(x)]+=x*g
    return y
def rms(x,s=.1): return np.sqrt((x[:int(s*R)]**2).mean())
def bir(x): return x/np.abs(x).max()
def kuyruk(x,sure,taban=-58):
    e=np.sqrt(np.convolve((x**2).mean(1),np.ones(882)/882,'same')); z=np.nonzero(e>e.max()*db(taban))[0]; n=min(int(sure*R),z[-1]+882,len(x)); x=x[:n].copy()
    f=min(n//3,int(.25*n)); x[-f:]*=(np.cos(np.linspace(0,np.pi,f))*.5+.5)[:,None]; a=int(.0008*R); x[:a]*=np.linspace(0,1,a)[:,None]; return x
def yakin(d,v,oh): # yakin mikrofon + tepe, hizali
    return topla([(al(f'{d[0]}_{d[1]}_{v}'),1),(al(f'oh_{d[1]}_{v}'),oh)])
s808,punch,catlak,vurgu=(bir(al(n)) for n in('Trap_808_Kick','Trap_Punch_Kick','Trap_Snare','Trap_Hat_Accent'))
S={}
def sonum(x,s=.225): # begenilen kick: 225 ms'de sonen zarf
    t=np.arange(len(x))/R; return x*np.interp(t,[0,.012,s,s+.05],[1,1,.12,0])[:,None]
S['Kick']=(.45,[[topla([(sonum(s808,.31),db(4)),(punch,db([-5,-1,2,4][l])),(sonum(bir(yakin(('kickmic','kick'),f'snoff_vl{l+1}_rr{t}',1.5)),.26),db([0,-1,-2,-3][l]))]) for t in(1,2,3,4)] for l in range(4)])
grup=[[9,10,11,12],[17,18,19,20],[25,26,27,28],[30,31,32,33]]
S['Snare']=(.86,[[topla([(bir(yakin(('snaremic','snare'),f'center_vl{v}',1.6)),1),(catlak,db([-14,-8,-3,0][l]))]) for v in g] for l,g in enumerate(grup)])
S['Ghost_Snare']=(.5,[[yakin(('snaremic','snare'),f'center_vl{v}',4) for v in(4,6,7,8)]])
S['Cross_Stick']=(.5,[[yakin(('snaremic','snare'),f'crossstick_vl{v}',1.6) for v in g] for g in([7,8,9,10],[13,14,15,16])])
S['Hat']=(.35,[[topla([(bir(al(f'oh_hh_closed_vl{l+1}_rr{t}')),db(-3)),(vurgu,db([-9,-5,-2,0][l]))]) for t in(1,2,3,4)] for l in range(4)])
S['Loose_Hat']=(.9,[[al(f'oh_hh_half_vl{l}_rr{t}') for t in(1,2,3,4)] for l in(2,3,4)])
S['Open_Hat']=(2.0,[[al(f'oh_hh_open_vl{l}_rr{t}') for t in(1,2,3)] for l in(2,3,4)])
S['Ride']=(3.5,[[al(f'oh_ride_ride_vl{l}_rr{t}') for t in(1,2,3)] for l in(2,3)])
S['Crash']=(4.5,[[al(f'oh_crash_crash_vl{l}_rr{t}') for t in(1,2)] for l in(2,3)])
SINIR={1:[(0,127)],2:[(0,79),(80,127)],3:[(0,59),(60,99),(100,127)],4:[(0,45),(46,79),(80,107),(108,127)]}
is_=[]; kat={}
for ad,(sure,L) in S.items():
    mono=ad=='Kick'; kat[ad]=[]; Y=[[kuyruk(x,sure) for x in k] for k in L]
    for l,k in enumerate(Y):
        o=np.exp(np.mean([np.log(rms(x)) for x in k])); Y[l]=[x/(rms(x)**.75*o**.25) for x in k]   # katmanlar esit, vuruslar arasi fark kucuk ama var
    tavan=db(-1)/max(np.abs(x).max() for k in Y for x in k)
    # tek bir sivri vurus butun kanali kismasin: tepe farki 4 dB'yi gecen vurus kendi icinde kisilir
    med=np.median([np.abs(x).max() for k in Y for x in k]); tavan=max(tavan,db(-1)/(med*db(4)))
    for l,k in enumerate(Y):
        for t,x in enumerate(k):
            x=x*tavan; p=np.abs(x).max(); x=x*min(1,db(-1)/p); x=x.mean(1,keepdims=True) if mono else x
            n=f'{ad}_v{l+1}_{t+1}'; W.write(f'{TMP}/{n}.wav',R,np.round((x+np.random.default_rng(1).triangular(-1,0,1,x.shape)/32768)*32767).clip(-32768,32767).astype(np.int16)); is_.append(n)
            kat[ad].append((n,SINIR[len(Y)][l],t,round(20*np.log10(np.abs(x).max()),1),round(20*np.log10(rms(x)),1),round(len(x)/R,2)))
def enc(n): subprocess.run(['gst-launch-1.0','-q','filesrc',f'location={TMP}/{n}.wav','!','wavparse','!','audioconvert','!','flacenc','quality=8','!','filesink',f'location={H}/{n}.flac'],check=True,capture_output=True)
with ThreadPoolExecutor(8) as ex: list(ex.map(enc,is_))
json.dump(kat,open('kat.json','w'))
for ad,k in kat.items(): b=sum(os.path.getsize(f'{H}/{r[0]}.flac') for r in k); print(f"{ad:12} {len(k):2} kayit {b/1024:6.0f} KB tepe {min(r[3] for r in k)}..{max(r[3] for r in k)} rms {min(r[4] for r in k)}..{max(r[4] for r in k)} sure {max(r[5] for r in k)}")
print('toplam',round(sum(os.path.getsize(f'{H}/{n}.flac') for n in is_)/1e6,1),'MB',len(is_))
