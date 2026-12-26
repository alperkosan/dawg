/**
 * Holds the picture and the hand: what is drawn moves to what is measured, and under a finger it is the measurement itself.
 * The engine runs here for the one hit that is shown, and in the worker for all of them.
 */
import { MOST } from '@/lib/audio/effects/make-room/settings';
import { engine } from '@/lib/audio/effects/make-room/engine';
import { followInsert } from '@/lib/audio/effects/songTempo';
import { workshop } from '@/lib/audio/effects/make-room/MakeRoomEffect';
import { HEIGHT, HIT, PX, SPAN, TOP, draw, yOf } from './Scene';
import { GOAL } from './words';

const PLACE = 0.369; // how far through its way back the handle holds the line
const SETTLE = 350; // ms after a change until the whole song is measured again
const FAR = 190; // ms behind the hit the handle can go
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const alike = (a, b) => a.depth === b.depth && a.back === b.back && a.align === b.align;

export class Tide {
  /** said: { hand(settings, done), heard({ part, whole }), page() } */
  constructor(root, canvas, said) {
    Object.assign(this, { root, canvas, said, g: canvas.getContext('2d'), size: { scale: 1, w: SPAN, h: HEIGHT }, view: null, now: { k: null, b: null }, parts: new Map(), raw: new Map(), dirty: true, before: false, story: false, words: {} });
    this.calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    engine().then((e) => { this.engine = e; if (this.view) this._lines(); }).catch((error) => console.warn('Dalgakıran cannot draw:', error));
    this.loop = this.loop.bind(this);
    this.timer = requestAnimationFrame(this.loop);
  }

  dispose() {
    this.gone = true;
    cancelAnimationFrame(this.timer);
    clearTimeout(this.settling);
    clearTimeout(this.fine);
    this.unfollow?.();
    this.port?.removeEventListener('message', this.listen);
    this.port?.postMessage({ type: 'watch', on: false });
  }

  /** The running effect: when it hits, and where the song is. */
  follow(effect) {
    this.effect = effect;
    this.port = effect?.port;
    this.listen = ({ data }) => { if (data.type === 'state') this.heardAt = data; };
    this.port?.addEventListener('message', this.listen);
    this.port?.start?.();
    this.port?.postMessage({ type: 'watch', on: true });
    if (effect?.context) this.unfollow = followInsert(effect, (clock) => { this.clock = clock; this.dirty = true; });
  }

  resize(width, height, dpr = window.devicePixelRatio || 1) {
    const scale = Math.max(0.1, Math.min(width / SPAN, height / HEIGHT)), ratio = Math.min(3, scale * Math.max(1, dpr));
    this.size = { scale, w: width / scale, h: height / scale };
    this.ratio = ratio;
    this.canvas.width = Math.round(this.size.w * ratio);
    this.canvas.height = Math.round(this.size.h * ratio);
    this.dirty = true;
    return this.size;
  }

  // ---- what is shown

  /** take: what was listened to; settings: what is heard; laid: the passages; bpm. */
  show(view) {
    const old = this.view, fresh = !old || old.take !== view.take;
    this.view = view;
    if (fresh) {
      const at = old && old.take.hits[this.shown] ? old.take.hits[this.shown].at : null;
      this.parts.clear();
      this.raw.clear(); // the same passages as they are without the effect
      this.whole = null;
      this.sounds = null;
      this.shown = view.take.found.show;
      if (at !== null && old.laid === view.laid) this._nearest(at);
    }
    if (fresh || !alike(old.settings, view.settings)) { this._lines(fresh); this._ask(); }
    this.dirty = true;
  }

  _nearest(at) { const { hits } = this.view.take; let best = 0; hits.forEach((h, i) => { if (Math.abs(h.at - at) < Math.abs(hits[best].at - at)) best = i; }); if (hits.length) this.shown = best; }

  /** Samples of the passage the shown hit is in, and its hits. */
  page() {
    const { take, laid, bpm } = this.view, one = (60 * take.rate) / bpm, at = take.hits[this.shown]?.at ?? 0;
    const p = laid.passages.findLast((q) => q.at * one <= at + 1) || laid.passages[0];
    const from = Math.round((p?.at ?? 0) * one), to = Math.min(take.bass.length, Math.round(((p?.at ?? 0) + (p ? p.to - p.from : 16)) * one));
    return { key: p?.key, from, to, beats: p ? p.to - p.from : 16, hits: take.hits.map((_, i) => i).filter((i) => take.hits[i].at >= from && take.hits[i].at < to) };
  }

