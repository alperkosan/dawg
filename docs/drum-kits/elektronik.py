"""Jackin House, Warehouse Techno ve Night Drive Trap: python3 elektronik.py house|techno|trap HEDEF
Davul makinesi sesleri burada sentezlenir; ziller CC0 kayitlarla karisir. Her vurus, analog makinedeki gibi ufak kaymalarla yeniden uretilir."""
import sys
from ortak import *
from lofi import suz,oda,gec
def zaman(s): return np.arange(int(s*R))/R
def don(x,s): return np.exp(-x/s) # s saniyede 1/e
def gurultu(n,t): return np.random.default_rng(t).standard_normal(n)
def cift(x): return np.stack([x,x],1)
def kay(t,oran): return 1+np.random.default_rng(t).uniform(-oran,oran)
def genis(f,ms=(0,7,11)): # uc ayri vurus: orta, sol, sag
    a,b,c=(f(i) for i in range(3)); n=max(map(len,(a,b,c)))+int(.012*R); y=np.zeros((n,2))
    for x,g,ge in((a,(1,1),ms[0]),(b,(.75,.12),ms[1]),(c,(.12,.75),ms[2])):
        k=int(ge*R/1000); y[k:k+len(x)]+=x[:,None]*np.array(g)
    return y
def kick(tohum,f0,sure,vurgu,tik,surus,egri=.032,tepe=230):
    t=zaman(.6); f=f0*kay(tohum,.0015)*(1+(tepe/f0)*vurgu*np.exp(-t/.0085)+.9*np.exp(-t/egri)); a=np.minimum(1,np.exp(-(t-.06)/(sure*kay(tohum+50,.02))))
    y=np.sin(2*np.pi*np.cumsum(f)/R)*a; y=np.tanh(y*surus)/np.tanh(surus)
    n=suz(gurultu(len(t),tohum),[1800,7000],'band')*don(t,.0022)*tik; return cift(suz(y+n,24,'high'))
def clap(tohum,mrk=1150,sure=.085,oda_g=-9):
    def el(i):
        t=zaman(.4); n=suz(gurultu(len(t),tohum*10+i),[mrk*.62*kay(tohum+i,.06),mrk*2.1],'band'); n+=.35*suz(gurultu(len(t),tohum*10+i+5),3500,'high'); a=np.zeros(len(t))
        for k in range(3): b=k*.0105*kay(tohum*3+k+i,.12); a+=np.where(t>=b,np.exp(-(t-b)/.0035),0)
        b=.0315; return n*(a+np.where(t>=b,.75*np.exp(-(t-b)/sure),0))
    return oda(bir(genis(el)),.35,db(oda_g),6500,tohum)
def trampet(tohum,f=185,ses=.8,sure=.11,surus=1.3):
    t=zaman(.4); k=kay(tohum,.004); e=1+.9*np.exp(-t/.009); y=np.sin(2*np.pi*np.cumsum(f*k*e)/R)*don(t,.07)+.6*np.sin(2*np.pi*np.cumsum(1.79*f*k*e)/R)*don(t,.045)
    def g(i): return suz(gurultu(len(t),tohum*7+i),[1100,9500],'band')*don(t,sure)
    return bir(np.tanh((cift(y)*.55+np.stack([g(0)*.7+g(1)*.4,g(0)*.7+g(2)*.4],1)*ses)*surus))
def rim(tohum,f=1700):
    t=zaman(.12); k=kay(tohum,.01); y=np.sin(2*np.pi*f*k*t)*don(t,.006)+.7*np.sin(2*np.pi*f*.283*k*t)*don(t,.011)+.12*gurultu(len(t),tohum)*don(t,.002); return oda(bir(cift(suz(np.tanh(y*2),260,'high'))),.18,db(-15),7000,tohum)
def metal(tohum,sure,s): # alti kare dalga, 808/909 zil cekirdegi
    t=zaman(s); y=sum(np.sign(np.sin(2*np.pi*f*2.02*kay(tohum,.002)*t+i*1.7)) for i,f in enumerate((205.3,304.4,369.6,522.7,540,800))); return suz(y,7200,'high',4)*don(t,sure)
