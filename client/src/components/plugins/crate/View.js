/** Keeps the pictures of a Crate on the engine while its window is open, and rests when nothing moves. */
import { crateCover } from '@/config/brandAssets';
import { DISCS, homeOf } from '@/lib/audio/effects/crate/discs';
import { COLOURS, Cover, Disc, GREY, drawPart, drawStage } from './Scene';

const TAU = Math.PI * 2;
const TURNS = [100 / 3 / 60, 45 / 60, 78 / 60]; // per second, as in vinyl-processor.js
const KEEP = 4; // large covers

const images = new Map();
function imageOf(id, small) {
  const url = crateCover(id, small);
  if (!images.has(url)) {
    const loading = (async () => { const image = new Image(); image.src = url; await image.decode(); return image; })();
    images.set(url, loading);
    loading.catch(() => images.delete(url));
  }
  return images.get(url);
}
const seedOf = (id) => DISCS.findIndex((d) => d.id === id) + 1;
const covers = new Map(), minis = new Map(); // shared by every Crate

/** A canvas as large as it is seen, and its pen in CSS pixels. */
function penFor(canvas) {
  const w = canvas.clientWidth, h = canvas.clientHeight, k = Math.min(2, window.devicePixelRatio || 1);
  if (!w || !h) return null;
  if (canvas.width !== Math.round(w * k) || canvas.height !== Math.round(h * k)) { canvas.width = Math.round(w * k); canvas.height = Math.round(h * k); }
  const g = canvas.getContext('2d');
  g.setTransform(k, 0, 0, k, 0, 0);
  return [g, w, h];
}

export class View {
  constructor(root) {
    this.root = root;
    this.disc = new Disc();
    this.marks = new Float32Array(240);
    this.angle = 0.02;
    this.spin = { at: -1e9, angle: 0 };
    this.bend = this.hit = 0;
    this.lifted = this.arrived = 1;
    this.state = null;
    this.frame = 0;
    this.last = 0;
    this.listen = ({ data }) => this._heard(data);
    this.draw = this.draw.bind(this);
  }

  follow(node) {
    if (this.port === (node?.port || null)) return;
    this._leave();
    this.port = node?.port || null;
    this.port?.addEventListener('message', this.listen);
    this.port?.start?.();
    this.port?.postMessage({ type: 'watch', on: true });
  }

  _leave() {
    this.port?.postMessage({ type: 'watch', on: false });
    this.port?.removeEventListener('message', this.listen);
    this.port = null;
  }

  _heard(m) {
    if (m.type !== 'spin' || !m.on) return;
    this.spin = { at: performance.now(), angle: m.angle };
    this.bend = m.bend || 0;
    for (const t of m.ticks) {
      const i = Math.floor(t.angle * this.marks.length) % this.marks.length, loud = Math.sqrt(t.level);
      this.marks[i] = Math.min(1, Math.max(this.marks[i], 0.25 + 2.4 * loud));
      this.hit = Math.min(1, Math.max(this.hit, 0.3 + 3 * loud));
    }
    this.wake();
  }

  /** { id, age, own: the record that is chosen and its age, raw, parts, untouched, off, plain: the clean sound is heard, small, calm } */
  set(state) {
    if (this.state && this.state.id !== state.id) this.arrived = 0;
    this.state = state;
    this._cover(state.id);
    this._minis();
    this.wake();
  }

  _cover(id) {
    if (covers.has(id)) { const cover = covers.get(id); covers.delete(id); covers.set(id, cover); return cover; }
    if (id === 'none') { covers.set(id, new Cover(null, 77)); return covers.get(id); }
    if (this.loading !== id) {
      this.loading = id;
      imageOf(id, false).then((image) => {
        if (this.loading === id) this.loading = null;
        if (!covers.has(id)) covers.set(id, new Cover(image, seedOf(id)));
        while (covers.size > KEEP) covers.delete(covers.keys().next().value);
        this.wake();
      }).catch(() => { this.loading = null; });
    }
    return minis.get(id) || covers.values().next().value || null; // the small one until the large one is there
  }

