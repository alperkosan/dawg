// src/store/useMixerStore.js
// NativeAudioEngine ile tam entegre, olay tabanlı ve UI state yönetimli modern mixer store.
import { create } from 'zustand';
import { v4 as uuidv4 } from 'uuid';
import { AudioContextService } from '@/lib/services/AudioContextService';
import { EffectService } from '@/lib/services/EffectService';
import { MixerService } from '@/lib/services/MixerService';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { normalizeEffectParam, normalizeEffectSettings } from '@/lib/audio/effects/parameterMappings.js';
// ✅ Empty project - no initial data
import { pluginRegistry } from '@/config/pluginConfig';
import { storeManager } from './StoreManager';
import { connect as listenCompressor, fresh } from '@/components/plugins/kit/result/session';
import { startingSound } from '@/lib/audio/effects/bugu/start';
import { ENGINE as ORIGINAL_ROOM } from '@/lib/audio/effects/reverb/rules';
import { routeOf } from '@/lib/audio/effects/delay/route';
import { startingRecord } from '@/lib/audio/effects/crate/start';
import { heardWithSolo, wouldLoop } from '@/lib/audio/mixerRoutes';
import { faderGain } from '@/lib/utils/levelScale';

// ⚡ UTILITY: Deep clone for effect settings (prevents shared references)
const deepCloneSettings = (settings) => {
  return JSON.parse(JSON.stringify(settings));
};

let lastSolo = {};
/** For the screens: ids of the channels a solo leaves audible, or null without one. The same Set as long as they stay the same. */
export function soloHeard({ mixerTracks, soloedChannels }) {
  if (!soloedChannels?.size) return null;
  if (lastSolo.mixerTracks !== mixerTracks || lastSolo.soloedChannels !== soloedChannels) {
    const heard = heardWithSolo(mixerTracks, soloedChannels), { heard: old } = lastSolo;
    lastSolo = { mixerTracks, soloedChannels, heard: old?.size === heard.size && [...heard].every((id) => old.has(id)) ? old : heard };
  }
  return lastSolo.heard;
}

/** Ids of the channels nobody hears now: muted ones, and those a solo leaves out. */
export function silentChannels() {
  const { mixerTracks, mutedChannels, soloedChannels } = useMixerStore.getState();
  const heard = soloHeard({ mixerTracks, soloedChannels });
  return new Set(mixerTracks.map((track) => track.id).filter((id) => mutedChannels.has(id) || (heard && !heard.has(id))));
}

/** A solo is heard through the routes of its channel: after a change of them, who is silent has to be settled again. */
function settleSolo() {
  const { soloedChannels, mutedChannels, mixerTracks } = useMixerStore.getState();
  if (soloedChannels.size) MixerService.setSoloState(soloedChannels, mutedChannels, mixerTracks);
}

