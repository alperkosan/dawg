/**
 * The picture of a Buğu window: reads the effect and the song every frame, draws, and turns fingers into settings.
 * React only builds the buttons around it. Nothing runs while the window is closed or the page is hidden.
 */
import { followInsert } from '@/lib/audio/effects/songTempo';
import { FIELD, Scene, TEXT_BAND } from './scene/Scene';
import { PAGE, lampsOf, partAt } from './view';

const NOTES = [0.125, 0.25, 0.5, 1, 2, 4, 0.75, 1.5, 1 / 3, 2 / 3];
const clamp = (v, low = 0, high = 1) => Math.min(high, Math.max(low, v));
const ORIGIN = '/bugu/';

export class Glass {
  /** `hooks`: { distance(v), wipe(patternId, bar, on), part(part), shown(id), touched() } */
  constructor(root, hooks) {
    Object.assign(this, { root, hooks });
    this.state = { page: 'front', sound: null, wiped: {}, before: false, bypass: false };
    this.quality = 1;
    this.slow = [];
    this.frames = 0;
    this.seen = new Float32Array(32);
    this.paper = document.createElement('canvas');
    this.still = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    this.loading = new Map();
    this.beat = 0;
    this.now = { playing: 0, far: null, dry: 0 };
    this.at = 0;
    this._open();
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(root);
    this.tick = this.tick.bind(this);
    this.timer = requestAnimationFrame(this.tick);
  }

  /** A canvas of its own: one that has lost its graphics card never gets it back. */
  _open() {
    const fresh = () => {
      const canvas = document.createElement('canvas');
      canvas.setAttribute('aria-hidden', 'true');
      this.canvas?.remove();
      this.root.prepend(canvas);
      return (this.canvas = canvas);
    };
    this.scene = null;
    const canvas = fresh();
    try {
      this.scene = new Scene(canvas);
      canvas.addEventListener('webglcontextlost', () => {
        if (this.gone || this.canvas !== canvas) return;
        this.scene = null;
        this.lost = (this.lost || 0) + 1;
        setTimeout(() => { if (!this.gone) { this._open(); this.resize(); this._show(this.state.sound?.id); } }, 300);
      });
    } catch (error) {
      console.info('Buğu draws without WebGL 2:', error.message);
      fresh();
    }
    this.root.classList.toggle('is-flat', !this.scene);
  }

  dispose() {
    cancelAnimationFrame(this.timer);
    this.gone = true;
    this.observer.disconnect();
    this.unfollow?.();
    this.scene?.dispose();
    this.canvas.remove();
  }

  /** The running effect. It can be replaced: a loaded project, a rebuilt chain. */
  follow(effect) {
    if (effect === this.effect) return;
    this.unfollow?.();
    this.effect = effect;
    this.clock = null;
    if (effect?.context) this.unfollow = followInsert(effect, (clock) => { this.clock = clock; });
  }

  set(state) {
    const old = this.state;
    this.state = { ...old, ...state };
    if (this.state.sound?.id !== old.sound?.id) this._show(this.state.sound.id);
    if (this.state.page !== old.page && this.scene) this.scene.first = 1;
    this.stale = true;
  }

  // ---- places

  photo(id, small = false) {
    const key = small ? `${id}@` : id;
    if (!this.loading.has(key)) {
      this.loading.set(key, (async () => {
        const answer = await fetch(`${ORIGIN}${small ? 'small/' : ''}${id}.webp`);
        if (!answer.ok) throw new Error(`${answer.status}`);
        const image = await createImageBitmap(await answer.blob(), { imageOrientation: 'flipY' });
        if (!this.gone) this.scene?.addPhoto(key, image, small ? 0.3 : 1);
        image.close();
      })().finally(() => this.loading.delete(key)));
    }
    return this.loading.get(key);
  }

  /** The picture never runs ahead of the ear: a place appears when it can be seen, and by then its sound is there. */
  async _show(id) {
    if (!id) return;
    const { scene } = this;
    if (scene) {
      try { if (!scene.has(id)) await this.photo(id); } catch { /* the mist and the lamps are there without it */ }
      if (this.gone || this.state.sound?.id !== id) return;
      scene.choose(id);
    }
    this.shown = id;
    this.stale = true;
    this.hooks.shown(id);
  }

