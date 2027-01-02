#!/usr/bin/env node
/** DAWG's ears and measuring tools from the command line. See README.md. The numbers come from src/lib/listening, as in the studio. */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { RANGES, compareSongs, findPlace } from '../../src/lib/listening/compare.js';
import { STEPS, barsIn, findGrid, placeOf, secondOf, stepSeconds } from '../../src/lib/listening/grid.js';
import { hitShape } from '../../src/lib/listening/hits.js';
import { OCTAVES, REGIONS, readMeters } from '../../src/lib/listening/meters.js';
import { notesOf, stepNotes } from '../../src/lib/listening/notes.js';
import { hzOf, nameOf, readNote, spell } from '../../src/lib/listening/pitch.js';
import { soundMap } from '../../src/lib/listening/soundMap.js';
import { followTone, tonesIn } from '../../src/lib/listening/tones.js';
import { checkProject } from './check.mjs';
import { readSound, writeSound } from './wav.mjs';

const HELP = `npm run studio -- <command> ...

  grid    <sound>                            tempo, first bar, how sure that is
  look    <sound> [--bars 5-8]               a picture of it: pitch against bars, PNG
  notes   <sound> --bars 5-8                 which notes sound on which step
  meters  <mine> [<reference>] [--bars 5-8]  what Spectrum, Loudness and Stereo field show, side by side; --channel Bass for one
                                             channel of a project
  hits    <sound> --steps 4,12 [--bars 5-20] what a drum hit is made of, ms by ms, and how late it is
  tone    <sound> --note A1 --at 5.0,7.8     how one tone goes on: overtones, glide, decay
  render  <project.json> [--bars 5-8]        the project as the studio plays it, and every channel of it
  compare <mine> <reference> [--bars 5-8]    what differs, the most audible first: on which step, in which range,
                                             which of my channels. Meters side by side, notes, timing and a picture of it

  <mine>: a project.json (is rendered), a folder that "render" made, or a sound.
  --bpm 82.04 --start 0.71     the grid of <sound> or <reference>, when you know it better than it is found
  --my-bpm, --my-start         the same for <mine> when it is a sound
  --reference-bar 17           the bar of the reference that the first of --bars is compared with (default: found by ear)
  --range C1-C5                notes shown, for look and compare      --out folder    for what is written
  --channel Bass               notes, hits, tone and meters of one channel, when <sound> is a folder that "render" or "compare" made
                               (its bars keep their numbers; hits also takes --bars 5,7,9)
  --no-picture                 compare without starting a browser     --json          everything as data
Bars count from 1, steps from 0 to 15. 5.8 is step 8 of bar 5.`;

process.env.BROWSERSLIST_IGNORE_OLD_DATA = '1';
const { values: flags, positionals: [command, ...names] } = parseArgs({
  allowPositionals: true,
  options: Object.fromEntries(['bars', 'bpm', 'start', 'my-bpm', 'my-start', 'reference-bar', 'steps', 'note', 'at', 'range', 'out', 'channel'].map((n) => [n, { type: 'string' }]).concat([['json', { type: 'boolean' }], ['no-picture', { type: 'boolean' }], ['help', { type: 'boolean' }]])),
});

const say = (...lines) => { if (!flags.json) console.log(lines.join('\n')); };
const fixed = (v, n = 1) => (v === null || Number.isNaN(v) ? '-' : v.toFixed(n));
const signed = (v, n = 1) => `${v > 0 ? '+' : ''}${v.toFixed(n)}`;
const hertz = (hz) => (hz >= 1000 ? `${+(hz / 1000).toFixed(1)}k` : String(Math.round(hz)));
const need = (what, why) => { if (what === undefined) throw new Error(why); return what; };
const number = (flag) => { if (flags[flag] === undefined) return null; const v = Number(flags[flag]); if (!Number.isFinite(v)) throw new Error(`--${flag} needs a number`); return v; };
const list = (text) => text.split(',').map(Number);