def makine(x,bit,hiz=30000): # eski ornekleyici: az bit, tutulan ornek
    x=bir(x); t=np.floor(np.arange(len(x))/R*hiz)/hiz*R; y=np.stack([np.interp(t,np.arange(len(x)),x[:,c]) for c in(0,1)],1); return np.round(y*2**(bit-1))/2**(bit-1)
def zil(kayit,tohum,s,sure,alt,m=-7,bit=8,sik=5):
    x=bir(suz(al(kayit),alt,'high',4))[:int(s*R)]; t=np.arange(len(x))/R; x=x*don(t,sure)[:,None]; mt=bir(cift(metal(tohum,sure*.7,s)))
    return makine(np.tanh(bir(topla([(bir(x),1),(mt,db(m))]))*sik),bit) # sivri tepeyi doyur, govde one gelsin
def perde(x,yarim): o=2**(yarim/12); return np.stack([np.interp(np.arange(int(len(x)/o))*o,np.arange(len(x)),x[:,c]) for c in(0,1)],1)
def house():
    S={}
    S['Kick']=(.42,[[kick(10*l+i,54,[.115,.13][l],[.55,.85][l],[.10,.24][l],[1.2,1.6][l]) for i in range(3)] for l in(0,1)])
    S['Clap']=(.4,[[clap(20*l+i+1,[1000,1150][l]) for i in range(4)] for l in(0,1)])
    S['Snare']=(.35,[[trampet(30*l+i+1,190,[.6,.85][l],[.07,.1][l]) for i in range(4)] for l in(0,1)])
    S['Rim']=(.2,[[rim(i+1) for i in range(4)]])
    S['Hat']=(.14,[[zil(f'oh_hh_closed_vl{l}_rr{i}',i,.14,[.018,.028][l-3],5200) for i in(1,2,3,4)] for l in(3,4)])
    S['Open_Hat']=(.42,[[zil(f'oh_hh_open_vl4_rr{i}',i,.5,.17,4800) for i in(1,2,3)]])
    S['Ride']=(1.1,[[zil(f'oh_ride_ride_vl3_rr{i}',i,1.3,.42,1500,-16) for i in(1,2,3)]])
    S['Shaker']=(.2,[[bir(suz(perde(al(n),y),2500,'high')) for n,y in(('Shaker_Down',1),('Shaker_Up',1),('Shaker_Down',.5),('Shaker_Up',1.6))]])
    S['Conga']=(.45,[[bir(np.tanh(bir(perde(al('Conga_Mute'),y))*1.4)) for y in(0,.15,-.12)],[bir(np.tanh(bir(perde(al('Conga'),y))*1.4)) for y in(0,.15,-.12)]])
    return S
def rumble(i): # kick'in odadaki alt kuyrugu: kick vururken susar, iki vurus arasinda kabarir
    x=kick(70+i,49,.16,.6,0,2.)[:,0]; t=zaman(1.); h=gurultu(len(t),90)*don(t,.28); from_=__import__('scipy.signal',fromlist=['x']).fftconvolve(x,h)[:int(.47*R)]
    y=suz(suz(from_,95,'low',4),30,'high'); y=np.tanh(bir(y[:,None])*2.2)[:,0]; t=np.arange(len(y))/R; return cift(suz(y*np.interp(t,[0,.05,.17,.36,.455],[0,.03,1,.75,0]),260))