  pick(i) { if (i === this.shown) return; this.shown = i; this.kickLine = null; this._lines(true); this._ask('part'); this.said.page(); }

  _part() { return this.view && this.parts.get(this.page().key); }

  _sounds() { const { take } = this.view; return (this.sounds ||= { bass: this.engine.padded(take.bass, take.rate), kick: this.engine.padded(take.kick, take.rate), ear: take.ear && this.engine.padded(take.ear, take.rate) }); }

  /** The lines of the shown hit, by the engine itself. */
  _lines(slow = false) {
    const { engine: E, view } = this;
    if (!E || !view) return;
    const { take, settings } = view, hit = take.hits[this.shown], { rate, low } = take, s = this._sounds();
    // No hit at all: the bass as it is, and no rock
    const at = hit ? hit.at : Math.round(take.bass.length / 3), id = `${this.shown}`;
    if (this.kickLine?.id !== id || this.kickLine.take !== take) {
      const line = E.kickLine(s.kick, at, rate, low), dry = E.hitLines(s.bass, s.kick, at, { depth: 0, align: 0 }, rate, low, { line });
      let top = Math.max(...line.subarray(HIT, HIT + 90));
      if (!hit || top < -70) top = Math.max(...dry.bass) + 6;
      this.kickLine = { id, take, line, dry, top: top + 3.2 };
    }
    this.lines = this._cut(settings, true);
    this._move(slow ? 420 : this.held ? 0 : 320);
  }

  _cut(settings, whole = false) {
    const { take } = this.view, hit = take.hits[this.shown], s = this._sounds(), { line } = this.kickLine;
    const turn = this._part()?.lines[this.page().hits.indexOf(this.shown)]?.turn ?? 0;
    return this.engine.hitLines(s.bass, s.kick, hit ? hit.at : Math.round(take.bass.length / 3), settings, take.rate, take.low, { known: take.found.known, turn, line: whole ? line : null, ear: s.ear });
  }

  /** What the picture is on its way to. */
  _aim() { const { dry } = this.kickLine; return this.before || this.story ? { k: dry.kick, b: dry.bass } : { k: this.lines.kick, b: this.lines.bass }; }

  _move(ms) {
    if (!this.lines) return;
    const { now } = this, to = this._aim();
    if (now.top !== undefined && now.top !== this.kickLine.top && now.b) { const d = this.kickLine.top - now.top; now.b = now.b.map((v) => v + d); now.k = now.k.map((v) => v + d); }
    now.top = this.kickLine.top;
    if (!now.b || !ms || this.calm) { now.b = to.b; now.k = to.k; this.way = null; } else this.way = { k: now.k, b: now.b, from: performance.now(), ms };
    this.dirty = true;
  }

  _step(time) {
    const { now, way } = this, to = this._aim();
    if (!way) { now.k = to.k; now.b = to.b; return; }
    const p = clamp((time - way.from) / way.ms, 0, 1), e = p < 0.5 ? 4 * p ** 3 : 1 - (2 - 2 * p) ** 3 / 2;
    if (p >= 1) { this.way = null; now.k = to.k; now.b = to.b; return; }
    const mix = (x, y) => y.map((v, i) => { const a = Math.max(x[i], -90); return a + (Math.max(v, -90) - a) * e; });
    now.k = mix(way.k, to.k);
    now.b = mix(way.b, to.b);
  }

  setBefore(on) { if (on === this.before) return; this.before = on; this._move(260); }
  setStory(on) { if (on === this.story) return; this.story = on; this._move(on ? 0 : 900); }

  // ---- measuring: always only the latest question

  _ask(what) {
    if (this.gone || !this.view) return;
    this.wanted = { part: true, ...this.wanted };
    clearTimeout(this.settling);
    if (what !== 'part') this.settling = setTimeout(() => { this.wanted = { ...this.wanted, whole: true }; this._run(); }, this.whole ? SETTLE : 0);
    this._run();
  }

  async _run() {
    if (this.busy || this.gone) return;
    this.busy = true;
    try {
      while (this.wanted && !this.gone) {
        const { view, wanted } = this, { take, settings } = view, part = Boolean(wanted.part), page = this.page();
        this.wanted = part && wanted.whole ? { whole: true } : null;
        const data = { id: take.id, settings: { ...settings, level: 1 }, ...(part && { from: page.from, to: page.to }) }, answer = await workshop.run('measure', data);
        if (this.gone || !answer || this.view.take !== take || !alike(this.view.settings, settings)) continue;
        if (part) { const turn = this._part()?.lines[page.hits.indexOf(this.shown)]?.turn; this.parts.set(page.key, this._ofPage(answer, page)); if (!this.held && this._part()?.lines[page.hits.indexOf(this.shown)]?.turn !== turn) this.lines = this._cut(settings, true); } else this.whole = answer;
        if (part && !this.raw.has(page.key)) { const raw = await workshop.run('measure', { ...data, settings: { ...settings, depth: 0, align: 0 } }); if (this.gone) return; if (raw && this.view.take === take) this.raw.set(page.key, this._ofPage(raw, page)); }
        this.dirty = true;
        this.said.heard({ part: this._part(), whole: this.whole });
      }
    } catch (error) { if (!this.gone) console.warn('Dalgakıran could not measure:', error); } finally { this.busy = false; }
  }

