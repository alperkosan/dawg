"""Worn Tape Lo-Fi: python3 lofi.py HEDEF
Ayni CC0 kayitlar eski bir sampler'dan gecmis gibi: pes calinir, 26 kHz / 12 bit tutulur, tizi yuvarlanir."""
import sys
from ortak import *
from scipy.signal import butter,sosfilt
def suz(x,f,tip='low',n=2): return sosfilt(butter(n,f,tip,fs=R,output='sos'),x,axis=0)
def sampler(x,yarim,tiz,surus=1.5,hiz=26040,bit=12):
    """yarim: kac yarim ton pes; ornek tutma (katlanan tizler dahil), 12 bit, bant doygunlugu, tiz kesme"""
    x=bir(suz(x,14000)); o=2**(yarim/12); n=int(len(x)/o); t=np.floor(np.arange(n)/R*hiz)/hiz*o*R
    y=np.stack([np.interp(t,np.arange(len(x)),x[:,c]) for c in(0,1)],1); y=np.round(y*2**(bit-1))/2**(bit-1)
    return bir(suz(np.tanh(y*surus),tiz))
def oda(x,sure,g,tiz=3500,tohum=3): # kisa, koyu oda
    r=np.random.default_rng(tohum); n=int(sure*R); h=r.standard_normal((n,2))*np.exp(-np.arange(n)/R*6.9/sure)[:,None]; h=suz(suz(h,tiz),250,'high'); h/=np.sqrt((h**2).sum(0))
    from scipy.signal import fftconvolve
    return topla([(x,1),(np.stack([fftconvolve(x[:,c],h[:,c]) for c in(0,1)],1),g)])
def gec(x,ms): return np.vstack([np.zeros((int(ms*R/1000),2)),x])
def sonum(x,s): t=np.arange(len(x))/R; return x*np.interp(t,[0,.012,s,s+.05],[1,1,.12,0])[:,None]
s808,catlak,vurgu,alkis=(bir(al(n)) for n in('Trap_808_Kick','Trap_Snare','Trap_Hat_Accent','Hand_Clap'))
S={}
# Boguk kick: tokmak sesi kisik, govde one
S['Kick']=(.4,[[topla([(sampler(al(f'kickmic_kick_snoff_vl{l+2}_rr{t}'),-2,[900,1500,2400][l],2),1),(sonum(s808,.24),db(-1))]) for t in(1,2,3,4)] for l in range(3)])
S['Snare']=(.6,[[oda(sampler(topla([(bir(yakin(('snaremic','snare'),f'center_vl{v}',2.5)),1),(catlak,db([-16,-11,-7][l]))]),-2.5,[4200,5200,6500][l],2.2),.3,db(-13)) for v in g] for l,g in enumerate([[11,12,13,14],[19,20,21,22],[28,29,30,31]])])
S['Ghost_Snare']=(.4,[[sampler(yakin(('snaremic','snare'),f'muted_vl{v}',2.5),-2,4500) for v in(5,6,7,8)]])
# Clap trampetin biraz arkasindan gelir; her vurus baska elleri duyurur
r=np.random.default_rng(7)
S['Clap']=(.45,[[gec(oda(sampler(topla([(alkis,1)]+[(gec(np.stack([np.interp(np.arange(int(len(alkis)/h))*h,np.arange(len(alkis)),alkis[:,c]) for c in(0,1)],1),r.uniform(3,17)),db(-5)) for h in r.uniform(.9,1.08,2)]),-2,[4500,6000][l]),.35,db(-11)),9) for _ in range(4)] for l in(0,1)])
S['Rim']=(.35,[[oda(sampler(yakin2,-1,5500),.25,db(-15)) for yakin2 in(al(f'snaremic_snareoff_crossstick_vl{v}') for v in g)] for g in([4,5,6],[8,9,10])])
S['Hat']=(.22,[[sampler(topla([(bir(al(f'oh_hh_closed_vl{l+1}_rr{t}')),1),(vurgu,db([-10,-7,-5,-4][l]))]),-3,[5500,6200,7000,7800][l]) for t in(1,2,3,4)] for l in range(4)])
S['Open_Hat']=(.7,[[sampler(al(f'oh_hh_half_vl{l}_rr{t}'),-2.5,7000) for t in(1,2,3,4)] for l in(2,4)])
# Ileri ve geri sallama sirayla gelir
S['Shaker']=(.25,[[sampler(al(n),y,7500,1.2) for n,y in(('Shaker_Down',-1),('Shaker_Up',-1),('Shaker_Down',-1.6),('Shaker_Up',-.5))]])
S['Ride']=(2.,[[sampler(al(f'oh_ride_ride_vl{l}_rr{t}'),-2,6500) for t in(1,2,3,4)] for l in(1,2)])
if __name__=='__main__': yaz(S,sys.argv[1])
