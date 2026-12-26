/**
 * The stage itself (Three.js). Left/right is pan, near/far is volume, and height is frequency:
 * every channel stands as a body shaped by its spectrum, all on one scale, so the loud ones are
 * the big ones. Where another sound covers it the body is hollow: that part is not heard.
 */
import * as THREE from 'three';
import { BANDS, freqToT, outline, sideBySide, sizeOf, centre, tToFreq } from './mixAnalysis';
import { stagePaint } from './stagePaint';

const PAN_WIDTH = 4.5;
const Z_LOUD = 2.4;
const Z_QUIET = -3.8;
const WALL_Z = Z_QUIET - 0.9;
const VOL_MIN = -60;
const VOL_MAX = 12;
const ZONES_REST_Z = 0;     // where most channels stand
const FLOOR_Y = 0.3;
const HEIGHT = 4;
const BODY_WIDTH = 0.5;
const PULL_PER_DB = 0.045;  // how far a body is pushed or pulled for one dB
const EDGE = 0.07;          // thin bodies can be touched this far beside them
const RING_MIN = 0.5;
const RING_SPAN = 1.3;
const UP = new THREE.Vector3(0, 1, 0);

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const panToX = (pan = 0) => clamp(pan, -1, 1) * PAN_WIDTH;
export const xToPan = (x) => clamp(x / PAN_WIDTH, -1, 1);
export const volumeToZ = (db = 0) => Z_QUIET + ((clamp(db, VOL_MIN, VOL_MAX) - VOL_MIN) / (VOL_MAX - VOL_MIN)) ** 2.2 * (Z_LOUD - Z_QUIET);
export const zToVolume = (z) => {
  const db = VOL_MIN + ((clamp(z, Z_QUIET, Z_LOUD) - Z_QUIET) / (Z_LOUD - Z_QUIET)) ** (1 / 2.2) * (VOL_MAX - VOL_MIN);
  return Math.abs(db) < 0.4 ? 0 : Math.round(db * 10) / 10;
};
const yOf = (f) => FLOOR_Y + freqToT(f) * HEIGHT;

export const ZONES = [60, 250, 1000, 4000, 12000];
export const VIEWS = {
  perspective: { theta: 0, phi: 1.2, radius: 9.4, targetY: 1.75 },
  front: { theta: 0, phi: Math.PI / 2, radius: 8, targetY: 2.35 },
};
const FRONT_FROM = 1.42;
/** Work is done from the front, where every channel stands free; the room is for looking around. */
export const FIRST_VIEW = 'front';
export const isFront = (view) => view.phi > FRONT_FROM;

// Seen from the front the eye steps far back and zooms in. Without perspective a height means the
// same frequency at every depth, so the lines can be read against any sound.
const LENS = 42;
const FAR_LENS = 1.6;
const half = (deg) => Math.tan((deg * Math.PI) / 360);
const REST_SIZE = 0.85;     // how much of a body stands while its channel is quiet

const BODY_VERTEX = /* glsl */`
  uniform float uBands[${BANDS}];
  uniform float uCovered[${BANDS}];
  uniform float uWidth;
  varying float vBand;
  varying float vCovered;
  varying float vRim;
  varying float vHeight;
  void main() {
    vHeight = position.y + 0.5;
    float at = clamp((position.y + 0.5) * ${BANDS}.0 - 0.5, 0.0, ${BANDS - 1}.0);
    int low = int(floor(at));
    int high = min(low + 1, ${BANDS - 1});
    float a = 0.0;
    float b = 0.0;
    float c = 0.0;
    float d = 0.0;
    for (int i = 0; i < ${BANDS}; i++) { if (i == low) { a = uBands[i]; c = uCovered[i]; } if (i == high) { b = uBands[i]; d = uCovered[i]; } }
    float between = smoothstep(0.0, 1.0, fract(at));
    vBand = mix(a, b, between);
    vCovered = mix(c, d, between);
    float r = 0.012 + uWidth * vBand * vBand;
    vec4 seen = modelViewMatrix * vec4(position.x * r, ${FLOOR_Y} + (position.y + 0.5) * ${HEIGHT}.0, position.z * r, 1.0);
    vec3 n = normalize(normalMatrix * vec3(position.x, 0.0, position.z));
    vRim = 1.0 - abs(dot(n, normalize(-seen.xyz)));
    gl_Position = projectionMatrix * seen;
  }`;
