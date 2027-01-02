# Working on DAWG

DAWG is a studio in the browser (`client/`) with a server for accounts and projects (`server/`). Work in a worktree of your own, commit there, and push or deploy only when Alper says so.

## Measure with DAWG, not beside it

Before you write a script that measures a sound, look at `client/scripts/studio/README.md`. `npm run studio -- <command>` (in `client/`) opens a project in the real studio without windows and answers what a remake or a mix asks: tempo and bars, notes on every step, what a drum hit is made of, and what differs from a reference, on which step, in which range and in which of the channels. People see the same numbers in the plugins under "Meters" in the effect picker: Spectrum, Spectrogram, Loudness, Stereo field, Scope.

- Something it cannot answer is a gap in DAWG. Add it to `client/src/lib/listening` with a test on a sound whose answer is known, show it in a meter plugin if a person would want to see it too, give it a command, and use that. Do not copy an older private script.
- Change a sound with what a user has: channel effects, the EQ with its dynamic bands and sidechain, envelopes, automation. When that is not enough, say what is missing instead of working around it outside.
- Measured is not heard. Say which of the two you did.

## Tests

`npx vitest run` in `client/`. Run the folders you touched while you work (`npx vitest run tests/mixer`), all of it before you hand over. Sound is tested by sound: render it, measure it.
