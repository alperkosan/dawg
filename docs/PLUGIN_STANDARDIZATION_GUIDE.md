# DAWG plugin standardization

The [2025 v2 standardization document](https://github.com/alperkosan/dawg/blob/ba32ec319f950b70e733b5b3f401dfef1b16eaf8/docs/PLUGIN_STANDARDIZATION_GUIDE.md) is historical, not a mandatory build contract. Current UI conventions live in the [faceplate kit](../client/src/components/plugins/kit/README.md). Current effects may use different shells; choose the actual target implementation.

- [pluginConfig.jsx](../client/src/config/pluginConfig.jsx): UI component, type, default settings, factory presets and sizes.
- [EffectRegistry.js](../client/src/lib/audio/EffectRegistry.js): DSP worklet, registration and parameter mapping.
- [Preset guide](../client/src/config/presets/README.md): current effect-specific preset exports.
- [Current kit exports](../client/src/components/plugins/kit/index.js) and [compressor example](../client/src/components/plugins/effects/AdvancedCompressorUI_V2.jsx): store-backed UI and meter/drawing integration.
- [RenderEngine](../client/src/lib/audio/RenderEngine.js): offline rendering effect application; validate parity rather than assuming the live graph and export are identical.

Every visible control must change the intended sound, and its key, type, range, unit and default must agree across the actual processor, registry, UI and preset. Respect existing bypass/reset/automation behavior and verify serialisation. Do not resurrect retired APIs from the historical guide.
