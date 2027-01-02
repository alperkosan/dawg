import { useMemo, useRef } from 'react';
import { keySources } from '@/lib/audio/mixerRoutes';
import { useMixerStore } from '@/store/useMixerStore';
import { D, Dial, Faceplate, Group, Pick, Readout, Screen, Segments, Stack, Switch, U, clamp, toDb, useNodeMessages, usePlugin, useSignal } from '../kit';

import { Result } from '../kit/result/Result';
import { useLocale } from '@/store/useLocaleStore';

const FLOOR = -48;
const SIDE = 0.27; // share of the screen used by the transfer curve

const MODELS = [
  { value: 0, label: 'VCA', title: 'Clean and exact' },
  { value: 1, label: 'Opto', title: 'Slower and rounder' },
  { value: 2, label: 'FET', title: 'Fast and gritty' },
];

/** Static curve: output level for an input level, before makeup. */
const transfer = (db, { threshold, ratio, knee }) => {
  const over = db - threshold;
  if (knee > 0 && Math.abs(over) < knee / 2) return db - ((1 - 1 / ratio) * (over + knee / 2) ** 2) / (2 * knee);
  return over > 0 ? threshold + over / ratio : db;
};

export default function CompressorUI(props) {
  const p = usePlugin(props);
  return (
    <Result plugin={p}>
      {(plugin, picture, deck, error) => deck
        ? <Faceplate plugin={plugin} screen={picture}>{deck}</Faceplate>
        : <Details p={plugin} picture={picture} error={error} />}
    </Result>
  );
}

