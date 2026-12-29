# DAWG feature map

**Source snapshot:** 2026-12-29, [`ba32ec3`](https://github.com/alperkosan/dawg/commit/ba32ec319f950b70e733b5b3f401dfef1b16eaf8).
This is a code-backed navigation map, not an exhaustive product feature list or a release/QA sign-off.
The [previous feature report](https://github.com/alperkosan/dawg/blob/ba32ec319f950b70e733b5b3f401dfef1b16eaf8/docs/FEATURES.md) is historical; its migration counts and plans are not current.

> For agents: verify the current implementation, UI entry point, saved state and audio/export behavior before claiming a feature exists, is missing, or is complete. The source at the working revision takes precedence over old plans and archived docs.

| Area | Source entry points | What the source establishes |
| --- | --- | --- |
| Channel Rack | [ChannelRack](../client/src/features/channel_rack/ChannelRack.jsx), [UnifiedGridCanvas](../client/src/features/channel_rack/UnifiedGridCanvas.jsx) | Instrument rows, pattern notes and shared step-grid editing. |
| Piano Roll v7 | [PianoRoll](../client/src/features/piano_roll_v7/PianoRoll.jsx), [useNoteInteractionsV3](../client/src/features/piano_roll_v7/hooks/useNoteInteractionsV3.js), [Toolbar](../client/src/features/piano_roll_v7/components/Toolbar.jsx) | Current interaction hook, note selection/editing and transform controls; check individual tool wiring. |
| Arrangement | [ArrangementPanelV2](../client/src/features/arrangement_v2/ArrangementPanelV2.jsx) | Song arrangement, pattern and audio-clip interaction source. |
| Patterns and playback | [useArrangementStore](../client/src/store/useArrangementStore.js), [PlaybackManager](../client/src/lib/core/PlaybackManager.js) | Pattern state and transport/scheduling wiring. |
| Instruments | [InstrumentFactory](../client/src/lib/audio/instruments/InstrumentFactory.js), [SingleSampleInstrument](../client/src/lib/audio/instruments/sample/SingleSampleInstrument.js), [MultiSampleInstrument](../client/src/lib/audio/instruments/sample/MultiSampleInstrument.js), [VASynthInstrument](../client/src/lib/audio/instruments/synth/VASynthInstrument.js), [ZenithSynthInstrument](../client/src/lib/audio/instruments/synth/ZenithSynthInstrument.js) | Sample and multi-sample engines, synth engines, layering, preview and playback. |
| Synth sound design | [synthPages](../client/src/features/instrument_editor/panel/synthPages.jsx), [WavetableBank](../client/src/lib/audio/synth/WavetableBank.js), [synthPatch](../client/src/lib/audio/synth/synthPatch.js) | Oscillators, user-wave import, morph, filter/envelope and modulation patch data. Inspect the selected synth type for supported controls. |
| Mixer and effects | [Mixer](../client/src/features/mixer/Mixer.jsx), [pluginConfig](../client/src/config/pluginConfig.jsx), [EffectRegistry](../client/src/lib/audio/EffectRegistry.js), [EffectService](../client/src/lib/core/services/EffectService.js), [faceplate kit](../client/src/components/plugins/kit/README.md) | UI registry, worklet implementations, effect routing and plugin design. Do not use a hard-coded count or an old migration checklist. |
| Automation | [songAutomation](../client/src/lib/automation/songAutomation.js), [targets](../client/src/lib/automation/targets.js), [AutomationStage](../client/src/lib/automation/AutomationStage.js) | Arrangement automation clip data, curve evaluation, targets and runtime hooks. Check each specific control and export path. |
| Export | [RenderEngine](../client/src/lib/audio/RenderEngine.js) | Offline render, effect-chain and output paths. Real-time/offline parity and supported export formats require separate verification. |
| AI Instrument | [AIInstrumentPanel](../client/src/features/ai_instrument/AIInstrumentPanel.jsx) | UI source exists; check actual service/provider integration before claiming generation is available. |
| Sessions | [Session design](./features/DAWG_SESSIONS.md) | Session documentation; verify current role/routing implementation and deployment before making availability claims. |

## Update rule

- Link code paths that exist at the current revision.
- Separate static code evidence from runtime-tested behavior. Keep planned or rejected options in dated design/analysis notes, not in this feature map as if implemented.
- Use [the documentation hub](./README.md) and [file index](./system_index/file_index.md) for orientation.
