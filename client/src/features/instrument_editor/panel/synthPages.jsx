import { SwingDial } from './SwingDial';
import React, { useRef } from 'react';
import { Plus, X } from 'lucide-react';
import { Dial, Fader, Group, Pick, Segments, Stack, Switch, U } from '@/components/plugins/kit';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { makeUserWave } from '@/lib/audio/synth/WavetableBank';
import { apiClient } from '@/services/api';
import { useLocale } from '@/store/useLocaleStore';
import { RECORDING } from '@/lib/audio/synth/recordedOsc';
import { StartStrip } from './RecordedSlot';
import { OWN, chosenRecording, sourceOf, waveOptions } from './waves';

const own = (locale) => (locale === 'tr' ? 'Kendi sesin…' : 'Your own sound…');

const NONE = { value: '', label: '—' };
const { cents, steps: octaves, signedHz, signedPct, times } = U;

async function readWave(file) {
  const context = AudioEngineGlobal.get()?.audioContext || new AudioContext();
  const buffer = await context.decodeAudioData(await file.arrayBuffer());
  return makeUserWave(buffer.getChannelData(0), buffer.sampleRate, file.name.replace(/\.[^.]+$/, ''));
}

function Oscillator({ p, index }) {
  const { t, locale } = useLocale();
  const file = useRef(null);
  const side = useRef('waveform');
  const osc = p.v.oscillators[index];
  const at = (key) => p.bind(`oscillators.${index}.${key}`);
  const put = (values) => p.set(Object.fromEntries(Object.entries(values).map(([k, x]) => [`oscillators.${index}.${k}`, x])));
  const noise = osc.waveform.includes('noise');
  const recorded = osc.waveform === RECORDING;
  const choose = (which, wave) => {
    if (wave === OWN) {
      side.current = which;
      file.current.click();
    } else if (chosenRecording(wave)) {
      put({ waveform: RECORDING, recording: chosenRecording(wave), waveformB: '', enabled: true, ...(!recorded && { start: 0, hold: false }) });
    } else if (which === 'waveform') {
      put({ waveform: wave, enabled: true, ...(wave === 'supersaw' && osc.unisonVoices < 2 && { unisonVoices: 7, unisonDetune: 50, unisonSpread: 50 }) });
    } else put({ waveformB: wave, ...(wave && !osc.morph && { morph: 0.5 }) });
  };
  const load = async (picked) => {
    if (!picked) return;
    const wave = await readWave(picked).catch(() => null);
    if (wave) choose(side.current, wave);
    else apiClient.showToast(t('plate.silent'), 'warning', 3500);
  };
  return (
    <section className="inst-osc" data-off={!osc.enabled || undefined}
      onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        e.stopPropagation();
        load(e.dataTransfer.files[0]);
      }}>
      <div className="inst-osc__head">
        <Switch label={String(index + 1)} on={true} off={false} {...at('enabled')} />
        <Pick value={sourceOf(osc)}
          options={waveOptions(sourceOf(osc), { noise: p.type === 'zenith', own: own(locale), recordings: p.type === 'zenith' })}
          onChange={(wave) => choose('waveform', wave)} />
        <input ref={file} type="file" accept="audio/*" hidden onChange={(e) => { load(e.target.files[0]); e.target.value = ''; }} />
      </div>
      {recorded && <StartStrip osc={osc} start={at('start')} hold={at('hold')} locale={locale} />}
      {p.type === 'zenith' && !recorded && (
        <div className="inst-osc__morph" title={locale === 'tr' ? 'İki dalga arasında gezin' : 'Glide between two waves'}>
          <Fader label="Morph" length={54} min={0} max={1} unit={U.pct} disabled={noise || !osc.waveformB} {...at('morph')} />
          <Pick value={osc.waveformB} disabled={noise} options={[{ value: '', label: 'Morph to' }, ...waveOptions(osc.waveformB, { own: own(locale) })]} onChange={(wave) => choose('waveformB', wave)} />
        </div>
      )}
      <div className="inst-osc__dials">
        <Dial size="s" label="Level" min={0} max={1} unit={U.pct} {...at('level')} />
        <Dial size="s" label="Octave" min={-3} max={3} step={1} unit={octaves} disabled={noise} {...at('octave')} />
        <Dial size="s" label="Tune" min={-50} max={50} unit={cents} disabled={noise} {...at('detune')} />
        {!recorded && <><Dial size="s" label="Unison" min={1} max={8} step={1} unit={U.int} disabled={noise} {...at('unisonVoices')} />
        {osc.waveform === 'square' && osc.unisonVoices < 2 ? (
          <Dial size="s" label="Width" min={0.05} max={0.95} unit={U.pct} {...at('pulseWidth')} />
        ) : (
          <Dial size="s" label="Detune" min={0} max={100} unit={U.pct100} disabled={noise || osc.unisonVoices < 2} {...at('unisonDetune')} />
        )}
        <Dial size="s" label="Spread" min={0} max={100} unit={U.pct100} disabled={noise || osc.unisonVoices < 2} {...at('unisonSpread')} /></>}
      </div>
    </section>
  );
}

