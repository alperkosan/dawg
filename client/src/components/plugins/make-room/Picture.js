/** Holds the canvases: which bars are seen, what they show, where the song is, and the hand that pulls at a gap. */
import { followInsert } from '@/lib/audio/effects/songTempo';
import { draw, drawHead, lanes, msOf } from './Scene';
import { msAt } from './sound';

const PASSAGE = 16; // beats, see material.js
const REACH = 7; // px around a gap that still take hold of it
const PER_BAR = 210; // ms of the song in 45 px: what is wide enough to see a gap
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const moves = (ms) => ms > 0 && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export class Picture {
  /** on: { page({ label, many }), hand(place, done), place(): number } */
  constructor(box, canvas, over, on) {
    Object.assign(this, { box, canvas, over, on, g: canvas.getContext('2d'), h: over.getContext('2d'), size: null, song: null, shown: null, at: 0, dirty: true, lit: null, held: -1 });
    this.frame = this.frame.bind(this);
  }

  dispose() { this.gone = true; cancelAnimationFrame(this.timer); this.unfollow?.(); }

  follow(effect) {
    this.unfollow?.();
    this.effect = effect;
    this.unfollow = effect?.context ? followInsert(effect, (clock) => { this.clock = clock; this.wake(); }) : null;
  }

  resize(width, height, small, ratio = window.devicePixelRatio || 1) {
    const r = clamp(ratio, 1, 3), old = this.size;
    if (old && old.width === width && old.height === height && old.small === small && old.ratio === r) return;
    this.size = { width, height, small, ratio: r };
    for (const canvas of [this.canvas, this.over]) { canvas.width = Math.max(1, Math.round(width * r)); canvas.height = Math.max(1, Math.round(height * r)); }
    if (this.song) this._bars();
    this.paint();
  }

  paint() { this.dirty = true; this.wake(); }
  wake() { if (!this.timer && !this.gone) this.timer = requestAnimationFrame(this.frame); }

  // ---- which bars

  /** song: { laid, bpm, line, key }: the passages; `line`: what plays, 'song' or a pattern. `key`: another one is another song. */
  open(song, first = 0) {
    const same = this.song?.key === song.key;
    this.song = song;
    if (same) { this._bars(); return; }
    this._bars();
    this.see(first);
  }

  _bars() {
    const { laid } = this.song, barMs = this._longestBar(), fits = this.size ? (this.size.width / 45) * PER_BAR / barMs : 1, n = fits >= 3.4 ? 4 : fits >= 1.7 ? 2 : 1, was = this.pages?.[this.at];
    this.count = n;
    this.pages = (laid?.passages || []).flatMap((p) => Array.from({ length: Math.max(1, Math.ceil((p.to - p.from) / 4 / n)) }, (_, i) => ({ passage: p, bar: i * n, beat: p.at + i * n * 4, zero: msAt(this.song, p.at + i * n * 4), number: Math.floor(p.from / 4) + i * n + 1 })));
    if (!this.pages.length) this.pages = [{ passage: null, bar: 0, beat: 0, zero: 0, number: 1 }];
    const again = was ? this.pages.findIndex((q) => q.passage?.key === was.passage?.key && was.bar >= q.bar && was.bar < q.bar + n) : -1;
    this.at = again >= 0 ? again : clamp(this.at, 0, this.pages.length - 1);
    this._tell();
  }

  /** ms. Where the song moves the tempo, the slowest bar still has to show its gaps. */
  _longestBar() {
    const { laid, bpm } = this.song;
    if (!laid?.tempo) return 240000 / bpm;
    return Math.max(...laid.passages.flatMap((p) => Array.from({ length: Math.ceil((p.to - p.from) / 4) }, (_, i) => msAt(this.song, p.at + 4 * i + 4) - msAt(this.song, p.at + 4 * i))));
  }

  /** The bars around a moment of the recording. */
  see(ms) { this.turn(Math.max(0, this.pages.findLastIndex((q) => q.zero <= ms + 60))); }
  turn(i, number = null) {
    const at = (i + this.pages.length) % this.pages.length;
    if (at === this.at && number === this.number && !this.silent) return;
    this.at = at;
    this.number = number;
    this.silent = null;
    this._tell();
    this.paint();
  }
  _tell() { const from = this.silent ?? this.number ?? this.pages[this.at].number; this.on.page({ from, to: from + this.count - 1, many: this.pages.length > 1 }); }

  /** The beat at which these bars come in a line of time ('song' or a pattern), or null when they do not. */
  spotIn(line) {
    const { passage, bar } = this.pages?.[this.at] || {};
    if (passage?.line === line) return passage.from + bar * 4;
    const i = passage ? (this.song.laid.where[line] || []).indexOf(passage.key) : -1;
    return i < 0 ? null : i * PASSAGE + bar * 4;
  }

  /** The moment `beat` beats after the first bar line that is seen. */
  _msOf(beat) { return msAt(this.song, this.pages[this.at].beat + beat); }

  get range() { const { zero } = this.pages[this.at], long = this._msOf(4 * this.count) - zero, { width, small } = this.size; return { from: zero - ((small ? 34 : 12) / width) * long, to: zero + long, zero }; }

  // ---- what they show

  /**
   * scene: { hits, kick, kickWas, kickEnd, bass, bassWas, kickTop, bassTop, given, grey, showCovered, words }. `ms`: how long the
   * way there takes.
   */
  show(scene, ms = 0) {
    const from = this.shown && { kick: this.mixed?.kick || this.shown.kick, bass: this.mixed?.bass || this.shown.bass };
    this.shown = scene;
    this.mixed = null;
    this.way = moves(ms) && from?.bass?.length === scene.bass?.length && from?.kick?.length === scene.kick?.length && from.bass ? { from, ms, start: performance.now() } : null;
    this.paint();
  }

  light(moment) { if (this.lit !== moment) { this.lit = moment; this.paint(); } }

  _mix(time) {
    const { way, shown } = this, p = clamp((time - way.start) / way.ms, 0, 1), e = p * p * (3 - 2 * p), { from: a, to: b } = this.range, x = Math.max(0, Math.floor(a) - 20), y = Math.ceil(b) + 20;
    if (p >= 1) { this.way = this.mixed = null; return; }
    // Only what is seen has to move
    const between = (was, is) => { if (was === is || !is) return is; const z = is.slice(); for (let i = x; i < Math.min(y, z.length); i++) z[i] = was[i] + (is[i] - was[i]) * e; return z; };
    this.mixed = { kick: between(way.from.kick, shown.kick), bass: between(way.from.bass, shown.bass) };
  }

  // ---- the song

  /** Beat of the song that is heard now, or null while it stands. */
  beat() {
    const { clock: c, effect } = this;
    if (!c || !effect) return null;
    const beat = c.beats + ((effect.context.currentTime - (effect.context.outputLatency || 0) - c.time) * c.bpm) / 60;
    if (beat < c.beats - 0.5) return null;
    return c.end != null && beat >= c.end ? c.start + ((beat - c.end) % (c.end - c.start)) : Math.max(c.start, beat);
  }

  /** Turns to the bars that are heard and returns where in them the song is, in ms of the recording. */
  _follow(beat) {
    const { laid, line } = this.song, keys = laid?.where[line], total = laid?.lengths?.[line] || PASSAGE;
    if (!keys) return null;
    const local = line === 'song' ? beat : beat % total, key = keys[Math.floor(local / PASSAGE)], inside = local % PASSAGE, passage = key && laid.passages.find((p) => p.key === key);
    if (!passage) { // bars without a kick or without the bass were not listened to
      const silent = Math.floor(local / 4 / this.count) * this.count + 1;
      if (silent !== this.silent) { this.silent = silent; this._tell(); this.dirty = true; }
      return this._msOf(local - (silent - 1) * 4);
    }
    const bar = Math.floor(inside / 4), i = this.pages.findIndex((q) => q.passage === passage && bar >= q.bar && bar < q.bar + this.count);
    if (i >= 0 && this.held < 0) this.turn(i, Math.floor((local - inside) / 4) + this.pages[i].bar + 1);
    return msAt(this.song, passage.at + inside);
  }

  frame(time) {
    this.timer = 0;
    const { g, h, shown, size, song } = this;
    if (this.gone || !g || !size || !song) return;
    const beat = document.hidden ? null : this.beat(), playing = beat !== null, head = playing ? this._follow(beat) : null;
    if (this.way) { this._mix(time); this.dirty = true; }
    if (this.dirty || !this.view) {
      this.dirty = false;
      const { zero, ...range } = this.range;
      this.view = { ...size, ...range, zero, msOf: this._msOf.bind(this), bar: this.silent ?? this.number ?? this.pages[this.at].number, hits: [], ...shown, ...this.mixed, empty: Boolean(this.silent) || !shown, lit: this.lit, held: this.held };
      draw(g, this.view);
    }
    if (playing || this.headed) { drawHead(h, this.view, head); this.headed = playing; }
    if (playing || this.way) this.wake();
  }

  // ---- the hand: a gap is taken hold of and pulled towards the middle for more

  _under(e) {
    const { view, shown } = this;
    if (!view || view.empty || !shown?.hands) return null;
    const box = this.box.getBoundingClientRect(), x = ((e.clientX - box.x) / box.width) * view.width, y = ((e.clientY - box.y) / box.height) * view.height, L = lanes(view.width, view.height, view.small);
    if (y < L.gap.y) return null;
    const ms = msOf(view, x), near = (REACH * (view.to - view.from)) / view.width, i = view.hits.findIndex((hit) => ms > hit.at - near && ms < hit.at + (shown.given || 150) + near);
    return i < 0 ? null : { i, down: y < L.bass.mid ? 1 : -1, reach: L.bass.h / 2 };
  }

  down(e) {
    const under = this._under(e);
    if (!under) return false;
    this.grip = { ...under, id: e.pointerId, y: e.clientY, place: this.on.place() };
    this.held = under.i;
    this.box.setPointerCapture?.(e.pointerId);
    return true;
  }
  move(e) {
    const { grip } = this;
    if (!grip) { const over = this._under(e)?.i ?? -1; if (over !== this.held) { this.held = over; this.box.style.cursor = over < 0 ? '' : 'ns-resize'; this.paint(); } return; }
    if (e.pointerId !== grip.id) return;
    grip.last = clamp(grip.place + ((e.clientY - grip.y) * grip.down) / grip.reach, 0, 1);
    this.on.hand(grip.last, false);
  }
  up(e) {
    const { grip } = this;
    if (!grip || (e?.pointerId != null && e.pointerId !== grip.id)) return;
    this.grip = null;
    this.held = -1;
    if (grip.last !== undefined) this.on.hand(grip.last, true);
    this.paint();
  }
  leave() { if (!this.grip && this.held >= 0) { this.held = -1; this.paint(); } }
}
