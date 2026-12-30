/**
 * De-esser: every S of the voice as it passes, by how far it stands over the voice itself, and one line it is brought down to. What is
 * above the line is red and is taken away. The line is the limit the engine works with (public/worklets/deesser/ess.js), so the
 * picture and the sound cannot disagree.
 */
import React, { useEffect, useRef, useState } from 'react';
import { D, Dial, Faceplate, Group, Readout, Screen, Stack, Switch, U, clamp, useNodeMessages, usePlugin } from '../kit';
import { useLocale } from '@/store/useLocaleStore';
import { lineOf } from './line';

const TOP = 14, BOTTOM = -30; // dB over the voice, the range of the picture
const STEP = 3; // px for one message
const LOW = 0.3; // share of the picture the voice takes

export default function DeEsserUI(props) {
  const p = usePlugin(props);
  const { t } = useLocale();
  const { v, effectNode } = p;
  const past = useRef([]);
  const most = useRef({ taken: 0, at: 0 });
  const [hear, setHear] = useState(false);

  useNodeMessages(effectNode, (m) => {
    if (m.type !== 'ess') return;
    past.current.push(m);
    if (past.current.length > 1200) past.current.splice(0, 400);
    const now = performance.now();
    if (m.taken >= most.current.taken || now - most.current.at > 1200) most.current = { taken: m.taken, at: now };
  });

  // Listening to what is taken away ends with the window
  useEffect(() => {
    effectNode?.port?.postMessage({ type: 'hear', on: hear });
    return () => { if (hear) effectNode?.port?.postMessage({ type: 'hear', on: false }); };
  }, [effectNode, hear]);

  const y = (db, h) => clamp(D.dbY(db, h, TOP, BOTTOM), 0, h);
  const draw = (ctx, w, h) => {
    const list = past.current, count = Math.min(list.length, Math.ceil(w / STEP));
    for (let i = 0; i < count; i++) {
      const m = list[list.length - 1 - i], x = w - (i + 1) * STEP;
      const voice = clamp(m.level, 0, 1) * h * LOW;
      ctx.fillStyle = D.tone(0.2);
      ctx.fillRect(x, h - voice, STEP - 1, voice);
      if (m.over === null) continue;
      const came = y(m.over, h), left = y(m.over - m.taken, h);
      ctx.fillStyle = D.tone(0.8);
      ctx.fillRect(x, left, STEP - 1, h - left);
      if (left - came < 1) continue;
      ctx.fillStyle = D.HIT;
      ctx.fillRect(x, came, STEP - 1, left - came);
    }
  };

  const at = clamp((TOP - lineOf.db(v.amount)) / (TOP - BOTTOM), 0, 1);
  const handles = [{
    id: 'line', shape: 'line', axis: 'y', x: 0, y: at, label: t('deess.line'), text: U.pct.show(v.amount),
    onDrag: ({ y: to }) => p.set('amount', lineOf.amount(TOP - to * (TOP - BOTTOM))),
    onReset: () => p.set('amount', p.defaults.amount),
    onWheel: (dir) => p.set('amount', clamp(v.amount - dir * 0.02, 0, 1)),
  }];

  return (
    <Faceplate plugin={p} screen={
      <Screen label={t('deess.picture')} draw={draw} handles={handles}>
        <Readout hot label={t('deess.taken')} read={() => {
          const { taken, at: then } = most.current;
          return taken < 0.05 || performance.now() - then > 1500 ? '0.0' : `-${taken.toFixed(1)}`;
        }} />
      </Screen>
    }>
      <Group>
        <Dial size="l" label={t('deess.amount')} min={0} max={1} unit={U.pct} {...p.bind('amount')} />
        <Dial label={t('deess.freq')} min={3000} max={10000} curve="log" unit={U.hz} {...p.bind('freq')} />
      </Group>
      <Stack><Switch label={t('deess.hear')} title={t('deess.hearHint')} on={true} off={false} value={hear} onChange={setHear} /></Stack>
    </Faceplate>
  );
}