export const Oscillators = ({ p }) => p.v.oscillators.map((_, i) => <Oscillator key={i} p={p} index={i} />);

const Envelope = ({ p, path, size }) => (
  <>
    <Dial size={size} label="Attack" min={0.001} max={4} curve="log" unit={U.sec} {...p.bind(`${path}.attack`)} />
    <Dial size={size} label="Hold" min={0} max={2} unit={U.sec} {...p.bind(`${path}.hold`)} />
    <Dial size={size} label="Decay" min={0.005} max={5} curve="log" unit={U.sec} {...p.bind(`${path}.decay`)} />
    <Dial size={size} label="Sustain" min={0} max={1} unit={U.pct} {...p.bind(`${path}.sustain`)} />
    <Dial size={size} label="Release" min={0.005} max={6} curve="log" unit={U.sec} {...p.bind(`${path}.release`)} />
  </>
);

const FILTERS = [
  { value: 'lowpass', label: 'Low pass 12' }, { value: 'lowpass24', label: 'Low pass 24' },
  { value: 'highpass', label: 'High pass 12' }, { value: 'highpass24', label: 'High pass 24' },
  { value: 'bandpass', label: 'Band pass' }, { value: 'notch', label: 'Notch' },
];

export function Filter({ p }) {
  const nova = p.type === 'zenith';
  return (
    <>
      <Group>
        <Dial size="l" label="Cutoff" min={20} max={20000} curve="log" unit={U.hz} {...p.bind('filter.cutoff')} />
        <Stack>
          <Pick label="Type" options={nova ? FILTERS : FILTERS.filter((f) => !f.value.includes('24'))} {...p.bind('filter.type')} />
        </Stack>
        <Dial label="Resonance" min={0.1} max={20} unit={U.num} {...p.bind('filter.resonance')} />
        <Dial label="Drive" min={0} max={1} unit={U.pct} {...p.bind('filter.drive')} />
        {nova && <Dial label="Key" min={0} max={1} unit={U.pct} {...p.bind('filter.keyTracking')} />}
      </Group>
      <Group label="Envelope">
        <Dial size="s" label="Amount" min={-12000} max={12000} unit={signedHz} {...p.bind('filter.envelopeAmount')} />
        <Envelope p={p} path="filterEnvelope" size="s" />
      </Group>
    </>
  );
}

export function Amp({ p }) {
  const { t } = useLocale();
  return (
    <>
      <Group label="Envelope">
        <Envelope p={p} path="amplitudeEnvelope" size="m" />
        <Dial label="Velocity" min={0} max={1} unit={U.pct} {...p.bind('amplitudeEnvelope.velocitySensitivity')} />
      </Group>
      <Group>
        <Stack>
          <Segments label="Voices" options={[{ value: 'poly', label: 'Poly' }, { value: 'mono', label: 'Mono' }]} {...p.bind('voiceMode')} />
          <Switch label="Legato" title={t('plate.legatoHint')} on={true} off={false} disabled={p.v.voiceMode !== 'mono'} {...p.bind('legato')} />
        </Stack>
        <Dial label="Glide" min={0} max={1} unit={U.sec} disabled={p.v.voiceMode !== 'mono'} {...p.bind('portamento')} />
      </Group>
      <Group end>
        <SwingDial p={p} />
        <Dial size="l" label="Volume" min={0} max={1} unit={U.pct} {...p.bind('masterVolume')} />
      </Group>
    </>
  );
}