  /** Only what belongs to the page: a part is measured with a little of what comes before it. */
  _ofPage(answer, { hits }) {
    const at = hits.map((i) => answer.list.indexOf(i));
    return { ...answer, hits: at.map((k) => answer.hits[k]), lines: at.map((k) => answer.lines[k]) };
  }

  // ---- the hand

  xOf({ back }) { return HIT + 1000 * (this.engine.ATTACK + PLACE * (back - this.engine.ATTACK)); }

  /** Settings that bring the line under a point. `quick`: by the ratio of the last answer, one run. */
  _settingsAt(x, y, quick) {
    const { engine: E } = this, t = (clamp(x, HIT + 24, HIT + FAR) - HIT) / 1000, back = clamp((t - E.ATTACK) / PLACE + E.ATTACK, 0.06, 0.5), i = Math.round(this.xOf({ back })), was = this.kickLine.dry.bass, down = was[i] - (this.kickLine.top - (y - TOP) / PX);
    if (down < 0.15) return { depth: 0, back };
    let d = clamp(down / (quick && this.yields ? this.yields : E.dip((i - HIT) / 1000, back)), 0.1, MOST);
    if (quick && this.yields) return { depth: d, back };
    let low = 0, high = MOST;
    for (let n = 0; n < 4; n++) {
      const v = was[i] - this._cut({ ...this.view.settings, depth: d, back }).bass[i];
      this.yields = Math.max(0.2, v / d);
      if (Math.abs(v - down) < 0.1) break;
      if (v < down) low = d; else high = d;
      const next = (d * down) / Math.max(0.02, v);
      d = clamp(next > low && next < high ? next : (low + high) / 2, 0.1, MOST);
    }
    return { depth: d, back };
  }

  _put({ depth, back }, done) { this.said.hand({ depth: Math.round(clamp(depth, 0, MOST) * 10) / 10, back: Math.round(clamp(back, 0.06, 0.5) * 1000) / 1000 }, done); }

  _point(e) { const r = this.root.getBoundingClientRect(), { scale, w } = this.size; return [(((e.clientX - r.x) / scale) * SPAN) / w, (e.clientY - r.y) / scale]; }

  get grip() { const { lines, view } = this; if (!lines || !view?.take.both.length) return null; const x = this.xOf(view.settings); return { x, y: yOf(this.now.b?.[Math.round(x)] ?? -99, this.kickLine.top) }; }

  down(e) {
    if (!this.grip || this.before) return false;
    this.way = null;
    const [x, y] = this._point(e), at = this.xOf(this.view.settings);
    this.held = { id: e.pointerId, dx: at - x, dy: yOf(this.lines.bass[Math.round(at)], this.kickLine.top) - y };
    this.root.setPointerCapture?.(e.pointerId);
    this.dirty = true;
    return true;
  }

  move(e) {
    const [x, y] = this._point(e);
    if (!this.held) { const { grip } = this, near = Boolean(grip) && Math.hypot(((x - grip.x) * this.size.w) / SPAN, y - grip.y) < 30; if (near !== this.over) { this.over = near; this.dirty = true; } return; }
    if (e.pointerId !== this.held.id) return;
    const first = !this.point;
    this.point = [x + this.held.dx, y + this.held.dy];
    if (first) requestAnimationFrame(() => this._drag());
  }

  _drag() {
    const { point } = this;
    if (!point || !this.held) return;
    this.point = null;
    this.last = point;
    this._put(this._settingsAt(...point, true), false);
    const i = Math.round(this.xOf(this.view.settings)), d = this.view.settings.depth;
    if (d > 0.3) this.yields = Math.max(0.2, (this.kickLine.dry.bass[i] - this.lines.bass[i]) / d);
    clearTimeout(this.fine);
    this.fine = setTimeout(() => { if (this.held && this.last) this._put(this._settingsAt(...this.last), false); }, 24);
  }

