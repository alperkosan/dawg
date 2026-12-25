"""Dizini dawg/docs/genre-reference altina yazar. Alintilar yalniz denetim icindi; belgeye kendi cumlemiz ve kaynak adresi girer."""
import json,glob,os,sys,collections
import eksik
K=eksik.K; H=sys.argv[1]; os.makedirs(H,exist_ok=True); T=json.load(open(K+'/turler.json')); G=eksik.topla()
AD={'credits':'Ekip','tempo':'Tempo','key':'Ton','drums':'Davul','bass':'Bas','instrument':'Enstrüman','vocal':'Vokal','arrangement':'Düzen','mix':'Miks'}
D=['yok','zayıf','iyi']; W={3:'belirleyici',2:'yaygın',1:'bir kez'}; sat=[]
for k in T:
    p=f'{K}/v/{k}/_ozet/'
    if not os.path.exists(p+'ozet.json'): print('ozet yok',k); continue
    o=json.load(open(p+'ozet.json')); L=json.load(open(p+'bilgiler.json')); P=json.load(open(f'{K}/v/{k}/parcalar.json'))['tracks']
    r=lambda x:' '.join(f'[{n}](#b{n})' for n in x['refs'][:6])
    S=[f'# {k}',f'_{T[k]}_','',o['character'],'',f"**Tempo:** {o['tempo']}",f"**Kaynakların boş bıraktığı:** {o.get('thin','')}",'']
    for g,b in(('drums','Davul sesleri'),('instruments','Enstrümanlar')):
        S+=[f'## {b}','','| Ses | Ağırlık | Nasıl | DAWG | Kaynak |','|---|---|---|---|---|']
        for x in sorted(o[g],key=lambda x:-x['weight']):
            v,ne=eksik.VAR[x['sound']]; S.append(f"| {x['sound']} | {W[x['weight']]} | {x['how'].replace('|','/')} | {D[v]}{': '+ne if ne else ''} | {r(x)} |")
        S.append('')
    for g,b in(('groove','Ritim hissi'),('mix','Miks')): S+=[f'## {b}','']+[f"- {x['rule']} {r(x)}" for x in o[g]]+['']
    S+=['## Parçalar ve kaynaklı bilgiler','']
    by=collections.OrderedDict()
    for t in P: by[f"{t['artist']} - {t['title']} ({t['year']})"]=[]
    for x in L: by.setdefault(x['track'],[]).append(x)
    for t,xs in by.items():
        S+=[f"### {'Yapım rehberleri' if t=='GUIDE' else t}",'']
        S+=[f"- <a id=\"b{x['n']}\"></a>[{x['n']}] {AD.get(x['topic'],x['topic'])}: {x['fact']} ([kaynak]({x['url']})){'' if x['numbers_on_page'] else ' ⚠ sayı sayfada bulunamadı'}" for x in xs] or ['- Kaynak bulunamadı.']
        S.append('')
    open(f'{H}/{k}.md','w').write('\n'.join(S)); sat.append((k,len(L),sum(1 for t,x in by.items() if not x),o['tempo']))
R=['# Tür referans dizini','','25 tür, her birinde 2016-2026 arasından 10 parça ve yapım rehberleri. Her bilgi bir sayfadan çıkarıldı; dayandığı alıntının o sayfada geçtiği betikle doğrulandı. Bu, kaynağın doğru söylediğini değil, bilginin kaynakta bulunduğunu gösterir.','','| Tür | Bilgi | Kaynaksız parça | Tempo |','|---|---|---|---|']
R+=[f'| [{k}]({k}.md) | {n} | {b} | {t.replace("|","/")[:160]} |' for k,n,b,t in sat]
R+=['','## Eksik sesler','','Puan: türlerdeki ağırlıkların toplamı (belirleyici 3, yaygın 2, bir kez 1). "Zayıf": davulda tek vuruş kaydı, enstrümanda synth yaklaşımı.','']
for g,b in(('drums','Davul ve vurmalı'),('instruments','Enstrüman')):
    R+=[f'### {b}','','| Ses | DAWG | Puan | Tür sayısı | Belirleyici olduğu türler |','|---|---|---|---|---|']
    R+=[f"| {s} | {D[e['var']]}{': '+e['ne'] if e['ne'] else ''} | {e['puan']} | {len(e['tur'])} | {', '.join(k for k,w in e['tur'].items() if w==3)} |" for s,e in sorted(((s,e) for s,e in G.items() if e['grup']==g),key=lambda t:(t[1]['var'],-t[1]['puan']))]+['']
open(H+'/README.md','w').write('\n'.join(R)); print(len(sat),'tur yazildi',sum(x[1] for x in sat),'bilgi')