const SHAPES = [{ value: 'sine', label: 'Sine' }, { value: 'triangle', label: 'Triangle' }, { value: 'sawtooth', label: 'Saw' }, { value: 'square', label: 'Square' }];
const DIVISIONS = ['1/32', '1/16', '1/8', '1/4', '1/2', '1', '2', '4'].map((x) => ({ value: x, label: x }));

const Lfo = ({ p, path, name, children }) => (
  <section className="inst-lfo">
    <div className="inst-osc__head"><b>{name}</b><Pick options={SHAPES} {...p.bind(`${path}.waveform`)} /></div>
    <div className="inst-lfo__row">
      {p.bind(`${path}.tempoSync`).value
        ? <Pick label="Beats" options={DIVISIONS} {...p.bind(`${path}.tempoSyncRate`)} />
        : <Dial size="s" label="Rate" min={0.05} max={20} curve="log" unit={U.hz} {...p.bind(`${path}.frequency`)} />}
      <Switch label="Sync" on={true} off={false} {...p.bind(`${path}.tempoSync`)} />
      {children}
    </div>
  </section>
);

const COMMON = [['env_1', 'Filter envelope'], ['env_2', 'Amp envelope'], ['velocity', 'Velocity'], ['aftertouch', 'Aftertouch'], ['mod_wheel', 'Mod wheel']];
const options = (list) => [NONE, ...list.map(([value, label]) => ({ value, label }))];
const ROUTES = {
  zenith: {
    key: 'modSlots', max: 16,
    from: options([['lfo_1', 'LFO 1'], ['lfo_2', 'LFO 2'], ['lfo_3', 'LFO 3'], ['lfo_4', 'LFO 4'], ...COMMON]),
    to: options([['filter.cutoff', 'Cutoff'], ['filter.resonance', 'Resonance'], ['filter.drive', 'Filter drive'],
      ...[1, 2, 3, 4].flatMap((n) => [[`osc.${n}.level`, `Level ${n}`], [`osc.${n}.detune`, `Pitch ${n}`], [`osc.${n}.morph`, `Morph ${n}`]])]),
  },
  vasynth: {
    key: 'modulationMatrix', max: 8,
    from: options([['lfo_1', 'LFO'], ...COMMON]),
    to: options([['filter.cutoff', 'Cutoff'], ['filter.resonance', 'Resonance'], ['osc.level', 'Level'], ['osc.detune', 'Detune'], ['osc.pitch', 'Pitch']]),
  },
};

function Routes({ p }) {
  const { locale } = useLocale();
  const tr = locale === 'tr';
  const { key, max, from, to } = ROUTES[p.type];
  const slots = p.v[key];
  const write = (next) => p.set(key, next);
  const edit = (i, change) => write(slots.map((s, j) => {
    if (j !== i) return s;
    const next = { ...s, ...change, enabled: true };
    return { ...next, target: next.destination };
  }));
  return (
    <section className="inst-routes">
      {slots.map((s, i) => (
        <div key={i}>
          <Pick options={from} value={s.source || ''} onChange={(source) => edit(i, { source })} />
          <span aria-hidden="true">→</span>
          <Pick options={to} value={s.destination || s.target || ''} onChange={(destination) => edit(i, { destination })} />
          <Fader label="" length={68} min={-1} max={1} defaultValue={0} unit={signedPct} value={s.amount} onChange={(amount) => edit(i, { amount })}
            {...(key === 'modSlots' && p.bind(`modSlots.${i}.amount`))} />
          <button type="button" className="fp-icon" title={tr ? 'Kaldır' : 'Remove'} onClick={() => (key === 'modSlots' ? p.removeSlot(i) : write(slots.filter((_, j) => j !== i)))}><X size={14} /></button>
        </div>
      ))}
      {slots.length < max && (
        <button type="button" className="inst-add" onClick={() => write([...slots, { enabled: true, source: 'lfo_1', destination: 'filter.cutoff', target: 'filter.cutoff', amount: 0.2, curve: 'linear' }])}>
          <Plus size={14} />Route
        </button>
      )}
    </section>
  );
}