def techno():
    S={}
    S['Kick']=(.36,[[kick(110+10*l+i,49,[.1,.115][l],[.8,1.25][l],[.14,.34][l],[2.2,3.4][l],.026,260) for i in range(3)] for l in(0,1)])
    S['Rumble']=(.47,[[rumble(i) for i in(0,1,2)]])
    S['Clap']=(.45,[[clap(60+20*l+i,[1200,1350][l],.06,-6) for i in range(4)] for l in(0,1)])
    S['Rim']=(.2,[[bir(np.tanh(rim(20+i,1480)*2.5)) for i in range(4)]])
    S['Hat']=(.12,[[zil(f'oh_hh_closed_vl{l}_rr{i}',10+i,.12,[.014,.022][l-3],6500,-3,7) for i in(1,2,3,4)] for l in(3,4)])
    S['Open_Hat']=(.36,[[zil(f'oh_hh_open_vl4_rr{i}',10+i,.45,.13,5500,-4,7,8) for i in(1,2,3)]])
    S['Ride']=(.9,[[zil(f'oh_ride_ride_vl3_rr{i}',10+i,1.1,.3,2200,-9,7,8) for i in(1,2,3)]])
    S['Shaker']=(.16,[[bir(np.tanh(suz(perde(al(n),y),4000,'high')*3)) for n,y in(('Shaker_Down',2),('Shaker_Up',2),('Shaker_Down',1.5),('Shaker_Up',2.6))]])
    def vurma(i): # metalik FM vurmali
        t=zaman(.35); k=kay(i,.004); m=np.sin(2*np.pi*331*k*t)*don(t,.05)*2.4; return oda(bir(cift(np.tanh(np.sin(2*np.pi*233*k*t+m)*don(t,.07)*1.6))),.4,db(-10),4000,i)
    S['Perc']=(.4,[[vurma(i) for i in(1,2,3,4)]])
    return S
def sekizsekiz(i,l): # 808 bas: C1 (32.7 Hz) temel, basta kisa perde dususu, ust harmonikler kucuk hoparlorde de duyulsun
    t=zaman(1.9); f=32.703*(1+3.2*np.exp(-t/.012)+.35*np.exp(-t/.05)); y=np.sin(2*np.pi*np.cumsum(f)/R+i*.02)
    a=np.minimum(1,np.exp(-(t-.25)/.62)); s=[1.8,3.4][l]; y=np.tanh(y*a*s)/np.tanh(s)+.12*np.tanh(3*np.sin(4*np.pi*np.cumsum(f)/R)*a)*a
    return cift(suz(y,[1400,2600][l]))
def catlak(tohum,l): # sert, kuru trap trampeti: govde + clap + tiz catlak
    n=int(.4*R); t=zaman(.4); g=trampet(tohum,212,[.7,.95][l],[.06,.085][l],[1.5,2.2][l]); c=clap(tohum+40,1400,.05,-18); tz=cift(suz(gurultu(n,tohum+9),6000,'high')*don(t,.03)); return bir(np.tanh(bir(topla([(g,1),(bir(c),db(-5)),(bir(tz),db(-9))]))*1.6))
def trap():
    S={}
    S['Kick']=(.3,[[kick(210+10*l+i,52,[.07,.085][l],[1.,1.5][l],[.2,.45][l],[2.,3.][l],.022,300) for i in range(3)] for l in(0,1)])
    S['808']=(1.9,[[sekizsekiz(i,l) for i in(0,1)] for l in(0,1)])
    S['Snare']=(.4,[[catlak(220+10*l+i,l) for i in range(4)] for l in(0,1)])
    S['Clap']=(.4,[[clap(260+20*l+i,[1250,1450][l],.07,-10) for i in range(4)] for l in(0,1)])
    S['Rim']=(.16,[[rim(40+i,1850) for i in range(4)]])
    S['Hat']=(.09,[[zil(f'oh_hh_closed_vl{l}_rr{i}',20+i,.09,[.009,.013,.018][l-2],7000,0,9,4) for i in(1,2,3,4)] for l in(2,3,4)])
    S['Open_Hat']=(.4,[[zil(f'oh_hh_open_vl4_rr{i}',20+i,.5,.15,6000,-1,9) for i in(1,2,3)]])
    def zilli(i): # iki tepeli metalik vurmali, drill'in karsi vuruslari
        t=zaman(.3); k=kay(i,.004); return oda(bir(cift(suz(np.sin(2*np.pi*845*k*t)*don(t,.05)+.7*np.sin(2*np.pi*1262*k*t)*don(t,.035),500,'high'))),.3,db(-12),5000,i)
    S['Perc']=(.3,[[zilli(60+i) for i in range(4)]])
    S['Crash']=(2.6,[[np.tanh(bir(suz(al(f'oh_crash_crash_vl3_rr{i}'),900,'high'))[:int(2.7*R)]*2.5) for i in(1,2)]])
    return S
if __name__=='__main__': yaz({'house':house,'techno':techno,'trap':trap}[sys.argv[1]](),sys.argv[2],('Kick','Rumble','808'))