const BODY_FRAGMENT = /* glsl */`
  uniform vec3 uColor;
  uniform float uAlpha;
  uniform vec3 uFocus;
  varying float vBand;
  varying float vCovered;
  varying float vRim;
  varying float vHeight;
  void main() {
    // Heard: filled. Covered by another sound: an outline with a few thin rungs
    float filled = 0.42 + 0.7 * pow(vRim, 1.7);
    float rung = smoothstep(0.62, 0.8, abs(fract(vHeight * 44.0) * 2.0 - 1.0));
    float hollow = 0.03 + 0.3 * rung + 0.9 * smoothstep(0.6, 0.95, vRim);
    float glow = mix(filled, hollow, smoothstep(0.25, 0.7, vCovered));
    // While one region is listened to, the rest steps back
    float away = smoothstep(uFocus.y * 0.8, uFocus.y * 1.4, abs(vHeight - uFocus.x));
    glow *= 1.0 + uFocus.z * mix(0.5, -0.86, away);
    gl_FragColor = vec4(uColor * (0.75 + min(vBand, 1.0) * 0.6), uAlpha * glow * smoothstep(0.02, 0.3, vBand));
  }`;

const focus = { value: new THREE.Vector3(0.5, 0.08, 0) }; // height, half width, how much; one for all bodies
const bodyMaterial = (color, width) => new THREE.ShaderMaterial({
  uniforms: { uBands: { value: new Float32Array(BANDS) }, uCovered: { value: new Float32Array(BANDS) }, uWidth: { value: width }, uColor: { value: new THREE.Color(color) }, uAlpha: { value: 0 }, uFocus: focus },
  vertexShader: BODY_VERTEX, fragmentShader: BODY_FRAGMENT,
  transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
});

/** Channels at the same spot step aside so each can be seen and grabbed. Only the picture moves, not the mix. */
function placeChannels(tracks, front, halfWidth) {
  if (front) {
    // Depth is not seen from here: they stand in a row, from left to right as they are panned
    const limit = Math.min(PAN_WIDTH + 0.4, Math.max(1, halfWidth - 1.4)); // room for the names of the frequency lines
    const gap = Math.min(0.95, (2 * limit) / Math.max(1, tracks.length - 1));
    const row = sideBySide(tracks.map((t) => panToX(t.pan)), gap, limit);
    return new Map(tracks.map((t, i) => [t.id, { x: row[i], z: volumeToZ(t.volume ?? 0), room: gap }]));
  }
  const points = tracks.map((t) => ({ id: t.id, x: panToX(t.pan), z: volumeToZ(t.volume ?? 0) }));
  const gap = 0.72;
  for (let round = 0; round < 6; round++) {
    points.forEach((p, i) => {
      for (let j = i + 1; j < points.length; j++) {
        const q = points[j];
        const dist = Math.hypot(q.x - p.x, q.z - p.z);
        if (dist >= gap) continue;
        const angle = dist > 0.001 ? Math.atan2(q.z - p.z, q.x - p.x) : i * 2.39996 + j * 1.1;
        const push = (gap - dist) / 2;
        p.x -= Math.cos(angle) * push; p.z -= Math.sin(angle) * push;
        q.x += Math.cos(angle) * push; q.z += Math.sin(angle) * push;
      }
    });
  }
  return new Map(points.map((p) => [p.id, { x: clamp(p.x, -PAN_WIDTH - 0.5, PAN_WIDTH + 0.5), z: clamp(p.z, Z_QUIET - 0.4, Z_LOUD + 0.4) }]));
}

