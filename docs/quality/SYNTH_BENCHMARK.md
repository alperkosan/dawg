# SQB v1 — synth-first quality foundation

This first increment is deliberately a **PCM smoke test**, not a full synthesis quality benchmark or a human quality score. It uses the exact shipped factory inventory, resolves current and legacy voicing, builds elementary role-specific MIDI schedules, and renders the real DAWG Nova/Volt instrument wrappers into stereo OfflineAudioContext. It does not edit any preset or saved project.

## Run

From `client/` (existing npm dependencies installed, Node 20.19+/22.12+; Chrome/Chromium installed for PCM):
```sh
npm test -- tests/quality/synthSmoke.test.js
npm run quality:synth -- --inventory
npm run quality:synth -- --pilot --mode both --repeat 2
npm run quality:synth -- --preset "Crystal FM Keys" --mode both --repeat 2
npm run quality:synth -- --engine vasynth --rate 44100
npm run quality:synth -- --all --mode FACTORY
```

Default: 12 sentinel presets, 48 kHz, current voicing, FACTORY, one render each. `--voicing 0` measures legacy path separately. `--browser /path/to/chrome` or `SQB_CHROME` selects executable; `--timeout` seconds (default 600), `--out` report path. Chromium is started with a fresh temporary browser profile and a loopback-only Vite instance; reports default to `client/.dawg-logs/quality/`. No extra dependencies. Use normal browser at `http://localhost:5173/quality/synth.html` with the usual local Vite dev server if headless is unavailable, then click render and save JSON. Query parameters: pilot=0 to scan all, engine=zenith or vasynth, preset=<exact name>, rate, voicing, mode, repeat.

## What is measured

- Inventory uses ZENITH_SYNTH_PRESETS/VA_SYNTH_PRESETS plus exact bank membership, no aliases/fallback/community, no hardcoded count. Unknown name fails closed. Legacy/current patches resolved independently, macro-resolved engine patch and fixture hash captured.
- Role+voice mode selects a fixed MIDI fixture, pre-roll and fixed tail. Same fixture hash required to compare; FX smoke fixture is generic, not a substitute for riser/impact-specific listening. Event trace checks active-note bookkeeping, **not** sample-accurate audible event proof.
- FACTORY = wrapper output with factory effects/trim; PRE_FX = instrument masterGain before internal FX/limiter/trim. Direct instrument path; no DAWG RenderEngine transport/export/ADC parity, no full voice-stealing/cap testing (offline wrappers differ from live), no realtime workload evidence.
- Raw full-buffer sample peak, RMS, DC, stereo correlation, crest, starting fixed-threshold crossing and last 100 ms tail. Existing mixMeasure meter output is labeled unvalidated diagnostic estimates; not independently validated true peak or LUFS compliance. Full-scale float samples and tails warn; confirmed silent/non-finite output, engine caught errors and note-state mismatch fail smoke. A PASS asserts these limited checks only.
- SHA-256 uses stereo planar f32le PCM, exact fixture/patch hashes; repeat option reports exact hash equality/difference, not an assertion of perceptual equivalence. Browser/version, source commit/worktree state, sample rate and mode accompany evidence. No exported WAV or blind listening pack yet.
- Status and exit codes: 0 = inventory or complete smoke PASS, 1 = one or more render/measurement FAIL/ERROR, 2 = repeat hash differs (if otherwise pass), 3 = runner incomplete/error. `humanScore:null`, `approval:null`, engine/preset gate INCOMPLETE in all smoke rows, even if smoke passes. Do not publish presets based on these results.

## Next increments

1. Full real production RenderEngine path + real-time engine parity, then source/worklet dependency hashes and ADC.
2. Isolated oscillator/tuning/aliasing/filter/FM/drive/modulation/ADSR probes and synthetic/EBU meter vector validation; role-specific range/velocity and performance tests.
3. Lossless PCM artifacts, gain match and sealed randomized A/B against qualified owned references with identical fixture hashes.
4. Human-only SQB rubric and release gate; do not invent quality scores, preferences or approvals.

Test priority: all factory presets receive objective smoke; the twelve pilot presets cover representative FM, morph, transient, mono glide, unison, pad, modulation, bass and FX. This is a coverage selection, not a quality ranking. Existing drum QA remains separate.
