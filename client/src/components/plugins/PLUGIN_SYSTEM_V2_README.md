# DAWG plugin development — current entry points

The earlier PluginContainerV2 integration guide described retired code. Its full [historical snapshot](https://github.com/alperkosan/dawg/blob/ba32ec319f950b70e733b5b3f401dfef1b16eaf8/client/src/components/plugins/PLUGIN_SYSTEM_V2_README.md) remains in Git history; do not follow its imports, example components or migration counts.

## Current architecture

- [Faceplate kit](./kit/README.md): current UI principles, Screen/Faceplate controls, usePlugin, signal and testing guidance.
- [Plugin UI registry](../../config/pluginConfig.jsx): available definitions, UI components, defaults, factory presets and window sizes.
- [Effect registry](../../lib/audio/EffectRegistry.js): worklet identity, parameters and loading.
- [Compressor UI](./effects/AdvancedCompressorUI_V2.jsx): current kit-based implementation example.
- [Preset guide](../../config/presets/README.md): current preset file contract.
- [Plugin Quickstart](../../../../docs/PLUGIN_DEVELOPMENT_QUICKSTART.md) and [standardization](../../../../docs/PLUGIN_STANDARDIZATION_GUIDE.md).

Use the current registry entry to identify a plugin’s actual UI/processor. Do not create a new generic PluginContainerV2; the previous implementation was removed. Not every older plugin uses the same shell; follow the current implementation for the target effect.
