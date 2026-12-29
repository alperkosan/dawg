# DAWG effect presets

The old [mode/barrel-import guide](https://github.com/alperkosan/dawg/blob/ba32ec319f950b70e733b5b3f401dfef1b16eaf8/client/src/config/presets/README.md) is retired. There is no active `config/presets/index.js` barrel or old saturator/compressor mode preset file at the reviewed revision.

## Current contract

The [plugin registry](../pluginConfig.jsx) imports named preset arrays directly from individual files. For example:

- [Compressor presets](./compressorPresets_simple.js) export `compressorPresets`.
- [Saturator presets](./saturatorPresets_simple.js) export `saturatorPresets`.
- [Delay presets](./delayPresets.js) use their own effect-specific rules and compatibility handling.

A typical direct-parameter preset carries `id`, `name`, `category`, `description`, `tags`, `author` and a `settings` object using the processor's actual parameter keys/units. Some effects use effect-specific rules, defaults or compatibility helpers; follow the existing effect instead of inventing a universal mode abstraction.

## When adding or editing a preset

1. Inspect the target definition in [pluginConfig.jsx](../pluginConfig.jsx), [EffectRegistry](../../lib/audio/EffectRegistry.js) and its processor.
2. Match parameter names, ranges and units. Preserve explicit zero/false values; do not guess defaults.
3. Add the preset to the existing effect-specific exported array and import that array directly if a new definition is needed. Do not recreate the removed barrel.
4. Verify the UI preset selector, actual sound/control behavior, saved/reopened state, and export parity if affected. [Plugin kit](../../components/plugins/kit/README.md) provides the active UI/test guidance.
