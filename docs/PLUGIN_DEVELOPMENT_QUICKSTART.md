# DAWG plugin development quickstart

Use the [current faceplate kit](../client/src/components/plugins/kit/README.md) and existing effect source; the [2025 tutorial](https://github.com/alperkosan/dawg/blob/ba32ec319f950b70e733b5b3f401dfef1b16eaf8/docs/PLUGIN_DEVELOPMENT_QUICKSTART.md) is historical and its times, templates and APIs are not current.

1. Identify the real effect type in [pluginConfig](../client/src/config/pluginConfig.jsx) and [EffectRegistry](../client/src/lib/audio/EffectRegistry.js).
2. Follow the target processor's actual parameterDescriptors, effect-specific rules and message contract. Keep UI, registry, worklet and [presets](../client/src/config/presets/README.md) in sync.
3. For a new kit-based UI, inspect [AdvancedCompressorUI_V2](../client/src/components/plugins/effects/AdvancedCompressorUI_V2.jsx) and the kit exports. Reuse the store-backed controls, signal drawing and Faceplate rather than an obsolete container.
4. In the dev environment follow the plugin kit's plugin-lab instructions. Test the default and minimum window size, actual changes to the sound, preset/save/reopen, bypass and automation where supported. Verify live/offline operation if the effect changes export behavior.

See [standardization](./PLUGIN_STANDARDIZATION_GUIDE.md) and [component library](./PLUGIN_COMPONENT_LIBRARY.md).