/**
 * @param state live object the component keeps current: { tracks, activeId, hoveredId, draggingId, muted, soloed, bands, space(track), covered, taps, visible, touch }
 * @param onFrame called after each drawn frame with `project(x, y, z)` for the HTML layer
 */
export function createStage(container, state, onFrame) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  container.appendChild(renderer.domElement);

  const stem = new THREE.Vector3();
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x000000, 0.04);
  const camera = new THREE.PerspectiveCamera(LENS, 1, 0.1, 60);
  scene.add(new THREE.AmbientLight(0xd8dde8, 0.6));
  const key = new THREE.DirectionalLight(0xf2efea, 1.1);
  key.position.set(3, 9, 5);
  scene.add(key);

  const trash = [];
  const own = (x) => { trash.push(x); return x; };
  // What follows the theme, by the name of its paint
  const painted = [];
  const paintedAs = (name, material) => { painted.push([name, material]); return material; };
  const line = (points, name, opacity, parent = scene) => {
    const l = new THREE.Line(own(new THREE.BufferGeometry().setFromPoints(points)), paintedAs(name, own(new THREE.LineBasicMaterial({ transparent: true, opacity, toneMapped: false }))));
    parent.add(l);
    return l;
  };
  const v = (x, y, z) => new THREE.Vector3(x, y, z);

  // --- Room: floor with volume arcs, back wall with frequency lines ---
  const floor = new THREE.Mesh(own(new THREE.CircleGeometry(7, 64)), paintedAs('floor', own(new THREE.MeshBasicMaterial({ toneMapped: false }))));
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  const listener = 3.6;
  [[0, 0.3, 'ink'], [-6, 0.22, 'quiet'], [-12, 0.17, 'quiet'], [-24, 0.13, 'quiet']].forEach(([db, opacity, name]) => {
    const r = listener - volumeToZ(db);
    const arc = [];
    for (let i = 0; i <= 72; i++) {
      const a = -Math.PI / 2 + (i / 72 - 0.5) * 2.05;
      const p = v(Math.cos(a) * r, 0.012, listener + Math.sin(a) * r);
      if (Math.abs(p.x) <= PAN_WIDTH + 0.9 && p.z >= Z_QUIET - 0.7) arc.push(p);
    }
    if (arc.length > 2) line(arc, name, opacity);
  });
  [[0, 0.18], [-PAN_WIDTH - 0.4, 0.1], [PAN_WIDTH + 0.4, 0.1]].forEach(([x, opacity]) => line([v(0, 0.012, listener), v(x, 0.012, Z_QUIET)], 'ink', opacity));
  // They stand at the depth of the sound that is looked at: only there does perspective leave them right
  const zones = new THREE.Group();
  ZONES.forEach((f) => line([v(-PAN_WIDTH - 1.1, yOf(f), 0), v(PAN_WIDTH + 1.1, yOf(f), 0)], 'ink', 0.13, zones));
  zones.position.z = ZONES_REST_Z;
  scene.add(zones);

  // The whole mix as a shadow on the wall
  const bodyGeometry = own(new THREE.CylinderGeometry(1, 1, 1, 26, 72, true));
  const wall = new THREE.Mesh(bodyGeometry, own(bodyMaterial(0x8f8a80, 3.6)));
  wall.scale.z = 0.02;
  wall.position.z = WALL_Z;
  wall.frustumCulled = false;
  wall.material.uniforms.uAlpha.value = 0.1;
  scene.add(wall);

  const orbGeometry = own(new THREE.SphereGeometry(0.13, 24, 18));
  const busGeometry = own(new THREE.OctahedronGeometry(0.19, 0));
  const grabGeometry = own(new THREE.SphereGeometry(0.3, 10, 8));
  const discGeometry = own(new THREE.CircleGeometry(1, 48));
  const footGeometry = own(new THREE.RingGeometry(0.1, 0.14, 24));
  const stemGeometry = own(new THREE.BufferGeometry().setFromPoints([v(0, 0, 0), v(0, 1, 0)]));
  const grabMaterial = own(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));

  // --- Only the selected channel carries these ---
  const spaceRing = new THREE.Mesh(own(new THREE.TorusGeometry(1, 0.012, 8, 72)), paintedAs('ink', own(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.7, toneMapped: false }))));
  spaceRing.rotation.x = Math.PI / 2;
  scene.add(spaceRing);

  // --- A glowing bridge at the height where one sound covers another ---
  const clashMaterial = paintedAs('covered', own(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false })));
  const bridgeGeometry = own(new THREE.CylinderGeometry(0.022, 0.022, 1, 8));
  const collarGeometry = own(new THREE.TorusGeometry(0.26, 0.02, 8, 32));
  const clashNodes = [0, 1, 2].map(() => {
    const group = new THREE.Group();
    const bridge = new THREE.Mesh(bridgeGeometry, clashMaterial);
    const collars = [0, 1].map(() => { const c = new THREE.Mesh(collarGeometry, clashMaterial); c.rotation.x = Math.PI / 2; group.add(c); return c; });
    group.add(bridge);
    group.visible = false;
    scene.add(group);
    return { group, bridge, collars };
  });

  // --- Channels ---
  const nodes = new Map();
  let paint = stagePaint();
  const blend = (material) => { material.blending = paint.light ? THREE.NormalBlending : THREE.AdditiveBlending; };
  const paintNode = (node) => {
    [node.body, node.haze].forEach((mesh) => blend(mesh.material));
    node.stem.material.color.set(paint.ink);
  };
  const makeNode = (track) => {
    const group = new THREE.Group();
    const basic = (opacity, extra) => new THREE.MeshBasicMaterial({ transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, ...extra });
    const body = new THREE.Mesh(bodyGeometry, bodyMaterial(track.color, BODY_WIDTH));
    body.frustumCulled = false;
    const orb = new THREE.Mesh(track.type === 'bus' ? busGeometry : orbGeometry, new THREE.MeshStandardMaterial({ color: 0x14151c, roughness: 0.36, metalness: 0.6 }));
    const grab = new THREE.Mesh(grabGeometry, grabMaterial);
    grab.userData.id = track.id;
    const foot = new THREE.Mesh(footGeometry, basic(0.25));
    const haze = new THREE.Mesh(discGeometry, basic(0, { blending: THREE.AdditiveBlending }));
    foot.rotation.x = haze.rotation.x = -Math.PI / 2;
    foot.position.y = 0.02;
    haze.position.y = 0.015;
    const stem = new THREE.Line(stemGeometry, new THREE.LineBasicMaterial({ transparent: true, opacity: 0.12, toneMapped: false }));
    group.add(body, orb, grab, foot, haze, stem);
    scene.add(group);
    const node = { group, body, orb, grab, foot, haze, stem, x: panToX(track.pan), z: volumeToZ(track.volume ?? 0), y: 0.55, level: 0, live: new Float32Array(BANDS), known: new Float32Array(BANDS), covered: new Float32Array(BANDS) };
    nodes.set(track.id, node);
    paintNode(node);
    return node;
  };
  const dropNode = (id) => {
    const n = nodes.get(id);
    scene.remove(n.group);
    [n.body, n.orb, n.foot, n.haze, n.stem].forEach((m) => m.material.dispose());
    nodes.delete(id);
  };

  // The height that is pointed at, listened to or pulled
  const mark = new THREE.Mesh(own(new THREE.TorusGeometry(1, 0.018, 8, 48)), paintedAs('ink', own(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.9, depthTest: false, toneMapped: false }))));
  mark.rotation.x = Math.PI / 2;
  mark.visible = false;
  scene.add(mark);
  /** Half the thickness of a body at a height, 0..1 from bottom to top. */
  const girth = (node, t) => {
    const { uBands, uWidth } = node.body.material.uniforms;
    const at = clamp(t * BANDS - 0.5, 0, BANDS - 1);
    const low = Math.floor(at);
    const size = uBands.value[low] + (uBands.value[Math.min(low + 1, BANDS - 1)] - uBands.value[low]) * (at - low);
    return 0.012 + uWidth.value * size * size;
  };

  const repaint = () => {
    paint = stagePaint();
    renderer.setClearColor(paint.ground, 1);
    scene.fog.color.set(paint.ground);
    painted.forEach(([name, material]) => material.color.set(paint[name]));
    wall.material.uniforms.uColor.value.set(paint.quiet);
    blend(wall.material);
    blend(clashMaterial);
    nodes.forEach(paintNode);
  };
  repaint();

  // --- Camera ---
  const view = { ...VIEWS[FIRST_VIEW] };
  const goal = { ...VIEWS[FIRST_VIEW] };
  const right = new THREE.Vector3();
  const spot = new THREE.Vector3();
  let width = 1;
  let height = 1;
  const project = (x, y, z) => {
    spot.set(x, y, z).project(camera);
    return { x: (spot.x * 0.5 + 0.5) * width, y: (-spot.y * 0.5 + 0.5) * height, ahead: spot.z < 1 };
  };

  // A still picture costs nothing: draw only while something moves
  let awakeUntil = 0;
  const wake = (ms = 900) => { awakeUntil = Math.max(awakeUntil, performance.now() + ms); };

  let places = new Map();
  let placedFor = null;
  let placedFront = false;

  const resize = () => {
    width = Math.max(1, container.clientWidth);
    height = Math.max(1, container.clientHeight);
    camera.aspect = width / height;
    renderer.setSize(width, height);
    placedFor = null;
    wake();
  };
  const watcher = new ResizeObserver(resize);
  watcher.observe(container);
  resize();

  let frame = 0;

  const drawSelection = (now) => {
    const node = nodes.get(state.activeId);
    const track = node && state.tracks.find((t) => t.id === state.activeId);
    const show = Boolean(track);
    const space = show ? state.space(track) : null;
    spaceRing.visible = show && space !== null;
    if (!show) return null;

    const radius = RING_MIN + (space || 0) * RING_SPAN;
    spaceRing.scale.setScalar(radius);
    spaceRing.position.set(node.x, 0.03, node.z);

    const bottom = project(node.x, FLOOR_Y, node.z);
    const top = project(node.x, FLOOR_Y + HEIGHT, node.z);
    const middle = project(node.x, 2, node.z);
    const aside = project(node.x + right.x, 2, node.z + right.z);
    const perUnit = Math.hypot(aside.x - middle.x, aside.y - middle.y);
    return {
      now,
      pixelsPerDb: perUnit * PULL_PER_DB,
      pixelsPerSpace: perUnit * RING_SPAN,
      pixelsTall: Math.max(40, Math.hypot(top.x - bottom.x, top.y - bottom.y)),
      points: state.bands.map((b) => {
        // On the edge of the body, where the filter works
        const shift = girth(node, freqToT(b.frequency)) + 0.05;
        return { id: b.id, ...project(node.x + right.x * shift, yOf(b.frequency), node.z + right.z * shift) };
      }),
      ring: space === null ? null : project(node.x - right.x * radius, 0.03, node.z - right.z * radius),
    };
  };

  const drawClashes = (now) => {
    clashMaterial.opacity = 0.55 + 0.3 * Math.sin(now / 260);
    clashNodes.forEach((c, i) => {
      const clash = state.covered[i];
      const a = clash && nodes.get(clash.a);
      const b = clash && nodes.get(clash.b);
      c.group.visible = Boolean(a && b);
      if (!c.group.visible) return;
      const y = yOf(clash.freq);
      c.collars[0].position.set(a.x, y, a.z);
      c.collars[1].position.set(b.x, y, b.z);
      c.bridge.position.set((a.x + b.x) / 2, y, (a.z + b.z) / 2);
      c.bridge.scale.y = Math.max(0.01, Math.hypot(b.x - a.x, b.z - a.z));
      c.bridge.rotation.set(0, -Math.atan2(b.z - a.z, b.x - a.x), Math.PI / 2, 'YXZ');
    });
  };

  const animate = (now) => {
    frame = requestAnimationFrame(animate);
    if (!state.visible) return;
    const { taps, tracks } = state;
    if (now - taps.lastSync > 1000) taps.sync(tracks, now);
    const measured = taps.read(now);
    if (measured) { wake(500); state.onMeasured?.(now); }
    if (placedFor !== tracks || placedFront !== isFront(goal)) {
      placedFor = tracks;
      placedFront = isFront(goal);
      taps.place(tracks, now);
      places = placeChannels(tracks, placedFront, goal.radius * half(LENS) * camera.aspect);
      const ids = new Set(tracks.map((t) => t.id));
      [...nodes.keys()].filter((id) => !ids.has(id)).forEach(dropNode);
      wake();
    }
    if (now > awakeUntil) return;

    ['theta', 'phi', 'radius', 'targetY'].forEach((k) => {
      const step = (goal[k] - view[k]) * 0.14;
      view[k] += step;
      if (Math.abs(step) > 0.0005) wake(200);
    });
    const flat = clamp((view.phi - FRONT_FROM) / (Math.PI / 2 - FRONT_FROM), 0, 1);
    camera.fov = LENS * (FAR_LENS / LENS) ** flat;
    const away = (view.radius * half(LENS)) / half(camera.fov);
    camera.near = Math.max(0.1, away - 20);
    camera.far = away + 40;
    camera.updateProjectionMatrix();
    scene.fog.density = 0.04 * (view.radius / away);
    camera.position.set(Math.sin(view.theta) * Math.sin(view.phi) * away, view.targetY + Math.cos(view.phi) * away, Math.cos(view.theta) * Math.sin(view.phi) * away);
    camera.lookAt(0, view.targetY, -0.35);
    camera.updateMatrixWorld();
    right.setFromMatrixColumn(camera.matrixWorld, 0).setY(0).normalize();

    const anySolo = state.soloed.size > 0;
    const labels = [];
    tracks.forEach((track) => {
      const n = nodes.get(track.id) || makeNode(track);
      const tap = taps.get(track.id);
      const active = track.id === state.activeId;
      const dragged = track.id === state.draggingId;
      const near = active || dragged || track.id === state.hoveredId;
      const silent = state.muted.has(track.id) || (anySolo && !state.soloed.has(track.id));

      const place = dragged ? { x: panToX(track.pan), z: volumeToZ(track.volume ?? 0), room: places.get(track.id)?.room } : places.get(track.id);
      n.x += (place.x - n.x) * (dragged ? 0.6 : 0.16);
      n.z += (place.z - n.z) * (dragged ? 0.6 : 0.16);

      const loud = tap && !silent ? clamp(1 + (10 * Math.log10(tap.power + 1e-12) + 12) / 48, 0, 1) : 0;
      n.level += (loud - n.level) * (loud > n.level ? 0.4 : 0.1);
      if (tap) { sizeOf(tap.live, taps.top, n.live); sizeOf(tap.shape, taps.top, n.known); taps.masks.covered(track.id, n.covered); }
      const bands = n.body.material.uniforms.uBands.value;
      const covered = n.body.material.uniforms.uCovered.value;
      for (let i = 0; i < BANDS; i++) {
        // What it sounds like in general, swelling with what it plays right now
        const aim = Math.max(n.known[i] * REST_SIZE, silent ? 0 : n.live[i]);
        bands[i] += (aim - bands[i]) * (aim > bands[i] ? 0.45 : 0.12);
        covered[i] += (n.covered[i] - covered[i]) * 0.12;
      }
      const home = tap ? centre(tap.shape) : null;
      // Not heard yet: it waits near the floor
      n.y += ((home == null ? 0.55 : FLOOR_Y + home * HEIGHT) - n.y) * 0.1;

      const wide = n.body.material.uniforms.uWidth;
      wide.value += (Math.min(BODY_WIDTH, (place.room || 1) * 0.52) - wide.value) * 0.16;
      n.group.position.set(n.x, 0, n.z);
      n.orb.position.y = n.grab.position.y = n.y;
      // Near is big in the room; without perspective the ball itself has to show it
      const close = placedFront ? 0.75 + 0.45 * ((volumeToZ(track.volume ?? 0) - Z_QUIET) / (Z_LOUD - Z_QUIET)) : 1;
      n.orb.scale.setScalar(close * (near ? 1.18 : 1) * (1 + n.level * 0.35));
      n.orb.material.emissive.set(track.color);
      n.orb.material.emissiveIntensity = silent ? 0.05 : (near ? 0.75 : 0.35) + n.level * 0.5;
      n.body.material.uniforms.uColor.value.set(track.color);
      n.body.material.uniforms.uAlpha.value = silent ? 0.05 : active ? 0.85 : near ? 0.65 : track.type === 'bus' ? 0.12 : 0.42 + n.level * 0.12;
      n.foot.material.color.set(track.color);
      n.foot.material.opacity = silent ? 0.08 : near ? 0.6 : 0.25;
      // The mark on the floor stays at the true pan and volume, also when the body had to step aside
      stem.set(n.x - panToX(track.pan), n.y, n.z - volumeToZ(track.volume ?? 0));
      n.foot.position.set(-stem.x, 0.02, -stem.z);
      n.stem.position.set(-stem.x, 0, -stem.z);
      n.stem.scale.y = stem.length();
      n.stem.quaternion.setFromUnitVectors(UP, stem.normalize());
      // In the row the stems would cross each other: only the one looked at shows where it is panned
      n.stem.material.opacity = near ? 0.3 : placedFront ? 0 : silent ? 0.04 : 0.1;
      const space = state.space(track) || 0;
      n.haze.scale.setScalar(RING_MIN + space * RING_SPAN);
      n.haze.material.color.set(track.color);
      n.haze.material.opacity = silent ? 0 : space > 0 ? (near ? 0.12 : 0.025) : 0;
      labels.push({ id: track.id, silent, near, level: n.level, known: home != null, ...project(n.x, n.y + 0.26, n.z) });
    });

    const whole = taps.get('master');
    if (whole) {
      const bands = wall.material.uniforms.uBands.value;
      outline(whole.shape, wall.userData.known ||= new Float32Array(BANDS));
      for (let i = 0; i < BANDS; i++) bands[i] += (wall.userData.known[i] - bands[i]) * 0.08;
    }

    const looked = nodes.get(state.hoveredId) || nodes.get(state.activeId);
    zones.position.z += ((looked ? looked.z : ZONES_REST_Z) - zones.position.z) * 0.2;

    const selection = drawSelection(now);
    drawClashes(now);
    const { touch } = state;
    const held = touch && nodes.get(touch.id);
    const ball = touch?.mode === 'ball';
    mark.visible = Boolean(held) && !ball;
    let marked = held && ball ? project(held.x + right.x * 0.2, held.y, held.z + right.z * 0.2) : null;
    if (held && !ball) {
      const t = freqToT(touch.freq);
      const wide = girth(held, t) + 0.03;
      mark.position.set(held.x, FLOOR_Y + t * HEIGHT, held.z);
      mark.scale.set(wide, wide, 1);
      marked = project(held.x + right.x * wide, FLOOR_Y + t * HEIGHT, held.z + right.z * wide);
      if (touch.mode === 'listen') focus.value.x += (t - focus.value.x) * (focus.value.z > 0.05 ? 0.4 : 1);
    }
    const listening = touch?.mode === 'listen' ? 1 : 0;
    focus.value.z += (listening - focus.value.z) * 0.25;
    if (listening || focus.value.z > 0.01) wake(200);
    renderer.render(scene, camera);
    onFrame({
      labels, selection, marked,
      zones: ZONES.map((f) => ({ f, ...project(-PAN_WIDTH - 1.1, yOf(f), zones.position.z) })),
    });
  };
  frame = requestAnimationFrame(animate);

  // --- Pointing ---
  const ray = new THREE.Raycaster();
  const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const upright = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  const aim = (e) => {
    const box = renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - box.left) / box.width) * 2 - 1, -((e.clientY - box.top) / box.height) * 2 + 1), camera);
  };

  // The upright plane through a channel that faces the eye: height on it is frequency, sideways is thickness
  const across = (e, id) => {
    const node = nodes.get(id);
    if (!node) return null;
    aim(e);
    upright.normal.set(-right.z, 0, right.x);
    upright.constant = -(upright.normal.x * node.x + upright.normal.z * node.z);
    const hit = ray.ray.intersectPlane(upright, new THREE.Vector3());
    upright.normal.set(0, 0, 1);
    if (!hit) return null;
    const t = (hit.y - FLOOR_Y) / HEIGHT;
    return { t, freq: tToFreq(t), aside: (hit.x - node.x) * right.x + (hit.z - node.z) * right.z, far: hit.distanceTo(camera.position) };
  };

  return {
    across,
    /** The body under the pointer, and the frequency it is touched at. */
    touch: (e) => {
      let best = null;
      nodes.forEach((node, id) => {
        const at = across(e, id);
        if (!at || at.t < 0 || at.t > 1) return;
        const wide = girth(node, at.t);
        if (wide < 0.02 || Math.abs(at.aside) > wide + EDGE) return;
        const miss = Math.max(0, Math.abs(at.aside) - wide);
        if (!best || miss < best.miss - 0.001 || (Math.abs(miss - best.miss) <= 0.001 && at.far < best.far)) best = { id, miss, ...at };
      });
      return best;
    },
    pullToDb: (distance) => distance / PULL_PER_DB,
    canvas: renderer.domElement,
    wake,
    /** The theme changed. */
    repaint: () => { repaint(); wake(); },
    view: goal,
    front: () => isFront(goal),
    lookFrom: (name) => { Object.assign(goal, VIEWS[name]); wake(); },
    orbit: (dx, dy) => {
      // The room can be looked around in, but it stays the room: heights and gestures keep their meaning
      if (isFront(goal)) return;
      goal.theta = clamp(goal.theta - dx * 0.006, -0.9, 0.9);
      goal.phi = clamp(goal.phi - dy * 0.006, 0.95, 1.36);
      wake();
    },
    zoom: (delta) => { goal.radius = clamp(goal.radius + delta * 0.006, 5.5, 16); placedFor = null; wake(); },
    pick: (e) => {
      aim(e);
      return ray.intersectObjects([...nodes.values()].map((n) => n.grab), false)[0]?.object.userData.id || null;
    },
    /** Where the pointer moves the grabbed orb: over the floor, or seen from the front across the picture. */
    ground: (e, id) => {
      aim(e);
      const node = nodes.get(id);
      const plane = isFront(goal) ? upright : ground;
      plane.constant = -((isFront(goal) ? node?.z : node?.y) || 0);
      return ray.ray.intersectPlane(plane, new THREE.Vector3());
    },
    dispose: () => {
      cancelAnimationFrame(frame);
      watcher.disconnect();
      [...nodes.keys()].forEach(dropNode);
      trash.forEach((x) => x.dispose());
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

