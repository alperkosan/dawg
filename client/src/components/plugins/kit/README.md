# DAWG faceplates

How every effect window is built. Reference: `effects/AdvancedCompressorUI_V2.jsx`.

## The look

Each plugin is a flat painted metal plate in its own colour (`plates.js`) with one dark screen (`D.SCREEN`; soft, not black). Plate and screen are the same in every theme.
Lettering is ink (or bone on dark plates). On the screen everything is bone.
**Red (`D.HIT`) has one meaning: what the plugin is doing to the sound right now** (gain removed,
harmonics added, the peak being clipped). Never use red for decoration, selection or a static curve.

Not allowed: gradients, glows, blur, shadows, bordered cards or boxes, badges, model codes, slogans,
emoji, all-caps labels, monospace, other colours, text under 12px, static filler such as an
"info" panel that repeats knob values.

## The window

`Faceplate` = header (bypass, name, presets, undo/redo, reset, A/B, window buttons), screen, deck.

- Size: at most about 880 x 520 initially, and nothing cut off or overlapping at `minSize`.
- **Screen**: one picture that shows what this plugin does, in this plugin's own way, big enough to read
  at a glance. The main parameters are draggable on it (`handles`). It moves with the real sound and still
  explains the setting in silence. A stranger should recognise the plugin from its screen alone.
- **Deck**: the one or two controls people reach for first are `size="l"`, on the left. Then the rest in
  the order they are used. Mix (and output) always sit last in `<Group end>`.
  At most about 8 controls in view; put rarely used ones on a second page (`pages`).
- Words: sentence case, what a producer would say ("Release", "Low cut", "Stereo link"). Values with real
  units through `U`. Disable a control (`disabled`) while its mode is off.

## The code

```jsx
const p = usePlugin(props);            // p.v.<param>, p.set(key, value), p.set({...}), p.bind(key), p.defaults
const signal = useSignal(p);           // output: signal.freq(), .binHz, .wave(), .peak(), inside draw() only
useNodeMessages(p.effectNode, (m) => { meter.current = m; });   // keep in a ref, never in state

<Faceplate plugin={p} screen={<Screen draw={draw} handles={handles} label="..." />}>
  <Group><Dial size="l" label="Threshold" min={-60} max={0} unit={U.db} {...p.bind('threshold')} /></Group>
  <Group end><Dial label="Mix" min={0} max={1} unit={U.pct} {...p.bind('wet')} /></Group>
</Faceplate>
```

- No local copies of parameters, no React state per frame. The store is the source of truth.
- Frequencies and times use `curve="log"`. `min`/`max` equal the processor's range (or a useful part of it).
- `draw(ctx, w, h, now)` works in CSS pixels. Helpers are in `draw.js` (`D.*`). Allocate little per frame.
- In `pluginConfig.jsx` set `plate: true`, `initialSize` and `minSize`.
- Need something the kit lacks? Compose it in the plugin's own file with the kit's CSS variables
  (`--ink`, `--plate`, `--soft`, `--quiet`, `--bone`, `--screen`) and class prefix `fp-`.

## No dead knobs

Every visible control must change the sound, and names, ranges and defaults must agree in: the processor's
`parameterDescriptors`, `EffectRegistry.js`, `pluginConfig.jsx` and `config/presets/*`.

## Trying it

With the dev server running: `/plugin-lab.html?fx=Limiter` shows one plugin with its real processor and a
test loop. `&min=1` uses the minimum size, `&set={"wet":0.5}` starts with settings, `&sound=1` is audible.