function barsOf(most, usual = null) {
  if (!flags.bars) return usual || [1, most];
  const [a, b = a] = flags.bars.split('-').map(Number);
  if (!(a >= 1 && b >= a)) throw new Error('--bars looks like 5-8');
  return [a, b - a + 1];
}
function gridFor({ channels, rate }, bpm, start) {
  if (bpm !== null && start !== null) return { bpm, start };
  const grid = findGrid(channels, rate, { bpm });
  return start === null ? grid : { ...grid, start };
}
const soundGrid = (sound) => gridFor(sound, number('bpm'), number('start'));
const channelOf = (made) => {
  if (!flags.channel) return null;
  const wanted = flags.channel.toLocaleLowerCase('tr'), found = made.channels.find((c) => c.name.toLocaleLowerCase('tr') === wanted) || made.channels.find((c) => c.name.toLocaleLowerCase('tr').includes(wanted));
  if (!found) throw new Error(`No channel like that. There are: ${made.channels.map((c) => c.name).join(', ') || 'none (give --bars)'}`);
  return found;
};
/** A sound with its bars: a file, or what "render" made, there all of it or one --channel, and its bars keep their numbers. */
function openSound(file) {
  if (!fs.existsSync(file)) throw new Error(`No such file: ${file}`);
  if (!fs.statSync(file).isDirectory()) { if (flags.channel) throw new Error('--channel is for a project or a render'); const sound = readSound(file); return { sound, grid: soundGrid(sound) }; }
  const made = readRender(file), channel = channelOf(made);
  return { sound: channel ? made.sounds.get(channel.id) : made.sound, grid: { bpm: made.bpm, start: made.start }, usual: [made.bar, made.bars] };
}
/** --bars as a list: 5-8 or 5,7,9 or both. */
const eachBar = (usual) => { if (!flags.bars) return usual; return flags.bars.split(',').flatMap((part) => { const [a, b = a] = part.split('-').map(Number); if (!(a >= 1 && b >= a)) throw new Error('--bars looks like 5-8 or 5,7,9'); return Array.from({ length: b - a + 1 }, (_, i) => a + i); }); };
function folder(name) { const out = path.resolve(flags.out || path.join('studio-out', name)); fs.mkdirSync(out, { recursive: true }); return out; }
const stem = (file) => path.basename(file).replace(/\.[^.]+$/, '');
const lengthOf = ({ channels, rate }) => channels[0].length / rate;
const describe = (g) => `${g.bpm.toFixed(3)} bpm, bar 1 begins at ${g.start.toFixed(4)} s`;

async function inStudio(use) {
  const { openStudio } = await import('./page.mjs'), studio = await openStudio();
  try { return await use(studio); } finally { await studio.close(); }
}
const mapFor = (sound, grid, bar, bars) => { const long = bars * STEPS * stepSeconds(grid), from = secondOf(grid, bar); return soundMap(sound.channels, sound.rate, { from, to: from + long, step: Math.max(0.005, long / 1400) }); };
function rangeOf(usual) { if (!flags.range) return usual; const [low, high] = flags.range.split(/-(?=[a-g\d])/i).map(readNote); if (low === null || high === null || !(high > low)) throw new Error('--range looks like C1-C5'); return { low, high }; }