export const Movement = ({ p }) => (
  <div className="inst-move">
    <div className="inst-move__lfos">
      {p.type === 'zenith' ? p.v.lfos.map((_, i) => <Lfo key={i} p={p} path={`lfos.${i}`} name={`LFO ${i + 1}`} />) : (
        <Lfo p={p} path="lfo1" name="LFO">
          <Dial size="s" label="Depth" min={0} max={1} unit={U.pct} {...p.bind('lfo1.depth')} />
          <Pick label="Moves" options={ROUTES.vasynth.to.slice(1)} {...p.bind('lfo1.target')} />
        </Lfo>
      )}
    </div>
    <Routes p={p} />
  </div>
);

/** Turning a layer up switches it on; at zero it is off and costs nothing. */
const layer = (p, name, amount) => ({
  ...p.bind(`${name}.${amount}`),
  value: p.v[name].enabled ? p.v[name][amount] : 0,
  defaultValue: p.defaults[name].enabled ? p.defaults[name][amount] : 0,
  onChange: (x) => p.set({ [`${name}.${amount}`]: x, [`${name}.enabled`]: x > 0.005 }),
});

export function Effects({ p }) {
  const fx = p.v.effects;
  const at = (path, fallback) => {
    const b = p.bind(`effects.${path}`);
    return { ...b, value: b.value ?? fallback, defaultValue: b.defaultValue ?? fallback };
  };
  const time = fx.delay.timeLeft ?? fx.delay.time ?? 0.25;
  const share = (fx.delay.timeRight ?? time * 1.5) / time;
  return (
    <div className="inst-fx">
      {p.type === 'zenith' && (
        <>
          <Group label="FM">
            <Dial size="s" label="Amount" min={0} max={4} unit={U.num} {...layer(p, 'fm', 'depth')} />
            <Dial size="s" label="Ratio" min={0.5} max={14} step={0.5} unit={times} {...p.bind('fm.ratio')} />
            <Dial size="s" label="Decay" min={0.02} max={4} curve="log" unit={U.sec} {...p.bind('fm.decay')} />
          </Group>
          <Group label="Strike">
            <Dial size="s" label="Level" min={0} max={1} unit={U.pct} {...layer(p, 'transient', 'level')} />
            <Dial size="s" label="Tone" min={200} max={12000} curve="log" unit={U.hz} {...p.bind('transient.freq')} />
          </Group>
        </>
      )}
      <Group label="Tone">
        <Dial size="s" label="Drive" min={0} max={1} unit={U.pct} {...at('drive', 0)} value={typeof fx.drive === 'object' ? fx.drive.amount ?? 0 : fx.drive} />
        <Dial size="s" label="Low" min={-12} max={12} unit={U.db} {...at('eq.low', 0)} />
        <Dial size="s" label="Mid" min={-12} max={12} unit={U.db} {...at('eq.mid', 0)} />
        <Dial size="s" label="High" min={-12} max={12} unit={U.db} {...at('eq.high', 0)} />
      </Group>
      <Group label="Delay">
        <Dial size="s" label="Mix" min={0} max={1} unit={U.pct} {...at('delay.wet', 0)} />
        <Dial size="s" label="Time" min={0.04} max={1} curve="log" unit={U.sec} {...at('delay.timeLeft', 0.25)} value={time}
          onChange={(x) => p.set({ 'effects.delay.timeLeft': x, 'effects.delay.timeRight': Math.min(1.5, x * share) })} />
        <Dial size="s" label="Repeats" min={0} max={0.75} unit={U.pct} {...at('delay.feedback', 0.32)} />
      </Group>
      <Group label="Chorus">
        <Dial size="s" label="Mix" min={0} max={1} unit={U.pct} {...at('chorus.mix', 0)} />
        <Dial size="s" label="Rate" min={0.1} max={8} curve="log" unit={U.hz} {...at('chorus.rate', 0.65)} />
      </Group>
      <Group label="Reverb">
        <Dial size="s" label="Mix" min={0} max={1} unit={U.pct} {...at('reverb.wet', 0)} />
        <Pick label="Space" options={['room', 'plate', 'hall', 'shimmer'].map((x) => ({ value: x, label: x[0].toUpperCase() + x.slice(1) }))} {...at('reverb.roomType', 'hall')} />
      </Group>
    </div>
  );
}
