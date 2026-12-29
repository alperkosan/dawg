# DAWG plugin component library

The earlier [2025 component specification](https://github.com/alperkosan/dawg/blob/ba32ec319f950b70e733b5b3f401dfef1b16eaf8/docs/PLUGIN_COMPONENT_LIBRARY.md) is historical. The current component API and style constraints are maintained in:

- [Faceplate kit README](../client/src/components/plugins/kit/README.md)
- [Kit exports](../client/src/components/plugins/kit/index.js)
- [Shared controls README](../client/src/components/controls/README.md)
- [Current compressor UI example](../client/src/components/plugins/effects/AdvancedCompressorUI_V2.jsx)
- [Result component guidance](../client/src/components/plugins/kit/result/README.md)

Use current exported component props from source. Reuse controls, store bindings and shared drawing primitives; avoid deprecated component names or new visual styles that conflict with the kit. Confirm the target effect's actual UI and minimum window size in plugin lab.