export const useMixerStore = create((set, get) => ({
  // ========================================================
  // === AUDIO STATE (affects audio engine) ===
  // ========================================================
  mixerTracks: [
    // ✅ Empty project - only master track (required)
    {
      id: 'master',
      name: 'Master',
      type: 'master',
      volume: 0, // 0 dB
      pan: 0,
      isMuted: false,
      isSolo: false,
      color: '#8b5cf6',
      output: null, // Master has no output
      sends: [],
      insertEffects: [],
      eq: {
        enabled: false,
        lowGain: 0,
        midGain: 0,
        highGain: 0
      }
    }
  ], // ✅ Empty project - start with only master track
  soloedChannels: new Set(),
  mutedChannels: new Set(),
  monoChannels: new Set(), // ✅ Channels forced to mono output

  // ✅ SAFETY: Rate limiting for effect operations
  _effectOperationTimestamps: new Map(),
  _effectOperationCooldown: 100, // 100ms cooldown between operations

  // ✅ PERFORMANCE: Level meter rate limiting
  _levelMeterUpdateTimestamp: 0,
  _levelMeterUpdateInterval: 16, // ~60fps for level meters
  levelMeterData: new Map(), // Store level data separately from UI state

  // Send channels for routing audio to effects
  sendChannels: [
    { id: 'send1', name: 'Reverb', type: 'send', masterLevel: 0, pan: 0 },
    { id: 'send2', name: 'Delay', type: 'send', masterLevel: 0, pan: 0 }
  ],

  // ========================================================
  // === UI STATE (merged from useMixerUIStore) ===
  // ========================================================

  // Active channel selection
  activeChannelId: 'master',

  // Expanded channels (show/hide details)
  expandedChannels: new Set(),

  // Visible EQ sections
  visibleEQs: new Set(),

  // Visible send sections
  visibleSends: new Set(),

  // Scroll position (for virtual scrolling)
  scrollPosition: 0,

  // ========================================================
  // === EYLEMLER (ACTIONS) ===
  // ========================================================

  // --- SES MOTORU EYLEMLERİ ---

  toggleMute: (trackId) => {
    const newMutedChannels = new Set(get().mutedChannels);
    newMutedChannels.has(trackId) ? newMutedChannels.delete(trackId) : newMutedChannels.add(trackId);
    set({ mutedChannels: newMutedChannels });
    // SES MOTORUNA KOMUT GÖNDER (sadece mevcut metodları çağır)
    MixerService.setMuteState(trackId, newMutedChannels.has(trackId));
  },

  toggleSolo: (trackId) => {
    const { soloedChannels, mutedChannels } = get();
    const newSoloedChannels = new Set(soloedChannels);
    newSoloedChannels.has(trackId) ? newSoloedChannels.delete(trackId) : newSoloedChannels.add(trackId);
    set({ soloedChannels: newSoloedChannels });
    // SES MOTORUNA KOMUT GÖNDER - mutedChannels'ı da gönder ki restore edebilsin
    MixerService.setSoloState(newSoloedChannels, mutedChannels, get().mixerTracks);
  },

  /** Exactly these channels are soloed. What is muted stays muted. */
  setSolo: (trackIds) => {
    const soloedChannels = new Set(trackIds);
    set({ soloedChannels });
    MixerService.setSoloState(soloedChannels, get().mutedChannels, get().mixerTracks);
  },

  /** Only this channel; once more, and all are heard as before. */
  soloAlone: (trackId) => {
    const { soloedChannels, setSolo } = get();
    setSolo(soloedChannels.size === 1 && soloedChannels.has(trackId) ? [] : [trackId]);
  },

  clearSolo: () => { if (get().soloedChannels.size) get().setSolo([]); },

  /** Nothing is muted or left out by a solo any more. */
  hearAll: () => {
    set({ mutedChannels: new Set(), soloedChannels: new Set() });
    MixerService.applySwitches(get());
  },

  toggleMono: (trackId) => {
    const newMonoChannels = new Set(get().monoChannels);
    newMonoChannels.has(trackId) ? newMonoChannels.delete(trackId) : newMonoChannels.add(trackId);
    set({ monoChannels: newMonoChannels });
    // Send to audio engine
    MixerService.setMonoState(trackId, newMonoChannels.has(trackId));
  },

  /** The volume or pan of several channels at once. `values`: a Map from the channel to its own. */
  setChannelLevels: (param, values) => {
    set(({ mixerTracks }) => ({ mixerTracks: mixerTracks.map((track) => (values.has(track.id) && track[param] !== values.get(track.id) ? { ...track, [param]: values.get(track.id) } : track)) }));
    for (const [id, value] of values) param === 'volume' ? MixerService.setTrackVolume(id, value) : MixerService.setTrackPan(id, value);
  },

  handleMixerParamChange: (trackId, param, value) => {
    set(state => ({
      mixerTracks: state.mixerTracks.map(track => {
        if (track.id === trackId) {
          // Handle nested parameters (e.g., 'eq.highGain')
          if (param.includes('.')) {
            const [parent, child] = param.split('.');
            return {
              ...track,
              [parent]: {
                ...track[parent],
                [child]: value
              }
            };
          }
          return { ...track, [param]: value };
        }
        return track;
      })
    }));

    // 🎛️ DYNAMIC MIXER: Route to appropriate control
    if (trackId === 'master') {
      // Master controls
      const audioEngine = AudioEngineGlobal.get();

      if (param === 'volume' && audioEngine?.setMasterVolume) {
        audioEngine.setMasterVolume(faderGain(value));
        return;
      }

      if (param === 'pan' && audioEngine?.setMasterPan) {
        audioEngine.setMasterPan(value);
        return;
      }
    } else {
      // Regular track controls - use dynamic mixer insert API
      if (param === 'volume') {
        MixerService.setTrackVolume(trackId, value);
        return;
      }

      if (param === 'pan') {
        MixerService.setInsertPan(trackId, value);
        return;
      }
    }

    // Fallback for other parameters (EQ, etc.)
    MixerService.updateMixerParam(trackId, param, value);
  },

  /** `settings` replace the effect's own starting values, one by one. */
  handleMixerEffectAdd: (trackId, effectType, settings = {}) => {
    // ✅ SAFETY: Rate limiting to prevent rapid-fire effect operations
    const now = Date.now();
    const lastOperation = get()._effectOperationTimestamps.get(trackId);

    if (lastOperation && (now - lastOperation) < get()._effectOperationCooldown) {
      console.warn('⚠️ Effect operation rate limited for track:', trackId);
      return null;
    }

    const pluginDef = pluginRegistry[effectType];
    if (!pluginDef) {
      console.error('❌ Plugin definition not found for:', effectType);
      return null;
    }

    if (effectType === 'Bugu' && !settings?.sound) settings = { ...settings, sound: startingSound(trackId) };
    const room = effectType === 'ModernReverb';
    const defaults = room && settings?.engine === 0 ? ORIGINAL_ROOM : pluginDef.defaultSettings;
    if ((effectType === 'ModernDelay' || (room && defaults.engine >= 0.5)) && routeOf(trackId, get().mixerTracks).send) {
      settings = { direct: 0, wet: 1, ...settings };
    }
    // A Crate that comes with settings of its own keeps them
    const chosen = effectType === 'Vinyl' && !Object.keys(settings || {}).length;
    if (chosen) settings = startingRecord(trackId, get().mixerTracks);

    const listen = effectType === 'Compressor' && !Object.keys(settings || {}).length;
    const startListening = (id) => {
      if (listen) listenCompressor(useMixerStore, trackId, id, EffectService.getEffectNode(trackId, id));
      if (chosen) import('@/lib/audio/effects/crate/steps').then(({ settle }) => settle([trackId, id])).catch(() => {});
    };

    // 🎛️ DYNAMIC MIXER: Add effect to insert FIRST (to get AudioEngine ID)
    if (trackId === 'master') {
      // Master effects handled differently
      const newEffect = {
        id: `master-fx-${Date.now()}`, // Temporary ID for master
        type: effectType,
        settings: deepCloneSettings({ ...defaults, ...settings }), // ⚡ Deep clone to prevent shared references
        bypass: false,
      };

      if (listen) fresh.add(newEffect.settings);
      let newTrackState;
      set(state => {
        const newTracks = state.mixerTracks.map(track => {
          if (track.id === trackId) {
            const updatedTrack = { ...track, insertEffects: [...track.insertEffects, newEffect] };
            newTrackState = updatedTrack;
            return updatedTrack;
          }
          return track;
        });
        const newTimestamps = new Map(state._effectOperationTimestamps);
        newTimestamps.set(trackId, now);
        return { mixerTracks: newTracks, _effectOperationTimestamps: newTimestamps };
      });

      if (AudioContextService.rebuildSignalChain) {
        AudioContextService.rebuildSignalChain(trackId, newTrackState).then(() => startListening(newEffect.id)).catch(error => {
          console.error('❌ Failed to rebuild master chain:', error);
        });
      }
      return newEffect;
    } else {
      // ✅ SIMPLIFIED: Create effect with temporary ID, update with AudioEngine ID
      // Generate temporary ID (will be replaced by AudioEngine ID)
      const tempId = `${trackId}-fx-${Date.now()}`;

      // ⚡ Deep clone settings to prevent shared references between effect instances
      const clonedSettings = deepCloneSettings({ ...defaults, ...settings });
      if (listen) fresh.add(clonedSettings);

      const newEffect = {
        id: tempId,
        type: effectType,
        settings: clonedSettings,
        bypass: false,
      };

      // Add to Store immediately (for UI responsiveness)
      set(state => {
        const newTracks = state.mixerTracks.map(track => {
          if (track.id === trackId) {
            return { ...track, insertEffects: [...track.insertEffects, newEffect] };
          }
          return track;
        });
        const newTimestamps = new Map(state._effectOperationTimestamps);
        newTimestamps.set(trackId, now);
        return { mixerTracks: newTracks, _effectOperationTimestamps: newTimestamps };
      });

      // Create in AudioEngine (async) - use cloned settings here too
      EffectService.addEffect(trackId, effectType, clonedSettings, tempId)
        .then(effectId => {
          console.log('🔄 [useMixerStore] AudioEngine returned effectId:', {
            tempId,
            audioEngineId: effectId,
            needsUpdate: effectId !== tempId
          });

          if (!effectId) {
            // Roll back placeholder ghost entry when audio engine fails to create effect
            set(state => ({
              mixerTracks: state.mixerTracks.map(track =>
                track.id === trackId
                  ? { ...track, insertEffects: track.insertEffects.filter(fx => fx.id !== tempId) }
                  : track
              )
            }));
            return;
          }

          if (effectId !== tempId) {
            // Update with actual AudioEngine ID
            set(state => {
              const updatedTracks = state.mixerTracks.map(track => {
                if (track.id === trackId) {
                  const updatedEffects = track.insertEffects.map(fx => {
                    if (fx.id === tempId) {
                      console.log('✅ [useMixerStore] Updated effect ID:', {
                        from: tempId,
                        to: effectId,
                        type: fx.type
                      });
                      return { ...fx, id: effectId };
                    }
                    return fx;
                  });
                  return { ...track, insertEffects: updatedEffects };
                }
                return track;
              });

              return { mixerTracks: updatedTracks };
            });
          }
          startListening(effectId);
        })
        .catch(error => {
          console.error('❌ Failed to add effect:', error);
          // Remove placeholder on error
          set(state => ({
            mixerTracks: state.mixerTracks.map(track => {
              if (track.id === trackId) {
                return {
                  ...track,
                  insertEffects: track.insertEffects.filter(fx => fx.id !== tempId)
                };
              }
              return track;
            })
          }));
        });

      return newEffect;
    }
  },

  handleMixerEffectRemove: (trackId, effectId) => {
    let newTrackState;
    let audioEngineEffectId;

    set(state => {
      const track = state.mixerTracks.find(t => t.id === trackId);
      const effect = track?.insertEffects.find(fx => fx.id === effectId);
      audioEngineEffectId = effect?.audioEngineId || effectId;

      return {
        mixerTracks: state.mixerTracks.map(track => {
          if (track.id === trackId) {
            const updatedTrack = { ...track, insertEffects: track.insertEffects.filter(fx => fx.id !== effectId) };
            newTrackState = updatedTrack;
            return updatedTrack;
          }
          return track;
        })
      };
    });

    // 🎛️ DYNAMIC MIXER: Remove effect from insert
    if (trackId === 'master') {
      // Master effects handled differently
      EffectService.rebuildSignalChain(trackId, newTrackState).catch(error => {
        console.error('❌ Failed to rebuild master chain:', error);
      });
    } else {
      // Regular track - use dynamic mixer insert API
      EffectService.removeEffect(trackId, audioEngineEffectId);
    }

    // ✅ PERFORMANCE: Use StoreManager for panel cleanup
    const panelId = `effect-${effectId}`;
    storeManager.togglePanelIfOpen(panelId);
  },

  handleMixerEffectToggle: (trackId, effectId) => {
    let currentBypass = false;

    set(state => {
      const newTracks = state.mixerTracks.map(track => {
        if (track.id === trackId) {
          return {
            ...track,
            insertEffects: track.insertEffects.map(fx => {
              if (fx.id === effectId) {
                currentBypass = fx.bypass;
                return { ...fx, bypass: !fx.bypass };
              }
              return fx;
            })
          };
        }
        return track;
      });
      return { mixerTracks: newTracks };
    });

    // 🎛️ DYNAMIC MIXER: Use toggleEffectBypass instead of rebuildSignalChain
    // toggleEffectBypass is more efficient and uses MixerInsert API
    EffectService.toggleBypass(trackId, effectId, !currentBypass);
  },

  copyDelayPicks: (from, to) => {
    for (const track of get().mixerTracks) for (const fx of track.insertEffects || []) {
      const notes = (fx.type === 'ModernDelay' || fx.type === 'ModernReverb') && fx.settings?.only?.notes;
      if (!Array.isArray(notes)) continue;
      const picks = notes.filter((n) => n.patternId === from);
      if (picks.length) get().handleMixerEffectChange(track.id, fx.id, 'only', {
        notes: [...notes, ...picks.map((n) => ({ ...n, patternId: to }))],
      });
    }
  },

  handleMixerEffectChange: (trackId, effectId, paramOrSettings, value, options = {}) => {
    let needsRebuild = false;

    set(state => {
      const newTracks = state.mixerTracks.map(track => {
        if (track.id === trackId) {
          return {
            ...track,
            insertEffects: track.insertEffects.map(fx => {
              if (fx.id === effectId) {
                const effectType = fx.type || fx.effectType;
                let newFx = {
                  ...fx,
                  settings: normalizeEffectSettings(effectType, fx.settings || {})
                };

                // ✅ FIX: Save preset information if provided
                if (options.presetId !== undefined) {
                  newFx.presetId = options.presetId;
                }
                if (options.presetName !== undefined) {
                  newFx.presetName = options.presetName;
                }
                // Clear preset info if explicitly cleared
                if (options.clearPreset === true) {
                  delete newFx.presetId;
                  delete newFx.presetName;
                }

                if (typeof paramOrSettings === 'string') {
                  const canonicalParam = normalizeEffectParam(effectType, paramOrSettings);
                  if (canonicalParam === 'bypass' || canonicalParam === 'sidechainSource' || canonicalParam === 'scSourceId') {
                    needsRebuild = true;
                  }
                  if (canonicalParam === 'bypass') {
                    newFx.bypass = value;
                  } else {
                    // ⚡ SAFETY: Deep clone for complex values (arrays/objects) to prevent shared references
                    const clonedValue = (Array.isArray(value) || (typeof value === 'object' && value !== null))
                      ? deepCloneSettings(value)
                      : value;
                    newFx.settings = { ...newFx.settings, [canonicalParam]: clonedValue };
                  }
                } else {
                  // Multiple parameters - deep clone the whole object
                  const updates = {};
                  Object.entries(paramOrSettings).forEach(([key, val]) => {
                    const canonicalKey = normalizeEffectParam(effectType, key);
                    updates[canonicalKey] = (Array.isArray(val) || (typeof val === 'object' && val !== null))
                      ? deepCloneSettings(val)
                      : val;
                  });
                  // During undo the node needs fallback values, while the project gets its original sparse settings back.
                  newFx.settings = options.restoreSettings ?? { ...newFx.settings, ...updates };
                }
                return newFx;
              }
              return fx;
            })
          };
        }
        return track;
      });
      return { mixerTracks: newTracks };
    });

    // ✅ SIMPLIFIED: effectId is already the AudioEngine ID (single ID system)
    const updatedTrack = get().mixerTracks.find(t => t.id === trackId);
    const trackEffect = updatedTrack?.insertEffects.find(fx => fx.id === effectId);
    const effectType = trackEffect?.type || trackEffect?.effectType;

    // 🎛️ DYNAMIC MIXER: Update effect parameter
    if (trackId === 'master') {
      // Master effects - use rebuild
      if (needsRebuild) {
        EffectService.rebuildSignalChain(trackId, updatedTrack);
      } else {
        if (typeof paramOrSettings === 'string') {
          const canonicalParam = normalizeEffectParam(effectType, paramOrSettings);
          EffectService.updateEffectParam(trackId, effectId, canonicalParam, value);
        } else {
          Object.entries(paramOrSettings).forEach(([param, val]) => {
            const canonicalParam = normalizeEffectParam(effectType, param);
            EffectService.updateEffectParam(trackId, effectId, canonicalParam, val);
          });
        }
      }
    } else {
      // Regular track - use dynamic mixer insert API
      if (typeof paramOrSettings === 'string') {
        const canonicalParam = normalizeEffectParam(effectType, paramOrSettings);
        EffectService.updateEffectParam(trackId, effectId, canonicalParam, value);
      } else {
        // Multiple parameters
        Object.entries(paramOrSettings).forEach(([param, val]) => {
          const canonicalParam = normalizeEffectParam(effectType, param);
          EffectService.updateEffectParam(trackId, effectId, canonicalParam, val);
        });
      }
    }
  },

  reorderEffect: (trackId, sourceIndex, destinationIndex) => {
    // Update store
    set(state => {
      const newTracks = state.mixerTracks.map(track => {
        if (track.id === trackId) {
          const effects = Array.from(track.insertEffects);
          const [removed] = effects.splice(sourceIndex, 1);
          effects.splice(destinationIndex, 0, removed);
          return { ...track, insertEffects: effects };
        }
        return track;
      });
      return { mixerTracks: newTracks };
    });

    // ✅ CRITICAL FIX: Reorder effects in AudioEngine (preserves settings)
    EffectService.reorderEffects(trackId, sourceIndex, destinationIndex);
  },

  setTrackName: (trackId, newName) => {
    set(state => ({
      mixerTracks: state.mixerTracks.map(track =>
        track.id === trackId ? { ...track, name: newName } : track
      )
    }));
  },

  setTrackColor: (trackId, newColor) => {
    set(state => ({
      mixerTracks: state.mixerTracks.map(track =>
        track.id === trackId ? { ...track, color: newColor } : track
      )
    }));
  },

  addTrack: (type = 'track') => {
    const { mixerTracks } = get();
    const names = new Set(mixerTracks.map((t) => t.name));
    const label = type === 'bus' ? 'Bus' : 'Track';
    let nextNumber = mixerTracks.filter(t => t.type === type).length + 1;
    while (names.has(`${label} ${nextNumber}`)) nextNumber++;

    const newTrack = {
      id: `${type}-${uuidv4()}`, // never one that was used before: sends and automation would find the wrong channel
      name: `${label} ${nextNumber}`,
      type: type,
      volume: 0,
      pan: 0,
      isMuted: false,
      isSolo: false,
      color: type === 'bus' ? '#f59e0b' : '#3b82f6',
      output: 'master',
      sends: [],
      insertEffects: [],
      eq: {
        enabled: false,
        lowGain: 0,
        midGain: 0,
        highGain: 0
      }
    };

    set(state => ({
      mixerTracks: [...state.mixerTracks, newTrack],
      activeChannelId: newTrack.id
    }));

    // 🎛️ DYNAMIC MIXER: Create mixer insert for this track
    // ✅ FIX: Create insert synchronously and verify it was created
    const audioEngine = AudioEngineGlobal.get();

    if (!audioEngine) {
      console.warn(`⚠️ AudioEngine not ready, mixer insert for ${newTrack.id} will be created later`);
      // Store will be synced when engine is ready via _syncMixerTracksToAudioEngine
    } else {
      const insert = AudioContextService.createMixerInsert(newTrack.id, newTrack.name);

      if (!insert) {
        console.warn(`⚠️ Failed to create mixer insert for ${newTrack.id}, will retry on instrument routing`);
      } else {
        console.log(`✅ Mixer insert created for ${newTrack.id}`);
      }
    }

    settleSolo();
    console.log(`✅ ${type} added: ${newTrack.name} (${newTrack.id})`);
    return newTrack.id;
  },

  removeTrack: (trackId) => {
    const { mixerTracks } = get();
    const track = mixerTracks.find(t => t.id === trackId);

    if (!track) {
      console.warn(`⚠️ Track ${trackId} not found`);
      return;
    }

    if (track.type === 'master') {
      console.error('❌ Cannot remove master channel');
      return;
    }

    // Check if any tracks are routed to this track (insert routing)
    const dependentTracks = mixerTracks.filter(t => t.output === trackId);
    if (dependentTracks.length > 0) {
      // Reroute dependent tracks to master
      dependentTracks.forEach(t => {
        console.log(`⚠️ Rerouting ${t.name} from ${trackId} to master`);
      });
    }

    storeManager.sendInstrumentsToMaster(trackId);

    // Remove sends to this track from all other tracks
    set(state => {
      const without = (ids) => (ids.has(trackId) ? new Set([...ids].filter((id) => id !== trackId)) : ids);
      const newTracks = state.mixerTracks
        .filter(t => t.id !== trackId)
        .map(t => {
          // Reroute output if it was going to removed track
          let newTrack = { ...t };
          if (t.output === trackId) {
            newTrack.output = 'master';
          }
          // Remove sends to removed track
          const sends = t.sends || [];
          newTrack.sends = sends.filter(s => s.busId !== trackId);
          return newTrack;
        });

      // If removed track was active, select master
      const newActiveId = state.activeChannelId === trackId
        ? 'master'
        : state.activeChannelId;

      return {
        mixerTracks: newTracks,
        activeChannelId: newActiveId,
        // A solo without a channel would keep everything else silent, and no button to end it
        soloedChannels: without(state.soloedChannels),
        mutedChannels: without(state.mutedChannels),
        monoChannels: without(state.monoChannels)
      };
    });

    // 🎛️ DYNAMIC MIXER: Remove mixer insert for this track
    MixerService.removeMixerInsert(trackId);
    MixerService.setSoloState(get().soloedChannels, get().mutedChannels, get().mixerTracks);

    console.log(`✅ Track removed: ${trackId}`);
  },

  // --- SEND CHANNEL ACTIONS ---

  addSendChannel: (sendChannel) => {
    const newSend = {
      id: uuidv4(),
      type: 'send',
      masterLevel: 0,
      pan: 0,
      ...sendChannel
    };
    set(state => ({
      sendChannels: [...state.sendChannels, newSend]
    }));
    return newSend.id;
  },

  removeSendChannel: (sendId) => {
    set(state => {
      // Remove send from sendChannels array
      const newSendChannels = state.sendChannels.filter(send => send.id !== sendId);

      // Remove send data from all tracks (preserving Array format!)
      const newMixerTracks = state.mixerTracks.map(track => {
        if (Array.isArray(track.sends)) {
          return { ...track, sends: track.sends.filter(s => s.busId !== sendId) };
        }
        const newSends = { ...(track.sends || {}) };
        delete newSends[sendId];
        delete newSends[`${sendId}_muted`];
        return { ...track, sends: newSends };
      });

      return {
        sendChannels: newSendChannels,
        mixerTracks: newMixerTracks
      };
    });
    // Notify audio engine
    if (AudioContextService.removeSendChannel) {
      AudioContextService.removeSendChannel(sendId);
    }
  },

  updateSendChannel: (sendId, updates) => {
    set(state => ({
      sendChannels: state.sendChannels.map(send =>
        send.id === sendId ? { ...send, ...updates } : send
      )
    }));
    // Notify audio engine
    // Notify audio engine
    if (updates.masterLevel !== undefined) {
      MixerService.updateMixerParam(sendId, 'volume', updates.masterLevel);
    }
    if (updates.pan !== undefined) {
      MixerService.updateMixerParam(sendId, 'pan', updates.pan);
    }
  },

  // ✅ PERFORMANCE: Throttled level meter updates
  updateLevelMeterData: (trackId, levelData) => {
    const now = Date.now();
    const state = get();

    // Rate limiting - only update if enough time has passed
    if (now - state._levelMeterUpdateTimestamp < state._levelMeterUpdateInterval) {
      return;
    }

    set(state => {
      const newLevelMeterData = new Map(state.levelMeterData);
      newLevelMeterData.set(trackId, {
        peak: levelData.peak || 0,
        rms: levelData.rms || 0,
        timestamp: now
      });

      return {
        levelMeterData: newLevelMeterData,
        _levelMeterUpdateTimestamp: now
      };
    });
  },

  // ✅ NEW: Batch update for atomic render (Wasm integration)
  batchUpdateLevels: (levelsMap) => {
    // Only update if enough time has passed (throttle)
    const now = Date.now();
    if (now - get()._levelMeterUpdateTimestamp < get()._levelMeterUpdateInterval) {
      return;
    }

    // Create new map
    const newLevelMeterData = new Map(get().levelMeterData);
    let hasChanges = false;

    // levelsMap is Object { trackId: { left, right } }
    for (const [trackId, data] of Object.entries(levelsMap)) {
      newLevelMeterData.set(trackId, {
        left: data.left,
        right: data.right,
        peak: Math.max(data.left, data.right)
      });
      hasChanges = true;
    }

    if (hasChanges) {
      set({
        levelMeterData: newLevelMeterData,
        _levelMeterUpdateTimestamp: now
      });
    }
  },

  resetLevelMeters: () => {
    set({ levelMeterData: new Map() });
  },

  handleSendChange: (trackId, sendParam, value) => {
    set(state => ({
      mixerTracks: state.mixerTracks.map(track => {
        if (track.id === trackId) {
          if (Array.isArray(track.sends)) {
            const exists = track.sends.some(s => s.busId === sendParam);
            const newSends = exists
              ? track.sends.map(s => s.busId === sendParam ? { ...s, level: value } : s)
              : [...track.sends, { busId: sendParam, level: value, preFader: false }];
            return { ...track, sends: newSends };
          }
          const newSends = { ...(track.sends || {}), [sendParam]: value };
          return { ...track, sends: newSends };
        }
        return track;
      })
    }));
    MixerService.setSendLevel(trackId, sendParam, value);
  },

  // =================== SEND/INSERT ROUTING ACTIONS ===================

  /**
   * Add a send from a track to a bus
   * @param {string} trackId - Source track ID
   * @param {string} busId - Target bus ID
   * @param {number} level - Send level (0-1)
   * @param {boolean} preFader - Send before or after fader
   */
  addSend: (trackId, busId, level = 0.5, preFader = false) => {
    if (wouldLoop(get().mixerTracks, trackId, busId)) {
      console.error(`❌ Cannot add send: ${trackId} → ${busId} would create a feedback loop!`);
      return;
    }

    set(state => {
      const newTracks = state.mixerTracks.map(track => {
        if (track.id === trackId) {
          const sends = track.sends || [];
          // Check if send already exists
          const existingSend = sends.find(s => s.busId === busId);
          if (existingSend) {
            console.warn(`⚠️ Send from ${trackId} to ${busId} already exists`);
            return track;
          }
          // Add new send
          return {
            ...track,
            sends: [...sends, { busId, level, preFader }]
          };
        }
        return track;
      });
      return { mixerTracks: newTracks };
    });

    // Notify audio engine to create send routing
    const audioEngine = AudioEngineGlobal.get();
    if (audioEngine && audioEngine.createSend) {
      audioEngine.createSend(trackId, busId, level, preFader);
    }

    settleSolo();
    console.log(`✅ Send added: ${trackId} → ${busId} (level: ${level}, preFader: ${preFader})`);
  },

  /**
   * Route track output exclusively to another track (Submix)
   * Disconnects from Master.
   * @param {string} sourceId - Source track ID
   * @param {string} targetId - Target track/bus ID ('master' for reset)
   */
  routeToTrack: (sourceId, targetId) => {
    // Prevent routing to self
    if (sourceId === targetId || wouldLoop(get().mixerTracks, sourceId, targetId)) return;

    set(state => ({
      mixerTracks: state.mixerTracks.map(track => {
        if (track.id === sourceId) {
          return { ...track, output: targetId };
        }
        return track;
      })
    }));

    // Notify Engine
    const audioEngine = AudioEngineGlobal.get();
    if (audioEngine) {
      if (targetId === 'master') {
        if (audioEngine.routeInsertToMaster) {
          audioEngine.routeInsertToMaster(sourceId);
        }
      } else {
        if (audioEngine.routeInsertToBusExclusive) {
          audioEngine.routeInsertToBusExclusive(sourceId, targetId);
        }
      }
    }
    settleSolo();
    console.log(`🔀 Routed ${sourceId} exclusively to ${targetId}`);
  },

  /**
   * Remove a send from a track
   * @param {string} trackId - Source track ID
   * @param {string} busId - Target bus ID
   */
  removeSend: (trackId, busId) => {
    set(state => {
      const newTracks = state.mixerTracks.map(track => {
        if (track.id === trackId) {
          const sends = track.sends || [];
          return {
            ...track,
            sends: sends.filter(s => s.busId !== busId)
          };
        }
        return track;
      });
      return { mixerTracks: newTracks };
    });

    // Notify audio engine to remove send routing
    const audioEngine = AudioEngineGlobal.get();
    if (audioEngine && audioEngine.removeSend) {
      audioEngine.removeSend(trackId, busId);
    }

    settleSolo();
    console.log(`✅ Send removed: ${trackId} → ${busId}`);
  },

  /**
   * Duck a channel while another one plays: its compressor listens to that one. Without a compressor it gets one.
   * @param {string} trackId - the channel that is ducked
   * @param {string|null} sourceId - the one it listens to, null to end it
   */
  setSidechain: (trackId, sourceId) => {
    if (sourceId && wouldLoop(get().mixerTracks, sourceId, trackId)) return;
    const compressors = (get().mixerTracks.find((t) => t.id === trackId)?.insertEffects || []).filter((fx) => fx.type === 'Compressor');
    const keyed = compressors.find((fx) => fx.settings?.scEnable);
    const key = { scSourceId: sourceId || '', scEnable: sourceId ? 1 : 0 };
    const chosen = keyed || (sourceId && compressors.find((fx) => !fx.bypass));
    if (chosen) get().handleMixerEffectChange(trackId, chosen.id, key);
    else if (sourceId) get().handleMixerEffectAdd(trackId, 'Compressor', key);
  },

  /**
   * Update send level
   * @param {string} trackId - Source track ID
   * @param {string} busId - Target bus ID
   * @param {number} level - New send level (0-1)
   */
  updateSendLevel: (trackId, busId, level) => {
    set(state => {
      const newTracks = state.mixerTracks.map(track => {
        if (track.id === trackId) {
          const sends = track.sends || [];
          return {
            ...track,
            sends: sends.map(s => s.busId === busId ? { ...s, level } : s)
          };
        }
        return track;
      });
      return { mixerTracks: newTracks };
    });

    // Notify audio engine to update send level
    const audioEngine = AudioEngineGlobal.get();
    if (audioEngine && audioEngine.updateSendLevel) {
      audioEngine.updateSendLevel(trackId, busId, level);
    }

    console.log(`✅ Send level updated: ${trackId} → ${busId} (level: ${level})`);
  },

  /**
   * Toggle send pre/post fader mode
   * @param {string} trackId - Source track ID
   * @param {string} busId - Target bus ID
   */
  toggleSendPreFader: (trackId, busId) => {
    let newPreFaderValue = false;

    set(state => {
      const newTracks = state.mixerTracks.map(track => {
        if (track.id === trackId) {
          const sends = track.sends || [];
          return {
            ...track,
            sends: sends.map(s => {
              if (s.busId === busId) {
                newPreFaderValue = !s.preFader;
                return { ...s, preFader: newPreFaderValue };
              }
              return s;
            })
          };
        }
        return track;
      });
      return { mixerTracks: newTracks };
    });

    // Notify audio engine to rebuild send routing
    const audioEngine = AudioEngineGlobal.get();
    if (audioEngine && audioEngine.updateSendPreFader) {
      audioEngine.updateSendPreFader(trackId, busId, newPreFaderValue);
    }

    console.log(`✅ Send pre/post updated: ${trackId} → ${busId} (preFader: ${newPreFaderValue})`);
  },

  /**
   * Set track output routing (insert)
   * @param {string} trackId - Source track ID
   * @param {string} targetId - Target track/bus ID (null for master)
   */
  setTrackOutput: (trackId, targetId) => {
    if (targetId && wouldLoop(get().mixerTracks, trackId, targetId)) return;
    set(state => {
      const newTracks = state.mixerTracks.map(track => {
        if (track.id === trackId) {
          return {
            ...track,
            output: targetId || 'master'
          };
        }
        return track;
      });
      return { mixerTracks: newTracks };
    });

    // Notify audio engine to reroute output
    const audioEngine = AudioEngineGlobal.get();
    if (audioEngine && audioEngine.setTrackOutput) {
      audioEngine.setTrackOutput(trackId, targetId || 'master');
    }

    settleSolo();
    console.log(`✅ Track output set: ${trackId} → ${targetId || 'master'}`);
  },

  // ========================================================
  // === UI ACTIONS (merged from useMixerUIStore) ===
  // ========================================================

  setActiveChannelId: (trackId) => set({ activeChannelId: trackId }),

  toggleChannelExpansion: (trackId) => {
    set(state => {
      const newExpanded = new Set(state.expandedChannels);
      if (newExpanded.has(trackId)) {
        newExpanded.delete(trackId);
      } else {
        newExpanded.add(trackId);
      }
      return { expandedChannels: newExpanded };
    });
  },

  toggleChannelEQ: (trackId) => {
    set(state => {
      const newVisible = new Set(state.visibleEQs);
      if (newVisible.has(trackId)) {
        newVisible.delete(trackId);
      } else {
        newVisible.add(trackId);
      }
      return { visibleEQs: newVisible };
    });
  },

  toggleChannelSends: (trackId) => {
    set(state => {
      const newVisible = new Set(state.visibleSends);
      if (newVisible.has(trackId)) {
        newVisible.delete(trackId);
      } else {
        newVisible.add(trackId);
      }
      return { visibleSends: newVisible };
    });
  },

  setScrollPosition: (position) => set({ scrollPosition: position }),

  // Reset all UI state
  resetMixerUIState: () => set({
    activeChannelId: 'master',
    expandedChannels: new Set(),
    visibleEQs: new Set(),
    visibleSends: new Set(),
    scrollPosition: 0
  })
}));

// ⚡ FIX: Expose store globally to avoid circular dependency with AudioContextService
if (typeof window !== 'undefined') {
  if (!window.__DAWG_STORES__) {
    window.__DAWG_STORES__ = {};
  }
  window.__DAWG_STORES__.useMixerStore = useMixerStore;
  console.log('✅ useMixerStore exposed globally');
}
