# Pulling the result

Pressure uses the existing Faceplate and mixer settings. The front screen has no parameter state of its own.

- `capture.js` follows the insert clock in `songTempo`. `public/worklets/result/tap.js` batches the input and optional key before detection. Frame counts place audio on the grid even if paint or message delivery is late.
- `session.js` owns one tap and one lazy Worker per live node. A bare mixer Add marks its exact settings object once. A load, preset or edit replaces that identity. A worker reply goes through the mixer only on first fit or explicit acceptance. The window checkpoints the same change that the project command manager records.
- `Picture.jsx` draws on resize or changed data. `Result.jsx` supplies the two handles, outcome sentence, character auditions, Before and Detail. The display uses the measured output, including the effect of manual settings.
- The module Worker lives beside the worklet in `public/worklets/result` to import the shipped processor directly. `offline.js` installs its registration shim in the Worker only. `solve.js` measures successive renders and resumes the preview on release. Only ordinary settings are saved. Comparison gain and dry monitoring are temporary port messages.

Run `npx vitest run tests/worklets/compressorResult.test.js tests/project/compressorWindow.test.jsx` from client. The first three targets are from deneme-3. The other checks cover keys, the full loop, simultaneous cut and lift, five characters and Before. The fixtures use DAWG's own samples at the test tempo.
