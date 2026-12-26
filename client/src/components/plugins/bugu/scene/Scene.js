/** Draws the window: a place and its lamps behind, misted glass in front. WebGL 2. Knows nothing of the studio. */
import { CORNERS, GLASS, LAMP_F, LAMP_V, LENS, MIST, PLACE, BLUR, SMALLER } from './shaders';
import { PHOTO_RATIO, WORLDS } from './worlds';

const clamp = (v, low = 0, high = 1) => Math.min(high, Math.max(low, v));
const between = (a, b, t) => (Array.isArray(a) ? a.map((v, i) => v + (b[i] - v) * t) : a + (b - a) * t);
export const TEXT_BAND = 0.3; // the lower part, always misted: the name stands there
export const FIELD = [0.055, 0.44, 0.945, 0.9]; // where the notes are on the glass: x0, y0, x1, y1, y upwards
const LENSES = [0.0036, 0.0105, 0.023, 0.043]; // radius of the discs, in heights of the photograph
const PHOTOS = 3; // kept ready: this one and its neighbours

export class Scene {
  constructor(canvas) {
    const gl = this.gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
    if (!gl || gl.isContextLost()) throw new Error('No WebGL 2');
    this.canvas = canvas;
    this.deep = Boolean(gl.getExtension('EXT_color_buffer_float'));
    gl.getExtension('OES_texture_float_linear');
    this.programs = Object.fromEntries(Object.entries({
      place: [CORNERS, PLACE], lens: [CORNERS, LENS], lamps: [LAMP_V, LAMP_F], smaller: [CORNERS, SMALLER], blur: [CORNERS, BLUR], mist: [CORNERS, MIST], glass: [CORNERS, GLASS],
    }).map(([name, sources]) => [name, this._program(...sources)]));
    const corners = gl.createBuffer(), square = () => { gl.bindBuffer(gl.ARRAY_BUFFER, corners); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); };
    this.square = gl.createVertexArray();
    gl.bindVertexArray(this.square);
    square();
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.lampArray = gl.createVertexArray();
    gl.bindVertexArray(this.lampArray);
    square();
    this.lampBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lampBuffer);
    for (const [at, offset] of [[1, 0], [2, 16]]) { gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 4, gl.FLOAT, false, 32, offset); gl.vertexAttribDivisor(at, 1); }
    this.lamps = 0;
    this.loop = 16;
    this.targets = {};
    this.photos = new Map();
    this.written = [this._texture(4, 4), this._texture(4, 4)];
    this.black = this._texture(2, 2);
    this.strokes = [];
    this.breaths = [];
    this.drops = [];
    this.wiped = new Float32Array(32);
    this.first = 1; // the mist is simply there, not growing
    this.writeIn = 1;
    this.writeOut = this.clock = this.inside = 0;
    this.world = null;
  }

  dispose() { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }

  // ---- WebGL

  _program(vertex, fragment) {
    const { gl } = this, program = gl.createProgram();
    for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(kind);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || 'Shader failed');
      gl.attachShader(program, shader);
    }
    ['p', 'n', 'e'].forEach((name, i) => gl.bindAttribLocation(program, i, name));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'Program failed');
    const uniforms = {};
    for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
      const { name, type, size } = gl.getActiveUniform(program, i);
      uniforms[name.replace('[0]', '')] = { at: gl.getUniformLocation(program, name), type, size };
    }
    return { program, uniforms };
  }

  _filter(min, mag) {
    const { gl } = this;
    for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, min], [gl.TEXTURE_MAG_FILTER, mag], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, key, value);
  }

  _texture(w, h, deep = false) {
    const { gl } = this, texture = gl.createTexture(), half = deep && this.deep;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, half ? gl.RGBA16F : gl.RGBA8, w, h, 0, gl.RGBA, half ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
    this._filter(gl.LINEAR, gl.LINEAR);
    return texture;
  }

  _drop(target) { if (target) { this.gl.deleteTexture(target.texture); this.gl.deleteFramebuffer(target.frame); } }

  _target(name, width, height) {
    const w = Math.max(2, Math.round(width)), h = Math.max(2, Math.round(height)), old = this.targets[name], { gl } = this;
    if (old && old.w === w && old.h === h) return old;
    this._drop(old);
    const target = { w, h, texture: this._texture(w, h, true), frame: gl.createFramebuffer() };
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.texture, 0);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return (this.targets[name] = target);
  }

  _use({ program, uniforms }, values = {}, textures = {}) {
    const { gl } = this;
    gl.useProgram(program);
    let unit = 0;
    for (const name in textures) if (uniforms[name]) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, textures[name]); gl.uniform1i(uniforms[name].at, unit++); }
    for (const name in values) {
      const u = uniforms[name], v = values[name];
      if (!u || v === undefined) continue;
      if (u.type === gl.INT) gl.uniform1i(u.at, v);
      else if (u.type === gl.FLOAT) { if (u.size > 1) gl.uniform1fv(u.at, v); else gl.uniform1f(u.at, v); }
      else if (u.type === gl.FLOAT_VEC2) gl.uniform2fv(u.at, v);
      else if (u.type === gl.FLOAT_VEC3) gl.uniform3fv(u.at, v);
      else if (u.type === gl.FLOAT_VEC4) gl.uniform4fv(u.at, v);
    }
  }

  _draw(target, x = 0, y = 0, w = target?.w, h = target?.h) {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.frame : null);
    gl.viewport(x, y, w, h);
    gl.bindVertexArray(this.square);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  _pass(name, from, to, values) { this._use(this.programs[name], values, { s: from.texture || from }); this._draw(to); }

  // ---- what is shown

  /** A photograph: sharp, and through four openings of the lens. `size` 1 for the whole window, less for a small one. */
  addPhoto(id, image, size = 1) {
    if (this.photos.has(id)) return;
    const { gl } = this, sharp = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, sharp);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
    this._filter(gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR);
    gl.disable(gl.BLEND);
    const names = LENSES.map((_, i) => `lens-${id}-${i}`);
    const levels = LENSES.map((r, i) => {
      const target = this._target(names[i], (i ? 495 : 900) * size, (i ? 330 : 600) * size);
      this._pass('lens', sharp, target, { r, height: image.height });
      return target.texture;
    });
    this.photos.set(id, { sharp, levels, names, kept: size === 1 });
    const large = [...this.photos].filter(([key, photo]) => photo.kept && key !== this.world?.id && key !== this.before?.id && key !== id);
    while (large.length > PHOTOS - 1) this.removePhoto(large.shift()[0]);
  }

  removePhoto(id) {
    const photo = this.photos.get(id);
    if (!photo) return;
    this.gl.deleteTexture(photo.sharp);
    for (const name of photo.names) { this._drop(this.targets[name]); delete this.targets[name]; }
    this.photos.delete(id);
  }

  has(id) { return this.photos.has(id); }

  /** `notes`: [{ t, d, m, s }] in beats of the part that is shown, `beats` long. `echo`: { every } in beats, or null. */
  setNotes(notes, beats, echo) {
    const low = Math.min(...notes.map((n) => n.m)), high = Math.max(...notes.map((n) => n.m)), span = Math.max(7, high - low), out = [];
    notes.forEach((n, i) => {
      const dice = (k) => { const x = Math.sin((i + 1) * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); };
      const y = clamp((n.m - low) / span) * 0.92 + 0.04 + (dice(1) - 0.5) * 0.03;
      for (let k = 0; k <= (echo ? 3 : 0); k++) out.push(n.t, y, Math.max(0.12, n.d), n.s, k, dice(2), dice(3), k * (echo?.every || 0));
    });
    this.lamps = out.length / 8;
    this.loop = beats;
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.lampBuffer);
    this.gl.bufferData(this.gl.ARRAY_BUFFER, new Float32Array(out), this.gl.STATIC_DRAW);
  }

  /** What is written on the glass, white on black. New words are opened by the finger while the mist closes the old ones. */
  write(canvas, fresh = true) {
    const { gl } = this;
    if (fresh) { this.written.reverse(); this.writeOut = this.writeIn; this.writeIn = 0; }
    gl.bindTexture(gl.TEXTURE_2D, this.written[0]);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  }

  choose(id) {
    if (!WORLDS[id] || id === this.world?.id) return;
    this.from = this.world ? this._blended() : null;
    if (this.change > 0.5 || !this.before) this.before = this.world;
    this.world = { ...WORLDS[id], id };
    this.change = this.from ? 0 : 1;
  }

  _blended() {
    if (this.change >= 1 || !this.from) return this.world;
    const out = { ...this.world };
    for (const key of ['mistTint', 'mist', 'rain', 'snow', 'frost', 'beads', 'shake', 'a']) out[key] = between(this.from[key], this.world[key], this.change);
    return out;
  }

  // ---- drawing

  /** How the photograph sits in the window: what sticks out is cut, a little is kept for drifting. */
  _framing(world, w, h) {
    const ratio = w / h, zoom = 1 / 1.035, wide = ratio > PHOTO_RATIO, x = wide ? zoom : (ratio / PHOTO_RATIO) * zoom, y = wide ? (PHOTO_RATIO / ratio) * zoom : zoom;
    const look = ((1 - y) / 2) * (world.look || 0) * 0.92;
    return {
      crop: [x, y], shift: [0.006 * Math.sin(this.clock * 0.11), look + 0.004 * Math.sin(this.clock * 0.083 + 1)],
      horizon: world.horizon ? (world.horizon - 0.5 - look) / y + 0.5 : -1,
    };
  }

  _lamps(target, values, photo) {
    const { gl } = this;
    if (!this.lamps) return;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    this._use(this.programs.lamps, values, { f1: photo?.levels[1] || this.black });
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.frame : null);
    gl.viewport(0, 0, target ? target.w : this.canvas.width, target ? target.h : this.canvas.height);
    gl.bindVertexArray(this.lampArray);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.lamps);
    gl.disable(gl.BLEND);
  }

  _place(target, world, o) {
    const { gl } = this, size = [target.w, target.h], photo = this.photos.get(world.id) || this.photos.get(`${world.id}@`), framing = this._framing(world, target.w, target.h), end = o.small ? '-small' : '';
    const values = {
      size, t: this.clock, far: o.far, ra: world.a, rb: world.b, rc: world.c, beat: o.beat, loop_: this.loop, playing: o.playing, beatSeconds: o.beatSeconds, field: o.field ?? FIELD,
      shape: world.shape, echoLevel: o.echo, shake: world.shake, trail: 0, mirror: 0, bars: o.small ? 0 : o.bars, wiped: this.wiped, ...framing,
    };
    // The lamps alone first: their light spreads and falls on the place
    const light = this._target(`light${end}`, target.w / 4, target.h / 4), a = this._target(`lightA${end}`, target.w / 16, target.h / 16), b = this._target(`lightB${end}`, target.w / 16, target.h / 16);
    gl.bindFramebuffer(gl.FRAMEBUFFER, light.frame);
    gl.viewport(0, 0, light.w, light.h);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this._lamps(light, { ...values, size: [light.w, light.h] }, photo);
    this._pass('smaller', light, a, { px: [1 / light.w, 1 / light.h] });
    for (const step of [1.1, 2.1]) { this._pass('blur', a, b, { px: [step / a.w, 0] }); this._pass('blur', b, a, { px: [0, step / a.h] }); }
    gl.disable(gl.BLEND);
    const view = [photo?.sharp, ...(photo?.levels || [])];
    this._use(this.programs.place, {
      size, ...framing, t: this.clock, blur_: 4 * Math.min(1, o.far * 1.02) ** 0.8, exposure: world.exposure, horizon: world.horizon, small: o.small ? 1 : 0, dry: o.small ? 0 : o.dry || 0, motion: world.life,
    }, { ...Object.fromEntries([0, 1, 2, 3, 4].map((i) => [`f${i}`, view[i] || this.black])), glow: a.texture, mistMap: this.targets.mist0?.texture ?? this.black });
    this._draw(target);
    if (world.mirror > 0) this._lamps(target, { ...values, mirror: world.mirror }, photo);
    this._lamps(target, values, photo);
  }

  /** The same picture at a quarter and a sixteenth of its size, for the light that comes through the mist. */
  _soften(source, end = '') {
    const [a, b, c, d] = [['a', 4], ['b', 4], ['c', 16], ['d', 16]].map(([name, by]) => this._target(`soft${name}${end}`, source.w / by, source.h / by));
    this._pass('smaller', source, a, { px: [1 / source.w, 1 / source.h] });
    this._pass('blur', a, b, { px: [1.35 / a.w, 0] });
    this._pass('blur', b, a, { px: [0, 1.35 / a.h] });
    this._pass('smaller', a, c, { px: [1 / a.w, 1 / a.h] });
    this._pass('blur', c, d, { px: [1.2 / c.w, 0] });
    this._pass('blur', d, c, { px: [0, 1.2 / c.h] });
    return { b1: a.texture, b2: c.texture };
  }

  _glass(world, o) {
    return { t: this.clock * 0.9 + 20, far: o.far, rain: world.rain, beads: world.beads, frost: world.frost, snow: world.snow, fringe: 1, mistTint: world.mistTint, ra: world.a, textBand: TEXT_BAND, life: o.playing };
  }

  /** o: { dt, beat, playing 0..1, far, echo, trail, beatSeconds, dry 0..1, bars, inside, still } */
  frame(o) {
    const { gl } = this, { width: W, height: H } = this.canvas;
    if (!this.world || W < 4) return;
    this.change = Math.min(1, this.change + o.dt / 0.42);
    if (!o.still) this.clock += o.dt * o.playing;
    this.inside += ((o.inside ? 1 : 0) - this.inside) * (1 - Math.exp(-o.dt * 9));
    if (this.inside > 0.01) this.wiped = this.wiped.map((v) => v * (1 - this.inside));
    const world = this._blended(), sharp = this._target('scene', W, H), at = { ...o, far: between(o.far, 0, o.dry) };
    if (this.change < 1 && this.before) {
      const next = this._target('next', W, H);
      this._place(sharp, this.before, at);
      this._place(next, this.world, at);
      gl.enable(gl.BLEND);
      gl.blendColor(0, 0, 0, this.change);
      gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
      this._pass('blur', next, sharp, { px: [0, 0] });
      gl.disable(gl.BLEND);
    } else this._place(sharp, this.world, at);
    const soft = this._soften(sharp);

    const now = this._target('mist0', W / 2.4, H / 2.4), next = this._target('mist1', W / 2.4, H / 2.4);
    if (now.w !== this.mistWidth) { this.mistWidth = now.w; this.first = 1; }
    const thick = between(clamp(world.mist * (0.42 + 1.05 * o.far)), 1.25, this.inside), dropList = this._flow(o.dt);
    const stroke = new Float32Array(96), strokeR = new Float32Array(24), strokeG = new Float32Array(24), breath = new Float32Array(16);
    this.strokes.splice(0, 24).forEach((s, i) => { stroke.set(s.line, i * 4); strokeR[i] = s.r; strokeG[i] = s.g; });
    this.breaths.slice(-4).forEach((b, i) => breath.set([b.x, b.y, b.r, b.g], i * 4));
    this.breaths = this.breaths.filter((b) => (b.left -= o.dt) > 0);
    this._pass('mist', now, next, {
      size: [W, H], t: this.clock * 0.9 + 20, dt: Math.min(0.05, o.dt), thick, textBand: TEXT_BAND, first: this.first, wiped: this.wiped, bars: o.bars, field: FIELD, stroke, strokeR, strokeG, breath,
      seed: (this.world.id.length * 3.7 + this.world.id.charCodeAt(1)) % 17,
    });
    [this.targets.mist0, this.targets.mist1] = [next, now];
    this.first = 0;

    this.writeIn = Math.min(1, this.writeIn + o.dt / 0.28);
    this.writeOut = Math.max(0, this.writeOut - o.dt / 0.22);
    this._use(this.programs.glass, { ...this._glass(world, o), size: [W, H], thick, writeIn: this.writeIn ** 0.7, writeOut: this.writeOut, small: 0, dry: o.dry, dropList, dim: 0.3 * this.inside },
      { s: sharp.texture, ...soft, mistMap: next.texture, writing: this.written[0], writingOld: this.written[1] });
    this._draw(null, 0, 0, W, H);
    // Light that stays on the glass runs down after a note
    if (o.playing > 0 && this.inside < 0.9) {
      this._lamps(null, {
        size: [W, H], t: this.clock, far: at.far, ra: world.a, rb: this.world.b, rc: this.world.c, beat: o.beat, loop_: this.loop, playing: o.playing * (1 - o.dry), beatSeconds: o.beatSeconds, field: FIELD, shape: 0,
        echoLevel: o.echo, shake: 0, mirror: 0, horizon: 0, trail: (0.35 + 0.65 * o.trail) * (1 - this.inside),
      });
    }
  }

  /** Several small windows on one canvas: boxes [{ id, x, y, w, h, far, playing, dim }] in pixels, y from below. */
  frameSmall(boxes, o) {
    const { gl } = this, { width: W, height: H } = this.canvas;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.clearColor(0.018, 0.017, 0.022, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!o.still) this.clock += o.dt * o.playing;
    for (const box of boxes) {
      if (box.w < 8 || !this.photos.has(`${box.id}@`)) continue;
      const world = { ...WORLDS[box.id], id: `${box.id}@` }, sharp = this._target('sceneSmall', box.w, box.h), at = { ...o, far: box.far, playing: box.playing, small: true };
      this._place(sharp, world, { ...at, field: [0.07, 0.42, 0.93, 0.88] });
      const soft = this._soften(sharp, '-small');
      this._use(this.programs.glass, { ...this._glass(world, at), size: [box.w, box.h], thick: clamp(world.mist * (0.25 + 0.8 * box.far)), writeIn: 0, writeOut: 0, small: 1, dry: 0, dim: box.dim || 0 },
        { s: sharp.texture, ...soft, mistMap: soft.b2, writing: this.written[0], writingOld: this.written[1] });
      this._draw(null, box.x, box.y, box.w, box.h);
    }
  }

  // ---- water and fingers

  /** Water gathers where the glass was wiped, gets heavy and runs down, clearing its way. */
  spill(x0, x1, y0, y1, count = 5) {
    for (let i = 0; i < count; i++) {
      const edge = Math.random() < 0.55, x = edge ? (Math.random() < 0.5 ? x0 : x1) + (Math.random() - 0.5) * 0.006 : x0 + (x1 - x0) * Math.random();
      this.drops.push({ x, y: edge ? y0 + (y1 - y0) * Math.random() * 0.8 : y0 + 0.01, r: 0.0062 + 0.0058 * Math.random(), v: 0, wait: 0.15 + 1.6 * Math.random(), life: 3.5 + 3 * Math.random(), turn: Math.random() * 9 });
    }
    this.drops.splice(0, Math.max(0, this.drops.length - 40));
  }

  _flow(dt) {
    const out = new Float32Array(80);
    this.drops = this.drops.filter((d) => {
      if ((d.wait -= dt) > 0) return true;
      if ((d.life -= dt) < 0 || d.y < 0.015) return false;
      if (Math.random() < dt * 2.2) d.pull = Math.random() < 0.35 ? 0.004 : 0.05 + 0.2 * Math.random();
      d.v += ((d.pull ?? 0.08) - d.v) * Math.min(1, dt * 5);
      const x = d.x + Math.sin(d.y * 34 + d.turn) * d.v * dt * 0.16, y = d.y - d.v * dt;
      if (this.strokes.length < 14) this.strokes.push({ line: [d.x, d.y, x, y], r: d.r * 0.5, g: 0.85 });
      Object.assign(d, { x, y });
      return true;
    });
    this.drops.filter((d) => d.wait <= 0).slice(-20).forEach((d, i) => out.set([d.x, d.y, d.r * 1.15, Math.min(1, d.life)], i * 4));
    return out;
  }

  /** A finger on the glass: `g` 1 wipes, 0 mists it again. */
  wipe(x0, y0, x1, y1, r = 0.05, g = 1) { this.strokes.push({ line: [x0, y0, x1, y1], r, g }); }

  breathe(x, y, g, r = 0.2) { this.breaths.push({ x, y, g, r, left: 0.05 }); }
}