  /** What may come next, so that it is there at once. */
  async ready(ids) { for (const id of ids) if (this.scene && !this.gone && !this.scene.has(id)) await this.photo(id).catch(() => {}); }

  // ---- size and writing

  resize() {
    const { width, height } = this.root.getBoundingClientRect(), scale = Math.min(window.devicePixelRatio || 1, 2) * this.quality;
    // The window may be scaled while it opens: its own size counts
    const w = Math.round((this.root.offsetWidth || width) * scale), h = Math.round((this.root.offsetHeight || height) * scale);
    this.scale = scale;
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; if (this.scene) this.scene.first = 1; }
    this.write(false);
  }

  _box(element) {
    let x = 0, y = 0;
    for (let e = element; e && e !== this.root; e = e.offsetParent) { x += e.offsetLeft; y += e.offsetTop; }
    return { x, y, w: element.offsetWidth, h: element.offsetHeight };
  }

  /** White is where a finger has been: the name, and the sliders inside. */
  write(fresh = true) {
    const { root, scene, paper } = this, W = root.offsetWidth, H = root.offsetHeight, name = root.querySelector('.bugu-name');
    if (!W || !name) return;
    // As large as it fits
    const room = this._box(name.parentElement).w, most = Math.min(132, H * (W < 500 ? 0.24 : 0.17));
    name.style.fontSize = `${most}px`;
    let size = Math.min(most, (most * room) / Math.max(1, name.scrollWidth));
    name.style.fontSize = `${size}px`;
    if (!scene) return;
    const g = paper.getContext('2d', { willReadFrequently: true }), scale = Math.min(2, window.devicePixelRatio || 1);
    paper.width = Math.round(W * scale);
    paper.height = Math.round(H * scale);
    g.setTransform(scale, 0, 0, scale, 0, 0);
    g.fillStyle = '#000';
    g.fillRect(0, 0, W, H);
    if (this.state.page !== 'all') {
      const text = name.textContent, set = (px) => { g.font = `660 ${px}px "Archivo Variable"`; g.fontStretch = 'expanded'; g.letterSpacing = `${-0.035 * px}px`; };
      g.fillStyle = '#fff';
      set(size);
      // The canvas knows only steps of width and takes the wider one
      size *= Math.min(1, room / g.measureText(text).width);
      set(size);
      const { x, y: top, h } = this._box(name), y = top + h * 0.86;
      g.filter = `blur(${size * 0.011}px)`;
      g.fillText(text, x, y);
      g.filter = 'none';
      this._runs(g, text, x, y, size, scale);
    }
    if (this.state.page === 'inside') for (const input of root.querySelectorAll('.bugu-dial input')) {
      const box = this._box(input), v = (input.value - input.min) / (input.max - input.min), y = box.y + box.h / 2, power = input.closest('.is-off') ? 0.25 : 1, end = box.x + 9 + v * (box.w - 18), thick = 13;
      g.lineCap = 'round';
      g.strokeStyle = `rgba(255,255,255,${0.3 * power})`;
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(box.x + 3, y);
      g.lineTo(box.x + box.w - 3, y);
      g.stroke();
      g.strokeStyle = g.fillStyle = `rgba(255,255,255,${power})`;
      g.lineWidth = thick;
      g.filter = 'blur(.7px)';
      g.beginPath();
      g.moveTo(box.x + 9, y);
      for (let q = 0; q <= 1; q += 0.08) g.lineTo(box.x + 9 + (end - box.x - 9) * q, y + Math.sin(q * 9 + box.x) * 0.8);
      g.stroke();
      g.beginPath();
      g.ellipse(end, y, thick * 0.67, thick * 0.72, 0, 0, 7);
      g.fill();
      g.filter = 'none';
    }
    scene.write(paper, fresh);
  }

  /** Water runs from under a few letters, always the same ones. */
  _runs(g, text, x, y, size, scale) {
    const wide = g.measureText(text).width, seed = [...text].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7);
    for (let i = 0; i < 5; i++) {
      const a = Math.abs(Math.sin(seed + i * 12.9) * 9999) % 1, b = Math.abs(Math.sin(seed * 1.7 + i * 5.3) * 9999) % 1, at = x + wide * (0.05 + 0.9 * a), long = size * (0.1 + 0.3 * b), thick = size * (0.016 + 0.012 * b);
      if (g.getImageData(Math.max(0, at * scale) | 0, Math.max(0, (y - size * 0.05) * scale) | 0, 1, 1).data[0] < 150) continue;
      const shade = g.createLinearGradient(0, y, 0, y + long);
      shade.addColorStop(0, 'rgba(255,255,255,.95)');
      shade.addColorStop(1, 'rgba(255,255,255,.55)');
      g.fillStyle = shade;
      g.fillRect(at - thick / 2, y - size * 0.06, thick, long);
      g.fillStyle = '#fff';
      g.beginPath();
      g.ellipse(at, y + long - size * 0.05, thick * 0.95, thick * 1.3, 0, 0, 7);
      g.fill();
    }
  }

  // ---- every frame

  /** Beat of the song that is heard now, or null while it stands. */
  songBeat() {
    const { clock: c, effect } = this;
    if (!c || !effect) return null;
    // The clock says when a beat arrives at the effect. It leaves it a little later, and the speakers have their own delay
    const beat = c.beats + ((effect.context.currentTime - (effect.context.outputLatency || 0) - 0.0087 - c.time) * c.bpm) / 60;
    if (beat < c.beats - 0.5) return null;
    return c.end != null && beat >= c.end ? c.start + ((beat - c.end) % (c.end - c.start)) : Math.max(c.start, beat);
  }

  tick(time) {
    this.timer = requestAnimationFrame(this.tick);
    const passed = (time - (this.last ?? time)) / 1000, dt = Math.min(0.1, passed);
    this.last = time;
    if (document.hidden || !this.state.sound) return;
    this._keepUp(passed);
    const { state, scene, now, effect } = this, { sound } = state, beat = this.songBeat(), playing = beat !== null, glide = (from, to, speed) => from + (to - from) * (1 - Math.exp(-dt * speed));
    now.playing = glide(now.playing, playing && !state.bypass ? 1 : 0, 7);
    now.far = now.far === null ? sound.distance : glide(now.far, sound.distance, 13);
    now.dry = glide(now.dry, state.before || state.bypass ? 1 : 0, 14);

    const stage = effect?.stage, part = partAt(stage?.song, beat, this.page || 0), slow = sound.recipe.motion.slow, key = part ? `${part.patternId}|${part.page}|${part.bars}` : '';
    if (part && playing) this.beat = part.local - part.page * PAGE * 4;
    if (stage !== this.stage || key !== this.partKey || this.stale) {
      this.stage = stage;
      this.partKey = key;
      this.part = part;
      this.stale = false;
      const echo = sound.off.trace ? null : { every: NOTES[sound.recipe.trace.echo?.note ?? 3] };
      this.notes = lampsOf(stage?.song, (stage?.channels || []).map((c) => c.id), part, slow);
      scene?.setNotes(this.notes, part ? part.bars * 4 : 16, echo);
      this.hooks.part(part);
    }
    const bars = part?.bars || 4, clean = state.wiped[part?.patternId] || [];
    for (let b = 0; b < 32; b++) {
      const goal = part && b < bars && clean.includes(part.page * PAGE + b) ? 1 : 0;
      this.seen[b] += Math.sign(goal - this.seen[b]) * Math.min(Math.abs(goal - this.seen[b]), dt / 0.28);
      if (scene) scene.wiped[b] = this.seen[b];
    }
    const { echo, echoGain = 0.5, roomGain = 0.5 } = sound.recipe.trace, bpm = this.clock?.bpm || stage?.song.bpm || 120;
    const o = {
      dt, beat: this.beat, playing: now.playing, far: now.far, dry: now.dry, bars, beatSeconds: 60 / bpm, still: Boolean(this.still?.matches), inside: state.page === 'inside',
      echo: echo ? clamp(Math.sqrt(echoGain * echo.feedback) * 0.85, 0, 0.75) : 0, trail: clamp(roomGain / 1.6),
    };
    if (!scene) { this._flat(o); return; }
    if (state.page === 'all') { this._small(o); return; }
    if (playing && part && !state.before && !state.bypass && !sound.off.breath && effect?.status.breath === 'ready') this._breathe(sound, part, clean);
    scene.frame(o);
  }

  /** A slow graphics card gets fewer pixels, not fewer frames. */
  _keepUp(passed) {
    if (!(passed < 3) || (this.frames += Math.max(1, passed * 30)) < 40) return;
    const { slow } = this;
    slow.push(passed);
    if (slow.length < 50 && !(slow.length >= 5 && slow.reduce((a, b) => a + b) > 1.2)) return;
    const middle = slow.sort((a, b) => a - b)[slow.length >> 1]; // one hiccup does not count
    this.slow = [];
    if (middle <= 0.0202 || this.quality <= 0.36) return;
    this.quality = Math.max(0.36, this.quality * (middle > 0.1 ? 0.36 : middle > 0.035 ? 0.5 : 0.72));
    this.frames = 20;
    this.resize();
  }

  /** Somebody breathes on the glass where the phrase is about to begin. */
  _breathe(sound, part, clean) {
    const { recipe } = sound, reach = recipe.breath.beats * 1.25, from = part.page * PAGE * 4, { notes, stage } = this;
    if (!notes.length) return;
    const low = Math.min(...notes.map((n) => n.m)), high = Math.max(...notes.map((n) => n.m));
    const wanted = new Set(this.effect.score?.breaths.map((b) => b.id));
    for (const p of stage.laid.phrases) {
      if (p.patternId !== part.patternId || !wanted.has(p.id)) continue;
      const at = p.local - from, left = at - this.beat;
      if (left < 0 || left > reach || at >= part.bars * 4 || clean.includes(Math.floor(p.local / 4))) continue;
      const u = 1 - left / reach, near = notes.filter((n) => Math.abs(n.t - at) < 0.3), pitch = near.length ? near.reduce((s, n) => s + n.m, 0) / near.length : (low + high) / 2;
      this.scene.breathe(FIELD[0] + (at / (part.bars * 4)) * (FIELD[2] - FIELD[0]), FIELD[1] + ((pitch - low) / Math.max(7, high - low)) * (FIELD[3] - FIELD[1]), u ** 1.5 * (0.55 + 0.45 * (recipe.breath.amount ?? 0.8)), 0.1 + 0.17 * u * Math.min(1.4, 0.7 + recipe.breath.beats));
    }
  }

  _small(o) {
    const boxes = [...this.root.querySelectorAll('.bugu-small')].map((b) => {
      const box = this._box(b), { id } = b.dataset;
      if (!this.scene.has(`${id}@`)) this.photo(id, true).catch(() => {});
      const other = this.state.trying && id !== this.state.sound.id;
      return { id, x: Math.round(box.x * this.scale), y: Math.round((this.root.offsetHeight - box.y - box.h) * this.scale), w: Math.round(box.w * this.scale), h: Math.round(box.h * this.scale), far: Number(b.dataset.far), playing: o.playing * (other ? 0.45 : 1), dim: other ? 0.45 : 0 };
    });
    this.scene.frameSmall(boxes, o);
  }

  /** Without WebGL: the picture is a style, the lamps are circles. */
  _flat(o) {
    const g = this.canvas.getContext('2d'), { width: W, height: H } = this.canvas, { part } = this;
    if (!g) return;
    g.clearRect(0, 0, W, H);
    if (this.state.page !== 'front' || !part) return;
    const beats = part.bars * 4, low = Math.min(...this.notes.map((n) => n.m)), high = Math.max(...this.notes.map((n) => n.m));
    for (let b = 0; b < part.bars; b++) if (this.seen[b]) { g.fillStyle = `rgba(255,255,255,${0.16 * this.seen[b]})`; g.fillRect((FIELD[0] + (b / part.bars) * (FIELD[2] - FIELD[0])) * W, H * 0.05, ((FIELD[2] - FIELD[0]) / part.bars) * W, H * 0.62); }
    for (const n of this.notes) {
      const age = (((o.beat - n.t) % beats) + beats) % beats, lit = o.playing * (age < n.d ? 1 : Math.exp((n.d - age) * 1.5));
      g.fillStyle = `rgba(255,226,170,${0.16 + 0.8 * lit})`;
      g.beginPath();
      g.arc((FIELD[0] + (n.t / beats) * (FIELD[2] - FIELD[0])) * W, (1 - FIELD[1] - ((n.m - low) / Math.max(7, high - low)) * (FIELD[3] - FIELD[1])) * H, H * (0.008 + 0.022 * o.far), 0, 7);
      g.fill();
    }
  }

  // ---- fingers

  barAt(x) { return clamp(Math.floor(((x - FIELD[0]) / (FIELD[2] - FIELD[0])) * this.part.bars), 0, this.part.bars - 1); }

  place(event) {
    const r = this.root.getBoundingClientRect();
    return [(event.clientX - r.left) / r.width, 1 - (event.clientY - r.top) / r.height, r];
  }

  isWiped(bar) { return (this.state.wiped[this.part?.patternId] || []).includes(this.part.page * PAGE + bar); }

  down(event) {
    if (event.button || this.state.page !== 'front') return;
    const [x, y] = this.place(event);
    this.hand = { x, y, from: x, cx: event.clientX, cy: event.clientY, far: this.state.sound.distance, kind: null, time: performance.now(), touched: new Map() };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  move(event) {
    const { hand } = this;
    if (!hand) return;
    const [x, y, r] = this.place(event), dx = event.clientX - hand.cx, dy = event.clientY - hand.cy;
    if (!hand.kind) {
      if (Math.hypot(dx, dy) < 7) return;
      hand.kind = Math.abs(dy) > Math.abs(dx) * 1.1 ? 'far' : 'wipe';
      if (hand.kind === 'wipe' && !this.part) { this.hand = null; return; }
      hand.on = hand.kind === 'wipe' && !this.isWiped(this.barAt(hand.from));
      event.currentTarget.dataset.hand = hand.kind;
    }
    if (hand.kind === 'far') this.hooks.distance(clamp(hand.far - dy / (r.height * 0.55)));
    else {
      const steps = Math.max(1, Math.ceil(Math.abs(x - hand.x) / 0.03)), at = (a, b, k) => a + ((b - a) * k) / steps, bar = (FIELD[2] - FIELD[0]) / this.part.bars;
      for (let i = 0; i < steps; i++) this.scene?.wipe(at(hand.x, x, i), at(hand.y, y, i), at(hand.x, x, i + 1), at(hand.y, y, i + 1), 0.052, hand.on ? 1 : 0);
      // A bar counts when the finger has crossed a good part of it
      for (let q = Math.min(x, hand.x); q <= Math.max(x, hand.x); q += bar / 24) {
        const b = this.barAt(q), seen = hand.touched.get(b) ?? [q, q];
        seen[0] = Math.min(seen[0], q);
        seen[1] = Math.max(seen[1], q);
        hand.touched.set(b, seen);
        if (seen[1] - seen[0] > bar * 0.38 && this.isWiped(b) !== hand.on) this._wipeBar(b, hand.on);
      }
    }
    Object.assign(hand, { x, y });
  }

  up(event) {
    const { hand } = this;
    this.hand = null;
    delete event.currentTarget.dataset.hand;
    if (hand && !hand.kind && this.part && performance.now() - hand.time < 600) this.turnBar(this.barAt(hand.from));
  }

  _wipeBar(bar, on) {
    this.hooks.wipe(this.part.patternId, this.part.page * PAGE + bar, on);
    if (!on || !this.scene) return;
    const wide = (FIELD[2] - FIELD[0]) / this.part.bars, from = FIELD[0] + bar * wide;
    setTimeout(() => { if (!this.gone) this.scene.spill(from, from + wide, TEXT_BAND + 0.1, 0.93, 6); }, 260);
  }

  /** A tap: a hand wipes the bar from top to bottom, or mists it again. */
  turnBar(bar) {
    const on = !this.isWiped(bar), wide = (FIELD[2] - FIELD[0]) / this.part.bars, from = FIELD[0] + bar * wide;
    this._wipeBar(bar, on);
    let i = 0, last = null;
    const step = () => {
      for (let k = 0; k < 2; k++, i++) {
        if (i > 16 || this.gone) return;
        const u = i / 16, at = [from + wide * (0.5 + 0.42 * Math.sin(u * 17)), 0.95 - u * (0.87 - TEXT_BAND)];
        if (last) this.scene?.wipe(...last, ...at, 0.06, on ? 1 : 0);
        last = at;
      }
      requestAnimationFrame(step);
    };
    step();
  }
}
