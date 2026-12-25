import numpy as np,scipy.io.wavfile as W,sys,glob,os,collections
def oku(p):
    r,x=W.read(p); x=x.astype(np.float64)/(2**31 if x.dtype==np.int32 else 2**15); return r,(x if x.ndim>1 else x[:,None])
if __name__=='__main__':
    G=collections.defaultdict(list)
    for p in sorted(glob.glob('wav/*.wav')):
        r,x=oku(p); n=os.path.basename(p)[:-4]; m=np.abs(x).max(1); pk=m.max(); on=np.argmax(m>pk*.05)/r; e=np.sqrt((x[int(on*r):int((on+.1)*r)]**2).mean())
        k=n.split('_rr')[0] if '_rr' in n else n; G[k].append((20*np.log10(pk+1e-9),20*np.log10(e+1e-9),on*1000,len(x)/r,x.shape[1],r))
    for k in sorted(G,key=lambda s:[int(t) if t.isdigit() else t for t in __import__('re').split(r'(\d+)',s)]):
        v=np.array([g[:4] for g in G[k]]); print(f"{k:34} n{len(v)} tepe {v[:,0].mean():6.1f} rms {v[:,1].mean():6.1f} baslangic {v[:,2].min():5.0f}-{v[:,2].max():5.0f}ms sure {v[:,3].mean():4.1f}s kanal {G[k][0][4]} {G[k][0][5]}")