function Details({ p, picture, error }) {
  const { t } = useLocale();
  const { v } = p;
  const signal = useSignal(p);
  const meter = useRef({ gr: 0, shown: 0, history: [] });

  useNodeMessages(p.effectNode, (m) => {
    if (m.type === 'metering') meter.current.gr = m.gr || 0;
  });

  const draw = (ctx, w, h) => {
    const m = meter.current;
    const split = Math.round(w * (1 - SIDE));

    // What came out (bone) and what was taken off the top (red)
    const mix = (v.mix / 100) * (v.wet ?? 1);
    m.shown += (m.gr - m.shown) * 0.35;
    const cut = -toDb(10 ** (-m.shown / 20) * mix + 1 - mix);
    m.history.push([toDb(signal.peak()), cut]);
    const columns = Math.ceil(split / 2);
    if (m.history.length > columns) m.history.splice(0, m.history.length - columns);

    m.history.forEach(([out, gr], i) => {
      const x = split - (m.history.length - i) * 2;
      const y = clamp(D.dbY(out, h, 0, FLOOR), 0, h);
      ctx.fillStyle = D.tone(0.72);
      ctx.fillRect(x, y, 2, h - y);
      if (gr > 0.2 && out > FLOOR) {
        const top = clamp(D.dbY(out + gr, h, 0, FLOOR), 0, y);
        ctx.fillStyle = D.HIT;
        ctx.fillRect(x, top, 2, y - top);
      }
    });

    // Transfer curve
    const size = w - split;
    ctx.fillStyle = D.SCREEN_SIDE;
    ctx.fillRect(split, 0, size, h);
    D.dbGrid(ctx, w, h, [-12, -24, -36], 0, FLOOR, split + 8);
    ctx.save();
    ctx.translate(split, 0);
    D.line(ctx, 0, h, size, 0, D.tone(0.18));
    D.curve(ctx, size, (x) => D.dbY(transfer(FLOOR + (x / size) * -FLOOR, v), h, 0, FLOOR), D.tone(), 3);
    ctx.restore();
  };

  const toY = (db) => clamp(db / FLOOR, 0, 1);
  const handles = [
    {
      id: 'threshold', label: t('pressure.Threshold'), text: U.db.show(v.threshold), shape: 'line', axis: 'y', x: 0, y: toY(v.threshold),
      onDrag: ({ y }) => p.set('threshold', y * FLOOR),
      onReset: () => p.set('threshold', p.defaults.threshold),
    },
    {
      id: 'ratio', label: t('pressure.Ratio'), text: U.ratio.show(v.ratio), axis: 'y',
      x: 1 - SIDE * 0.06, y: toY(transfer(FLOOR * 0.06, v)),
      onDrag: ({ y }) => {
        const over = FLOOR * 0.06 - v.threshold;
        if (over > 1) p.set('ratio', clamp(over / Math.max(0.05, y * FLOOR - v.threshold), 1, 20));
      },
      onReset: () => p.set('ratio', p.defaults.ratio),
      onWheel: (dir) => p.set('ratio', clamp(v.ratio + dir * 0.5, 1, 20)),
    },
  ];

  const tracks = useMixerStore((s) => s.mixerTracks);
  const sources = useMemo(() => [
    { value: '', label: t('pressure.This track') },
    ...keySources(tracks, p.trackId, v.scSourceId).map((t) => ({ value: t.id, label: t.name })),
  ], [tracks, p.trackId, v.scSourceId, t]);
  const external = Boolean(v.scEnable);

  return (
    <Faceplate
      plugin={p}
      screen={picture || (
        <Screen label={t('pressure.Level and gain reduction over time, with the compression curve')} draw={draw} handles={handles}>
          <Readout at="bottom" hot label={t('pressure.reduction')} read={() => `${meter.current.shown < 0.05 ? '0.0' : `-${meter.current.shown.toFixed(1)}`}`} />
        </Screen>
      )}
      tools={error && <span role="status">{error}</span>}
      pages={[
        {
          id: 'main', label: t('pressure.Compress'),
          content: (
            <>
              <Group>
                <Dial size="l" label={t('pressure.Threshold')} min={-60} max={0} unit={U.db} bipolar={false} {...p.bind('threshold')} />
                <Dial size="l" label={t('pressure.Ratio')} min={1} max={20} curve="log" unit={U.ratio} {...p.bind('ratio')} />
              </Group>
              <Group>
                <Dial label={t('pressure.Attack')} min={0.0001} max={0.3} curve="log" unit={U.sec} {...p.bind('attack')} />
                <Dial label={t('pressure.Release')} min={0.01} max={2} curve="log" unit={U.sec} {...p.bind('release')} />
                <Dial label={t('pressure.Knee')} min={0} max={30} unit={U.db} {...p.bind('knee')} />
              </Group>
              <Stack><Segments label={t('pressure.Character')} options={MODELS.map(m => ({ ...m, title: t('pressure.' + m.title) }))} {...p.bind('compressorModel')} /></Stack>
              <Group end>
                <Dial label={t('pressure.Makeup')} min={0} max={1} unit={U.pct} {...p.bind('autoMakeup')} />
                <Dial label={t('pressure.Mix')} min={0} max={100} unit={U.pct100} {...p.bind('mix')} />
              </Group>
            </>
          ),
        },
        {
          id: 'side', label: t('pressure.Sidechain'), on: external,
          content: (
            <>
              <Stack>
                <Pick label={t('pressure.Listens to')} value={external ? v.scSourceId || '' : ''} options={sources}
                  onChange={(id) => { p.set('scSourceId', id); p.set('scEnable', id ? 1 : 0); }} />
                <Switch label={t('pressure.Hear the key signal')} {...p.bind('scListen')} />
              </Stack>
              <Stack>
                <Segments label={t('pressure.Key filter')} {...p.bind('scFilterType')}
                  options={[{ value: 0, label: t('pressure.Off') }, { value: 1, label: t('pressure.Low cut') }, { value: 2, label: t('pressure.High cut') }]} />
              </Stack>
              <Group>
                <Dial label={t('pressure.Filter')} min={20} max={2000} curve="log" unit={U.hz} disabled={!v.scFilterType} {...p.bind('scFreq')} />
                <Dial label={t('pressure.Key gain')} min={-24} max={24} unit={U.db} disabled={!external} {...p.bind('scGain')} />
              </Group>
            </>
          ),
        },
        {
          id: 'detector', label: t('pressure.Detector'), on: v.upwardDepth > 0,
          content: (
            <>
              <Stack>
                <Segments label={t('pressure.Reacts to')} {...p.bind('detectionMode')} options={[{ value: 0, label: t('pressure.Peaks') }, { value: 1, label: t('pressure.Average') }]} />
              </Stack>
              <Group>
                <Dial label={t('pressure.Window')} min={1} max={50} unit={U.ms} disabled={v.detectionMode !== 1} {...p.bind('rmsWindow')} />
                <Dial label={t('pressure.Lookahead')} min={0} max={10} unit={U.ms} {...p.bind('lookahead')} />
                <Dial label={t('pressure.Stereo link')} min={0} max={100} unit={U.pct100} {...p.bind('stereoLink')} />
              </Group>
              <Group label={t('pressure.Lift quiet parts')}>
                <Dial label={t('pressure.Amount')} min={0} max={1} unit={U.pct} {...p.bind('upwardDepth')} />
                <Dial label={t('pressure.Ratio')} min={1} max={10} unit={U.ratio} disabled={!(v.upwardDepth > 0)} {...p.bind('upwardRatio')} />
              </Group>
            </>
          ),
        },
      ]}
    />
  );
}