/** Renders a project, all of it or some bars, and writes what came out. */
async function renderProject(studio, file, [bar, bars] = [1, null], out = null) {
  const read = JSON.parse(fs.readFileSync(file, 'utf8')), project = read.project_data || read, { bpm, seconds, channels } = await studio.open(project), doubts = checkProject(project, await studio.effects());
  if (doubts.length) console.error(`Settings that are probably not what was meant:\n  ${doubts.slice(0, 12).join('\n  ')}${doubts.length > 12 ? `\n  and ${doubts.length - 12} more` : ''}`);
  const count = bars ?? barsIn({ bpm, start: 0 }, seconds), grid = await studio.gridFor(bar, count), part = bars ? [secondOf(grid, bar), secondOf(grid, bar + count) + 0.25] : null;
  // All channels of a whole song would not fit into memory
  const { mix, channels: sounds } = await studio.render(part, count * STEPS * stepSeconds(grid) < 75), names = new Map(channels.map((c) => [c.id, c]));
  const made = { bpm: grid.bpm, start: grid.start - (part ? part[0] : 0), bar, bars: count, seconds, channels: [...sounds.keys()].map((id) => ({ ...names.get(id), id, name: names.get(id)?.name || id })) };
  if (out) {
    writeSound(path.join(out, 'mix.wav'), mix);
    made.channels.forEach((c, i) => { c.file = `${String(i + 1).padStart(2, '0')}-${c.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || c.id}.wav`; writeSound(path.join(out, c.file), sounds.get(c.id)); });
    fs.writeFileSync(path.join(out, 'part.json'), JSON.stringify(made, null, 2));
  }
  const trouble = [...new Set(studio.said)].filter((line) => /not (be )?(loaded|found|registered)|failed|missing/i.test(line) && !/WASM Audio Engine/.test(line)).slice(0, 6);
  if (studio.blocked.size) console.error(`Warning: sounds that are not on this computer were not loaded, so they are missing here:\n  ${[...studio.blocked].filter((u) => !/fonts\.|\/api/.test(u)).slice(0, 8).join('\n  ')}`);
  if (trouble.length) console.error(`The studio said:\n  ${trouble.join('\n  ')}`);
  return { ...made, sound: mix, sounds };
}
function readRender(dir) {
  const made = JSON.parse(fs.readFileSync(path.join(dir, 'part.json'), 'utf8'));
  return { ...made, sound: readSound(path.join(dir, 'mix.wav')), sounds: new Map(made.channels.filter((c) => c.file).map((c) => [c.id, readSound(path.join(dir, c.file))])) };
}

const stretchOf = ({ channels, rate, grid, bar, bars }) => ({ rate, channels: channels.map((c) => c.subarray(Math.max(0, Math.round(secondOf(grid, bar) * rate)), Math.round(secondOf(grid, bar + bars) * rate))) });

/** The readings of one or two sounds under each other, with what the first has more. Nothing is judged: that is for whoever reads it. */
function sideBySide(sounds) {
  const row = (name, unit, of, digits = 1) => { const values = sounds.map(([, m]) => of(m)), known = values.every((v) => Number.isFinite(v)); return `  ${name.padEnd(24)}${values.map((v) => (Number.isFinite(v) ? v.toFixed(digits) : '-').padStart(11)).join('')}${values.length > 1 ? (known ? signed(values[0] - values[1], digits) : '').padStart(11) : ''}  ${unit}`; };
  const level = (m) => (sounds.length > 1 ? m.loudness.integrated : 0); // two sounds are only alike in tone when they are equally loud
  return [
    `  ${''.padEnd(24)}${sounds.map(([name]) => name.slice(0, 10).padStart(11)).join('')}${sounds.length > 1 ? 'mine has'.padStart(11) : ''}`,
    row('Integrated', 'LUFS', (m) => m.loudness.integrated), row('Loudness range', 'LU', (m) => m.loudness.range), row('True peak', 'dBTP', (m) => m.loudness.truePeak), row('PLR, room for the hits', 'dB', (m) => m.loudness.plr),
    `Spectrum, average of each octave${sounds.length > 1 ? ', against the loudness of its own song' : ''}`, ...OCTAVES.map((hz, i) => row(`${hertz(hz)} Hz`, 'dB', (m) => m.spectrum.octaves[i] - level(m))), row('Slope', 'dB/oct', (m) => m.spectrum.slope, 2),
    'Dynamics, how far loud moments stand above the average: small is pressed flat', ...OCTAVES.map((hz, i) => row(`${hertz(hz)} Hz`, 'dB', (m) => m.dynamics[i])),
    'Stereo, correlation: 1 is mono, below 0 is lost in mono', row('All', '', (m) => m.stereo.correlation, 2), ...REGIONS.map(([a, b], i) => row(`${hertz(a)}-${hertz(b)} Hz`, '', (m) => m.stereo.regions[i].correlation, 2)), row('Sides against middle', 'dB', (m) => m.stereo.width), row('Left louder by', 'dB', (m) => m.stereo.balance),
  ];
}

