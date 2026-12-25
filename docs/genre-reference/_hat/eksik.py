"""Tur ozetleri x DAWG'in bugunku sesleri -> eksik.json + ekrana tablo"""
import json,glob,os
# 0 yok, 1 var ama zayif (davulda tek vurus kaydi / synth yaklasimi), 2 iyi. Kaynak: client/public/audio/samples, instrumentCategories.js
VAR={'kick_acoustic':(1,'Live_Kick, Live_Kick_Soft'),'kick_punch':(1,'Trap_Punch_Kick'),'kick_808':(1,'Trap_808_Kick, 808.wav'),'kick_909':(0,''),'kick_hard':(0,''),'kick_lofi':(0,''),
'snare_acoustic':(1,'Live_Snare, Ghost'),'snare_dirty':(0,''),'snare_808':(1,'Trap_Snare'),'snare_909':(0,''),'snare_gated':(0,''),'snare_brush':(0,''),'rimshot':(1,'Live_Snare_Rimshot, rim.wav'),'cross_stick':(1,'Live_Cross_Stick'),
'clap':(1,'Trap_Clap, Hand_Clap'),'snap':(0,''),'hat_acoustic':(1,'Live_Hat, Soft, Half, Pedal'),'hat_808':(1,'Trap_Hat_Tight, Accent'),'hat_909':(0,''),'hat_lofi':(0,''),'open_hat':(1,'Live_Open_Hat, Trap_Open_Hat'),
'ride':(1,'Live_Ride, Bell'),'crash':(1,'Live_Crash'),'cymbal_reverse':(0,''),'toms':(1,'Live_High_Tom, Low_Tom'),'toms_electronic':(0,''),'break_loop':(0,''),'shaker':(1,'Shaker_Up/Down, Cabasa'),'tambourine':(1,'Tambourine'),
'cowbell':(1,'Cowbell'),'conga_bongo':(1,'Conga, Tumba, Bongo'),'log_drum':(1,'Amapiano Log (synth)'),'timbale_dembow':(0,''),'woodblock_perc':(1,'Woodblock, Claves, Guiro'),'african_perc':(0,''),'darbuka':(1,'Darbuka Dum/Tek/Hit'),
'bendir_def':(1,'Bendir, Def'),'zil_finger_cymbal':(1,'Zil'),'vinyl_noise':(0,''),'foley_perc':(1,'Trap_Perc'),'fill_roll':(0,''),
'grand_piano':(2,'Grand Piano'),'upright_felt_piano':(1,'Felt Piano (synth)'),'rhodes':(2,'Rhodes Mk I'),'wurlitzer':(1,'Velvet Reed (synth)'),'organ':(1,'Gospel Organ (synth)'),'clavinet':(0,''),'electric_bass':(0,''),'upright_bass':(2,'Upright Bass'),
'synth_bass':(2,'Punch, Pulse, Chrome Bass'),'bass_808_glide':(2,'Sub 808, Drill Glide'),'reese_bass':(2,'Reese Bass'),'sub_sine':(2,'Sub Bass'),'acid_bass':(2,'Acid Lead'),'nylon_guitar':(2,'Spanish Guitar'),'steel_acoustic_guitar':(0,''),
'clean_electric_guitar':(1,'Muted Guitar (synth)'),'wah_funk_guitar':(0,''),'distorted_guitar':(0,''),'banjo_mandolin':(0,''),'pedal_steel':(0,''),'strings_section':(1,'Studio Strings (sentez, tek katman)'),'solo_violin_cello':(1,'Amber Bow (synth)'),
'brass_section':(1,'Gold Brass (synth)'),'sax':(1,'Breath Reed (synth)'),'trumpet':(0,''),'flute':(1,'Silk Flute (synth)'),'vibraphone':(2,'Vibraphone'),'marimba_kalimba':(1,'Neon Marimba, Kalimba (synth)'),'bells_glockenspiel':(1,'Glass Bell (synth)'),
'music_box':(0,''),'choir':(1,'Choir (synth)'),'vocal_chop':(0,''),'analog_pad':(2,'Warm Pad, Noir Pad'),'warm_poly_synth':(2,'Neon Poly'),'fm_keys':(2,'Crystal Keys'),'pluck':(2,'Skyline Pluck'),'supersaw':(2,'Stadium Saw'),'mono_lead':(2,'West Coast Lead'),
'arpeggio':(2,'Pulse Horizon'),'dark_ambient_texture':(2,'Obsidian Pad'),'baglama':(0,''),'electro_baglama':(0,''),'ney':(0,''),'kanun':(0,''),'oud':(0,''),'klarnet':(0,''),'zurna':(0,''),'turntable_scratch':(0,''),'riser_impact_fx':(2,'Riser, Impact'),'sampled_loop':(0,'')}
K=os.path.dirname(os.path.abspath(__file__)); G={}
def topla():
    for f in sorted(glob.glob(K+'/v/*/_ozet/ozet.json')):
        k=f.split('/')[-3]; d=json.load(open(f))
        for g in('drums','instruments'):
            for x in d[g]:
                e=G.setdefault(x['sound'],{'grup':g,'puan':0,'tur':{}}); w=max(e['tur'].get(k,0),x['weight']); e['tur'][k]=w
    for s,e in G.items(): e['puan']=sum(e['tur'].values()); e['var'],e['ne']=VAR[s]
    return G
if __name__=='__main__':
    topla(); n=len(glob.glob(K+'/v/*/_ozet/ozet.json')); print('tur',n)
    json.dump(G,open(K+'/eksik.json','w'),ensure_ascii=False,indent=1)
    for g in('drums','instruments'):
        print('==',g)
        for s,e in sorted(((s,e) for s,e in G.items() if e['grup']==g),key=lambda t:(t[1]['var'],-t[1]['puan'])):
            print(f"{['YOK  ','ZAYIF','iyi  '][e['var']]} {s:22} puan {e['puan']:3} tur {len(e['tur']):2} belirleyici: {','.join(k for k,w in e['tur'].items() if w==3)[:90]} | {e['ne']}")