  _minis() {
    for (const disc of DISCS) {
      const canvas = this.root.querySelector(`[data-disc="${disc.id}"] canvas`), { own } = this.state;
      if (!canvas) continue;
      const mini = minis.get(disc.id);
      if (!mini) { imageOf(disc.id, true).then((image) => { if (!minis.has(disc.id)) minis.set(disc.id, new Cover(image, seedOf(disc.id), true)); if (this.state) { this._minis(); this.wake(); } }).catch(() => {}); continue; }
      const picture = mini.at(own.id === disc.id ? own.age : homeOf(disc)), key = `${mini.age}`;
      if (canvas.dataset.age === key) continue;
      canvas.width = canvas.height = mini.n;
      canvas.getContext('2d').drawImage(picture, 0, 0);
      canvas.dataset.age = key;
    }
  }

  wake() { this.frame ||= requestAnimationFrame(this.draw); }

  draw(now) {
    this.frame = 0;
    const { state: s } = this;
    if (!s) return;
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000)), turning = performance.now() - this.spin.at < 400, rate = TURNS[Math.round(s.raw.rpm)] || TURNS[0], loud = !s.plain && !s.calm;
    this.last = now;
    if (turning) this.angle = (this.spin.angle + ((performance.now() - this.spin.at) / 1000) * rate) % 1; else this.bend *= 0.8;
    this.hit *= Math.exp(-dt / 0.07);
    const fade = turning ? Math.exp((-dt * rate) / 0.9) : 0.9;
    let lit = 0;
    for (let i = 0; i < this.marks.length; i++) { this.marks[i] = this.marks[i] < 0.01 ? 0 : this.marks[i] * fade; lit = Math.max(lit, this.marks[i]); }
    const lift = s.plain || !turning ? 1 : 0;
    this.lifted = s.calm || Math.abs(lift - this.lifted) < 0.01 ? lift : this.lifted + (lift - this.lifted) * Math.min(1, dt * 9);
    this.arrived = s.calm ? 1 : Math.min(1, this.arrived + dt * 7);

    const [, light, second] = COLOURS[s.id] || COLOURS.none, colour = s.plain ? GREY[1] : light, cover = this._cover(s.id), stage = this.root.querySelector('.crate-stage'), pen = stage && penFor(stage);
    if (pen && cover) {
      drawStage(...pen, {
        cover: cover.at(s.age), disc: this.disc.draw({ light, second, wear: s.plain ? 0 : s.raw.wear, dust: s.plain ? 0 : Math.max(s.raw.crackle, s.raw.hiss * 0.7), rpm: s.raw.rpm }),
        angle: this.angle, wow: loud ? s.raw.wow : 0, marks: loud ? this.marks : [], hit: loud ? this.hit : 0, lifted: this.lifted, arrived: 1 - (1 - this.arrived) ** 3, small: s.small,
      });
    }
    if (!s.small) for (const part of ['tone', 'drift', 'dust']) {
      const canvas = this.root.querySelector(`[data-part=${part}] canvas`), own = canvas && penFor(canvas);
      if (own) drawPart(...own, part, { amount: s.parts[part], own: s.hand?.[part] ? s.untouched[part] : null, on: !s.off?.[part], light: colour, phase: loud ? this.angle * TAU : 0, bend: loud ? this.bend : 0, hit: loud ? this.hit : 0 });
    }
    if (turning || this.arrived < 1 || this.lifted !== lift || lit > 0 || this.hit > 0.01 || Math.abs(this.bend) > 0.5) this.wake();
  }

  dispose() {
    this._leave();
    cancelAnimationFrame(this.frame);
    this.state = null;
    covers.forEach((_, id) => { if (covers.size > 2) covers.delete(id); });
  }
}