const commands = {
  async meters([own, other]) {
    need(own, 'meters needs a project, a folder that "render" made, or a sound');
    const isProject = /\.json$/i.test(own), made = isProject ? await inStudio((studio) => renderProject(studio, own, flags.bars ? barsOf(0) : [1, null])) : fs.statSync(own).isDirectory() ? readRender(own) : null, sounds = [];
    if (flags.channel && !made) throw new Error('--channel is for a project or a render');
    const channel = made && channelOf(made);
    const cut = (sound, grid) => { if (!flags.bars) return sound; const [bar, bars] = barsOf(0); return stretchOf({ ...sound, grid, bar, bars }); };
    if (made) sounds.push([channel?.name || 'mine', readMeters(cut(channel ? made.sounds.get(channel.id) : made.sound, { bpm: made.bpm, start: made.start }))]);
    else { const sound = readSound(own); sounds.push(['mine', readMeters(cut(sound, flags.bars && gridFor(sound, number(other ? 'my-bpm' : 'bpm'), number(other ? 'my-start' : 'start'))))]); }
    if (other) { const sound = readSound(other); sounds.push(['reference', readMeters(cut(sound, flags.bars && soundGrid(sound)))]); }
    say(...sideBySide(sounds), `Tones that stand out: ${sounds.map(([name, m]) => `${name}: ${m.spectrum.tones.map((t) => `${hertz(t.hz)} Hz ${spell(t.note, 10)} ${t.level.toFixed(0)}`).join(', ') || 'none'}`).join('\n                      ')}`);
    return Object.fromEntries(sounds);
  },

  grid([file]) {
    const sound = readSound(need(file, 'grid needs a sound')), grid = soundGrid(sound), { sure } = grid;
    say(describe(grid), `${barsIn(grid, lengthOf(sound))} bars, ${fixed(lengthOf(sound), 2)} s. ${sound.channels.length < 2 || sound.channels[0].every((v, i) => v === sound.channels[1][i]) ? 'Mono.' : 'Stereo.'}`);
    if (sure) say(
      `Strays from this grid by ${fixed(grid.drift)} ms at most${grid.hand === null ? '' : `, snares by ${fixed(grid.hand)} ms`}.`,
      `Other tempos that fit: ${grid.others.filter((b) => Math.abs(b - grid.bpm) > 1).join(', ')}.`,
      sure.tempo < 1 ? 'Unsure of the tempo: no clear snares on 2 and 4. Check it against the picture of "look".' : 'The snares on 2 and 4 are clear (half or double time is a matter of writing).',
      sure.bar < 1.1 ? `Unsure which beat is the first: it may be two beats later, --start ${(grid.start + 8 * stepSeconds(grid)).toFixed(4)}.` : 'The first beat is told by the changes of harmony.',
    );
    return grid;
  },

  async look([file]) {
    const sound = readSound(need(file, 'look needs a sound')), grid = soundGrid(sound), [bar, bars] = barsOf(0, [1, 4]), out = path.join(folder(stem(file)), `look-${bar}-${bar + bars - 1}.png`);
    const view = { bar, bars, ...rangeOf({ low: 24, high: 128 }) };
    fs.writeFileSync(out, await inStudio((studio) => studio.paint([{ title: `${stem(file)}  ${grid.bpm.toFixed(2)} bpm`, view, sound: { map: mapFor(sound, grid, bar, bars), grid, bar } }], 1600, 800)));
    say(describe(grid), out);
    return { grid, picture: out };
  },

  notes([file]) {
    const { sound, grid, usual } = openSound(need(file, 'notes needs a sound')), [bar, bars] = barsOf(0, usual || [1, 4]);
    const steps = stepNotes(soundMap(sound.channels, sound.rate, { from: secondOf(grid, bar), to: secondOf(grid, bar + bars) + 0.2 }), grid, bar, bars), floor = Math.max(...steps.flatMap((s) => [...s])) - 34;
    say(describe(grid), 'step  the strongest notes with their dB; in brackets what is probably an overtone');
    const found = steps.map((levels, i) => ({ bar: bar + Math.floor(i / STEPS), step: i % STEPS, notes: notesOf(levels, { floor }).slice(0, 8) }));
    for (const { bar: b, step, notes } of found) say(`${`${b}.${step}`.padEnd(6)}${notes.map(({ note, level, over }) => { const t = `${nameOf(note)} ${level.toFixed(0)}`; return over === null ? t : `(${t})`; }).join('  ')}`);
    return { grid, steps: found };
  },

  hits([file]) {
    const { sound, grid, usual } = openSound(need(file, 'hits needs a sound')), wanted = eachBar(usual ? Array.from({ length: usual[1] }, (_, i) => usual[0] + i) : Array.from({ length: barsIn(grid, lengthOf(sound)) }, (_, i) => i + 1)), steps = list(need(flags.steps, 'hits needs --steps, such as 4,12'));
    const shape = hitShape(sound.channels, sound.rate, wanted.flatMap((bar) => steps.map((s) => secondOf(grid, bar, s))));
    if (!shape) throw new Error('There is no sound at these steps');
    say(describe(grid), `${shape.count} hits, the median of them in dB. Begins ${shape.late === null ? 'nowhere clearly' : `${signed(shape.late)} ms from the step, strays ${fixed(shape.hand)} ms`}. Sides against middle ${shape.width <= -60 ? 'none (mono)' : `${fixed(shape.width)} dB`}.`);
    say(`${'Hz \\ ms'.padEnd(13)}${shape.moments.map((m) => String(m).padStart(5)).join('')}   strays`);
    shape.ranges.forEach(([a, b], r) => say(`${`${hertz(a)}-${hertz(b)}`.padEnd(13)}${shape.level[r].map((v) => v.toFixed(0).padStart(5)).join('')}   ${fixed(shape.strays[r])}`));
    say(`Tones after 30 ms: ${shape.tones.map((t) => `${hertz(t.hz)} Hz ${spell(t.note)} ${t.level.toFixed(0)} dB`).join(', ') || 'none'}`);
    return { grid, ...shape };
  },

  tone([file]) {
    const { sound, grid } = openSound(need(file, 'tone needs a sound')), note = readNote(need(flags.note, 'tone needs --note, such as A1 or 55'));
    if (note === null) throw new Error('--note is a name like F#2 or a number of hertz');
    const at = need(flags.at, 'tone needs --at, such as 5.0,7.8').split(',').map((p) => { const [b, s = 0] = p.split('.').map(Number); return secondOf(grid, b, s); });
    const found = followTone(sound.channels, sound.rate, hzOf(note), at), around = tonesIn(sound.channels, sound.rate, at[0] + 0.03, at[0] + 0.25);
    say(describe(grid), `${spell(note)}, ${hzOf(note).toFixed(1)} Hz, the median of ${at.length}`, `${'ms'.padEnd(12)}${found.moments.map((m) => String(m).padStart(6)).join('')}`);
    found.overtones.forEach((row, i) => say(`${`x${i + 1} ${hertz(hzOf(note) * (i + 1))} Hz`.padEnd(12)}${row.map((v) => v.toFixed(0).padStart(6)).join('')}`));
    say(`${'cents off'.padEnd(12)}${found.cents.map((v, i) => (found.overtones[0][i] > -70 ? signed(v, 0) : '-').padStart(6)).join('')}`, `Strongest at the first place: ${around.map((t) => `${t.hz.toFixed(1)} Hz ${spell(t.note)} ${t.level.toFixed(0)} dB`).join(', ')}`);
    return { grid, ...found, around };
  },

  async render([file]) {
    const out = folder(stem(need(file, 'render needs a project.json'))), made = await inStudio((studio) => renderProject(studio, file, flags.bars ? barsOf(0) : [1, null], out));
    say(`${made.bpm} bpm, bars ${made.bar} to ${made.bar + made.bars - 1}`, `${out}: mix.wav${made.sounds.size ? ` and ${made.sounds.size} channels: ${made.channels.map((c) => c.name).join(', ')}` : ' (the channels only with fewer --bars)'}`);
    return { out, bpm: made.bpm, bar: made.bar, bars: made.bars, channels: made.channels };
  },

  async compare([own, other]) {
    need(other, 'compare needs <mine> and <reference>');
    let theirGrid = null; const reference = readSound(other), out = folder(`${stem(own)}-${stem(other)}`), isProject = /\.json$/i.test(own), isFolder = fs.statSync(own).isDirectory();
    let bar = 1, bars = 4, studio = null; theirGrid = soundGrid(reference);
    try {
      if (isProject || !flags['no-picture']) studio = await (await import('./page.mjs')).openStudio();
      let made;
      if (isFolder) { made = readRender(own); [bar, bars] = barsOf(0, [made.bar, Math.min(8, made.bars)]); if (bar < made.bar || bar + bars > made.bar + made.bars) throw new Error(`This render holds bars ${made.bar} to ${made.bar + made.bars - 1}`); }
      else [bar, bars] = barsOf(0, [1, 4]);
      if (isProject) made = await renderProject(studio, own, [bar, bars], out);
      if (!made) { const sound = readSound(own), grid = gridFor(sound, number('my-bpm'), number('my-start')); made = { ...grid, sound, sounds: new Map(), channels: [] }; }
      const grid = { bpm: made.bpm, start: made.start }, stretch = (sound) => ({ ...sound, grid, bar, bars }), mine = stretch(made.sound);
      const asked = number('reference-bar'), found = asked === null && findPlace(mine, { ...reference, grid: theirGrid, bar, bars });
      const theirBar = asked ?? found.bar; if (found.step) theirGrid = { ...theirGrid, start: theirGrid.start + found.step * stepSeconds(theirGrid) };
      const theirs = { ...reference, grid: theirGrid, bar: theirBar, bars };
      const channels = made.channels.filter((c) => !c.group && made.sounds.has(c.id)), result = compareSongs(mine, theirs, channels.length ? new Map(channels.map((c) => [c.name, stretch(made.sounds.get(c.id))])) : null);
      const { whole, gain, late, matrix, ranges, timing, notes } = result, place = (step) => `${bar + Math.floor(step / STEPS)}.${step % STEPS}`;

      say(`Bars ${bar}-${bar + bars - 1} at ${grid.bpm.toFixed(2)} bpm against bars ${theirBar}-${theirBar + bars - 1} of the reference at ${theirGrid.bpm.toFixed(2)} bpm.`);
      if (found && (found.bar !== bar || found.step)) say(`Found by ear: my bar ${bar} is bar ${found.bar}${found.step ? ` and a half` : ''} of the reference (likeness ${found.fits.toFixed(2)}, at bar ${bar} only ${found.here.toFixed(2)}). --reference-bar ${bar} would compare the other one.`);
      else if (found) say(`The bars belong together (likeness ${found.fits.toFixed(2)}).`);
      if (found && found.fits < 0.35) say('Warning: no place near there sounds much like my bars. Check --bpm, --start and --reference-bar before you trust what follows.');
      if (Math.abs(theirGrid.bpm / grid.bpm - 1) > 0.04) say(`Warning: the tempos are ${(theirGrid.bpm / grid.bpm).toFixed(2)} times apart. Give --bpm for the reference.`);
      say('', ...sideBySide([['mine', readMeters(stretchOf(mine))], ['reference', readMeters(stretchOf(theirs))]]));
      say('', `Mine ${fixed(whole.mine.lufs)} LUFS, reference ${fixed(whole.theirs.lufs)}. Punch ${signed(whole.off.punch)} dB, width ${signed(whole.off.width)} dB. Everything below is at equal loudness (${signed(gain)} dB).`,
        Math.abs(late) < 3 ? 'The song sits where the reference does.' : `As a whole mine is ${fixed(Math.abs(late))} ms ${late > 0 ? 'late' : 'early'}; that is taken out below.`);
      say('', 'What is heard to differ, the most audible first');
      for (const f of ranges.slice(0, 14)) say(`  ${`${signed(f.amount)} dB`.padEnd(10)}${`${hertz(f.low)}-${hertz(f.high)} Hz`.padEnd(14)}${f.kind === 'always' ? 'on all steps' : `step ${f.steps.join(', ')}`}${f.by?.length ? `   mine there: ${f.by.map((c) => `${c.id} ${c.level.toFixed(0)}`).join(', ')}` : ''}`);
      if (!ranges.length) say('  nothing');
      const off = timing.filter((t) => Math.abs(t.late) >= 5);
      say('', `Timing: ${off.length ? off.map((t) => `step ${t.step} ${signed(t.late, 0)} ms`).join(', ') : timing.length ? 'every clear hit within 5 ms' : 'no clear hits to compare'}`);
      const said = (sign) => notes.filter((n) => n.amount * sign > 0).slice(0, 14).map((n) => `${place(n.step)} ${nameOf(n.note)}${n.steps > 1 ? ` (${n.steps} steps)` : ''}${n.over === null ? '' : ` overtone of ${nameOf(n.over)}`}`).join(', ') || 'none';
      say(`Notes missing in mine: ${said(-1)}`, `Notes only in mine: ${said(1)}`);
      say('', `Mine minus reference, dB, median of the bars${' '.repeat(3)}(. is not heard)`, `${'Hz \\ step'.padEnd(12)}${Array.from({ length: STEPS }, (_, s) => String(s).padStart(5)).join('')}`);
      const top = Math.max(...matrix.theirs.flat());
      RANGES.forEach(([a, b], r) => say(`${`${hertz(a)}-${hertz(b)}`.padEnd(12)}${matrix.off[r].map((v, s) => (Math.max(matrix.mine[r][s], matrix.theirs[r][s]) < top - 50 ? '.' : v.toFixed(0)).padStart(5)).join('')}`));

      let picture = null;
      if (studio && !flags['no-picture']) {
        const shifted = { ...grid, start: grid.start + late / 1000 }, view = { bar, bars, ...rangeOf({ low: 24, high: 128 }) }, a = { map: mapFor(made.sound, shifted, bar, bars), grid: shifted, bar, gain }, b = { map: mapFor(reference, theirGrid, theirBar, bars), grid: theirGrid, bar: theirBar };
        picture = path.join(out, `compare-${bar}-${bar + bars - 1}.png`);
        fs.writeFileSync(picture, await studio.paint([{ title: 'Reference', view, sound: b }, { title: 'Mine', view, sound: a }, { title: 'Difference: orange is too much in mine, blue is missing', view, sound: a, against: b }]));
        say('', picture);
      }
      return { grid, theirGrid, bar, bars, ...result, picture };
    } finally { await studio?.close(); }
  },
};

if (flags.help || !commands[command]) { console.log(HELP); process.exit(command && !flags.help ? 1 : 0); }
try {
  const result = await commands[command](names);
  if (flags.json) console.log(JSON.stringify(result, (_, v) => (typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : ArrayBuffer.isView(v) ? Array.from(v, (x) => Math.round(x * 10) / 10) : v)));
  process.exit(0);
} catch (error) { console.error(error.message); process.exit(1); }