  up(e) {
    if (!this.held || (e?.pointerId != null && e.pointerId !== this.held.id)) return;
    this._drag();
    clearTimeout(this.fine);
    const { last } = this;
    this.held = this.last = null;
    if (last) this._put(this._settingsAt(...last), true);
    this.dirty = true;
  }

  // ---- every frame

  /** Beat of the song that is heard now, or null while it stands. */
  beat() {
    const { clock: c, effect } = this;
    if (!c || !effect) return null;
    const beat = c.beats + ((effect.context.currentTime - (effect.context.outputLatency || 0) - c.time) * c.bpm) / 60;
    if (beat < c.beats - 0.5) return null;
    return c.end != null && beat >= c.end ? c.start + ((beat - c.end) % (c.end - c.start)) : Math.max(c.start, beat);
  }

  /** The song has come to a passage: the page turns with it. */
  _turnPage(beat) {
    const { laid, line } = this.view, length = laid.where[line]?.length;
    if (!length) return null;
    const total = laid.lengths?.[line] ?? length * 16, local = line === 'song' ? beat : beat % total, key = laid.where[line][Math.floor(local / 16)], page = this.page();
    if (key && key !== page.key) {
      const p = laid.passages.find((q) => q.key === key);
      if (p) {
        const { take, bpm } = this.view, from = (p.at * 60 * take.rate) / bpm, to = ((p.at + p.to - p.from) * 60 * take.rate) / bpm, inside = take.hits.map((_, i) => i).filter((i) => take.hits[i].at >= from - 1 && take.hits[i].at < to), good = inside.filter((i) => take.both.includes(i));
        const next = good.find((i) => take.hits[i].gap > 0.3) ?? good[0] ?? inside[0];
        if (next !== undefined && !this.held) this.pick(next);
      }
    }
    return key === this.page().key ? local % 16 : null;
  }

  loop(time) {
    if (this.gone) return;
    this.timer = requestAnimationFrame(this.loop);
    const { view, g } = this;
    if (!g || !view || !this.lines || document.hidden) return;
    const beat = this.beat(), playing = beat !== null, hint = !this.touched && !this.before && !this.story && !this.way && view.settings.depth > 0 && !this.held && view.hands;
    if (playing !== this.playing) { this.playing = playing; this.dirty = true; this.said.playing?.(playing); }
    if (!this.dirty && !this.way && !playing && !hint) return;
    this.dirty = false;
    const inPage = playing ? this._turnPage(beat) : null;
    this._step(time);
    const { take } = view, page = this.page(), part = this._part(), aside = this.before || this.story, length = page.to - page.from, top = this.kickLine.top, dry = aside ? this.raw.get(page.key) : part;
    const islands = page.hits.map((i, n) => {
      const lines = dry?.lines[n], line = [];
      for (let j = 0; j < 20; j++) { const x = HIT - 8 + j * 16; line.push(lines ? Math.max(0, lines.kick[x] - Math.max(lines.bass[x], lines.kick[x] - 60, top - 30)) : 0); }
      return { at: (take.hits[i].at - page.from) / length, wide: (0.016 * take.rate) / length, line, sunk: take.both.includes(i) && Boolean(dry) && (dry.hits[n].over < GOAL - 1.5 || dry.hits[n].push < -1) };
    });
    const others = dry ? page.hits.map((i, n) => (i !== this.shown && take.both.includes(i) ? dry.lines[n] : null)).filter(Boolean).slice(0, 5) : [], { found } = take;
    const since = this.heardAt && playing ? this.heardAt.since + this.effect.context.currentTime - this.heardAt.time - (this.effect.context.outputLatency || 0) : null, x = this.xOf(view.settings);
    const at = { x, y: yOf(this.now.b[Math.round(x)], top) };
    draw(g, this.ratio, {
      ...this.size, kick: this.now.k, bass: this.now.b, was: this.kickLine.dry.bass, top, others, islands, shown: page.hits.indexOf(this.shown), words: this.words, small: this.small,
      meets: take.both.length > 0, ring: aside ? found.state === 'ring' : Boolean(found.advice.shorten), ringEnd: clamp((take.hits[this.shown]?.gap ?? 0.5) * 1000 - 25, 91, 400), showWas: !this.before,
      handle: aside || !take.both.length || !view.hands ? null : at, held: Boolean(this.held), over: this.over, sun: inPage === null ? (playing ? null : 0) : clamp(inPage / page.beats, 0, 1), glint: since === null || since < 0 ? null : HIT + since * 1000, hint, hintMove: 3 * Math.sin(time / 260),
    });
    this.said.placed?.({ x: (at.x * this.size.w) / SPAN, y: at.y });
  }
}
