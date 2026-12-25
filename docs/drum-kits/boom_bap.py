"""Dusty Boom Bap: python3 boom_bap.py HEDEF"""
import sys
from ortak import *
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
yaz(S,sys.argv[1])
