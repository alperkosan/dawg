/**
 * The stage itself (Three.js). Left/right is pan, near/far is volume, and height is frequency:
 * every channel stands as a body of light shaped by its own spectrum, so two sounds that
 * fight for the same place are seen growing into each other.
 */
import * as THREE from 'three';
import { BANDS, freqToT, outline, centre, eqCurve } from './mixAnalysis';

const PAN_WIDTH = 4.5;
const Z_LOUD = 2.4;
const Z_QUIET = -3.8;
const WALL_Z = Z_QUIET - 0.9;
const VOL_MIN = -60;
const VOL_MAX = 12;
const FLOOR_Y = 0.3;
const HEIGHT = 4;
const EQ_REST = 0.62;       // distance of a flat EQ line from the body
const EQ_PER_DB = 0.07;
const RING_MIN = 0.5;
const RING_SPAN = 1.3;
const CURVE_POINTS = 72;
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
  front: { theta: 0, phi: 1.54, radius: 9, targetY: 2.1 },
  top: { theta: 0, phi: 0.12, radius: 11.2, targetY: 0 },
};
export const isFront = (view) => view.phi > 1.42;

const BODY_VERTEX = /* glsl */`
  uniform float uBands[${BANDS}];
  uniform float uWidth;
  varying float vBand;
  varying float vRim;
  void main() {
    float at = clamp((position.y + 0.5) * ${BANDS}.0 - 0.5, 0.0, ${BANDS - 1}.0);
    int low = int(floor(at));
    int high = min(low + 1, ${BANDS - 1});
    float a = 0.0;
    float b = 0.0;
    for (int i = 0; i < ${BANDS}; i++) { if (i == low) a = uBands[i]; if (i == high) b = uBands[i]; }
    vBand = mix(a, b, smoothstep(0.0, 1.0, fract(at)));
    float r = 0.012 + uWidth * vBand * vBand;
    vec4 seen = modelViewMatrix * vec4(position.x * r, ${FLOOR_Y} + (position.y + 0.5) * ${HEIGHT}.0, position.z * r, 1.0);
    vec3 n = normalize(normalMatrix * vec3(position.x, 0.0, position.z));
    vRim = 1.0 - abs(dot(n, normalize(-seen.xyz)));
    gl_Position = projectionMatrix * seen;
  }`;
const BODY_FRAGMENT = /* glsl */`
  uniform vec3 uColor;
  uniform float uAlpha;
  varying float vBand;
  varying float vRim;
  void main() {
    float glow = 0.22 + 0.9 * pow(vRim, 1.7);
    gl_FragColor = vec4(uColor * (0.75 + vBand * 0.6), uAlpha * glow * smoothstep(0.02, 0.35, vBand));
  }`;

const bodyMaterial = (color, width) => new THREE.ShaderMaterial({
  uniforms: { uBands: { value: new Float32Array(BANDS) }, uWidth: { value: width }, uColor: { value: new THREE.Color(color) }, uAlpha: { value: 0 } },
  vertexShader: BODY_VERTEX, fragmentShader: BODY_FRAGMENT,
  transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
});

/** Channels at the same spot step aside a little so each can be grabbed. Only the picture moves, not the mix. */
function placeChannels(tracks) {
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
 * @param state live object the component keeps current: { tracks, activeId, hoveredId, draggingId, muted, soloed, bands, space(track), clashes, taps, visible }
 * @param onFrame called after each drawn frame with `project(x, y, z)` for the HTML layer
 */
export function createStage(container, state, onFrame) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x060609, 1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  container.appendChild(renderer.domElement);

  const stem = new THREE.Vector3();
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x060609, 0.04);
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 60);
  scene.add(new THREE.AmbientLight(0xd8dde8, 0.6));
  const key = new THREE.DirectionalLight(0xf2efea, 1.1);
  key.position.set(3, 9, 5);
  scene.add(key);

  const trash = [];
  const own = (x) => { trash.push(x); return x; };
  const line = (points, color, opacity, parent = scene) => {
    const l = new THREE.Line(own(new THREE.BufferGeometry().setFromPoints(points)), own(new THREE.LineBasicMaterial({ color, transparent: true, opacity })));
    parent.add(l);
    return l;
  };
  const v = (x, y, z) => new THREE.Vector3(x, y, z);

  // --- Room: floor with volume arcs, back wall with frequency lines ---
  const floor = new THREE.Mesh(own(new THREE.CircleGeometry(7, 64)), own(new THREE.MeshStandardMaterial({ color: 0x0b0b10, roughness: 0.92, metalness: 0.08 })));
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  const listener = 3.6;
  [[0, 0.26, 0xf2efea], [-6, 0.13, 0xa1a1aa], [-12, 0.1, 0xa1a1aa], [-24, 0.07, 0xa1a1aa]].forEach(([db, opacity, color]) => {
    const r = listener - volumeToZ(db);
    const arc = [];
    for (let i = 0; i <= 72; i++) {
      const a = -Math.PI / 2 + (i / 72 - 0.5) * 2.05;
      const p = v(Math.cos(a) * r, 0.012, listener + Math.sin(a) * r);
      if (Math.abs(p.x) <= PAN_WIDTH + 0.9 && p.z >= Z_QUIET - 0.7) arc.push(p);
    }
    if (arc.length > 2) line(arc, color, opacity);
  });
  [[0, 0.18], [-PAN_WIDTH - 0.4, 0.1], [PAN_WIDTH + 0.4, 0.1]].forEach(([x, opacity]) => line([v(0, 0.012, listener), v(x, 0.012, Z_QUIET)], 0xf2efea, opacity));
  ZONES.forEach((f) => line([v(-PAN_WIDTH - 1.1, yOf(f), WALL_Z), v(PAN_WIDTH + 1.1, yOf(f), WALL_Z)], 0xf2efea, 0.11));

  // The whole mix as a shadow on the wall
  const bodyGeometry = own(new THREE.CylinderGeometry(1, 1, 1, 26, 72, true));
  const wall = new THREE.Mesh(bodyGeometry, own(bodyMaterial(0x8f8a80, 3.6)));
  wall.scale.z = 0.02;
  wall.position.z = WALL_Z;
  wall.frustumCulled = false;
  wall.material.uniforms.uAlpha.value = 0.16;
  scene.add(wall);

  const orbGeometry = own(new THREE.SphereGeometry(0.13, 24, 18));
  const busGeometry = own(new THREE.OctahedronGeometry(0.19, 0));
  const grabGeometry = own(new THREE.SphereGeometry(0.3, 10, 8));
  const discGeometry = own(new THREE.CircleGeometry(1, 48));
  const footGeometry = own(new THREE.RingGeometry(0.1, 0.14, 24));
  const stemGeometry = own(new THREE.BufferGeometry().setFromPoints([v(0, 0, 0), v(0, 1, 0)]));
  const grabMaterial = own(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));

  // --- Only the selected channel carries these ---
  const curveGeometry = own(new THREE.BufferGeometry());
  const curvePositions = new THREE.BufferAttribute(new Float32Array(CURVE_POINTS * 3), 3);
  curveGeometry.setAttribute('position', curvePositions);
  const curve = new THREE.Line(curveGeometry, own(new THREE.LineBasicMaterial({ color: 0xf2efea, transparent: true, opacity: 0.85 })));
  curve.frustumCulled = false;
  scene.add(curve);
  const restLine = line([v(0, FLOOR_Y, 0), v(0, FLOOR_Y + HEIGHT, 0)], 0xf2efea, 0.16);
  const spaceRing = new THREE.Mesh(own(new THREE.TorusGeometry(1, 0.012, 8, 72)), own(new THREE.MeshBasicMaterial({ color: 0xf2efea, transparent: true, opacity: 0.7 })));
  spaceRing.rotation.x = Math.PI / 2;
  scene.add(spaceRing);
  const curveDb = new Float32Array(CURVE_POINTS);
  let curveBands = null;

  // --- Clash markers: a glowing bridge at the height where two sounds collide ---
  const clashMaterial = own(new THREE.MeshBasicMaterial({ color: 0xff5a4d, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }));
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
  const makeNode = (track) => {
    const group = new THREE.Group();
    const basic = (opacity, extra) => new THREE.MeshBasicMaterial({ transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, ...extra });
    const body = new THREE.Mesh(bodyGeometry, bodyMaterial(track.color, 0.42));
    body.frustumCulled = false;
    const orb = new THREE.Mesh(track.type === 'bus' ? busGeometry : orbGeometry, new THREE.MeshStandardMaterial({ color: 0x14151c, roughness: 0.36, metalness: 0.6 }));
    const grab = new THREE.Mesh(grabGeometry, grabMaterial);
    grab.userData.id = track.id;
    const foot = new THREE.Mesh(footGeometry, basic(0.25));
    const haze = new THREE.Mesh(discGeometry, basic(0, { blending: THREE.AdditiveBlending }));
    foot.rotation.x = haze.rotation.x = -Math.PI / 2;
    foot.position.y = 0.02;
    haze.position.y = 0.015;
    const stem = new THREE.Line(stemGeometry, new THREE.LineBasicMaterial({ color: 0xf2efea, transparent: true, opacity: 0.12 }));
    group.add(body, orb, grab, foot, haze, stem);
    scene.add(group);
    const node = { group, body, orb, grab, foot, haze, stem, x: panToX(track.pan), z: volumeToZ(track.volume ?? 0), y: 0.55, level: 0, live: new Float32Array(BANDS), known: new Float32Array(BANDS), seen: new Float32Array(BANDS) };
    nodes.set(track.id, node);
    return node;
  };
  const dropNode = (id) => {
    const n = nodes.get(id);
    scene.remove(n.group);
    [n.body, n.orb, n.foot, n.haze, n.stem].forEach((m) => m.material.dispose());
    nodes.delete(id);
  };

  // --- Camera ---
  const view = { ...VIEWS.perspective };
  const goal = { ...VIEWS.perspective };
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

  const resize = () => {
    width = Math.max(1, container.clientWidth);
    height = Math.max(1, container.clientHeight);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
    wake();
  };
  const watcher = new ResizeObserver(resize);
  watcher.observe(container);
  resize();

  let places = new Map();
  let placedFor = null;
  let frame = 0;

  const drawSelection = (now) => {
    const node = nodes.get(state.activeId);
    const track = node && state.tracks.find((t) => t.id === state.activeId);
    const show = Boolean(track);
    curve.visible = restLine.visible = show;
    const space = show ? state.space(track) : null;
    spaceRing.visible = show && space !== null;
    if (!show) return null;

    if (curveBands !== state.bands) { curveBands = state.bands; eqCurve(curveBands, curveDb); }
    const at = (db) => EQ_REST + clamp(db, -18, 18) * EQ_PER_DB;
    for (let i = 0; i < CURVE_POINTS; i++) {
      const out = at(curveDb[i]);
      curvePositions.setXYZ(i, node.x + right.x * out, FLOOR_Y + (i / (CURVE_POINTS - 1)) * HEIGHT, node.z + right.z * out);
    }
    curvePositions.needsUpdate = true;
    restLine.position.set(node.x + right.x * EQ_REST, 0, node.z + right.z * EQ_REST);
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
      pixelsPerDb: perUnit * EQ_PER_DB,
      pixelsPerSpace: perUnit * RING_SPAN,
      pixelsTall: Math.max(40, Math.hypot(top.x - bottom.x, top.y - bottom.y)),
      points: state.bands.map((b) => {
        const shift = at(b.type.endsWith('pass') || b.type === 'notch' ? 0 : b.gain || 0);
        return { id: b.id, ...project(node.x + right.x * shift, yOf(b.frequency), node.z + right.z * shift) };
      }),
      ring: space === null ? null : project(node.x - right.x * radius, 0.03, node.z - right.z * radius),
    };
  };

  const drawClashes = (now) => {
    clashMaterial.opacity = 0.55 + 0.3 * Math.sin(now / 260);
    clashNodes.forEach((c, i) => {
      const clash = state.clashes[i];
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
    if (now - taps.lastSync > 1000) taps.sync([...tracks.map((t) => t.id), 'master'], now);
    const measured = taps.read(now);
    if (measured) { wake(500); state.onMeasured?.(now); }
    if (placedFor !== tracks) {
      placedFor = tracks;
      places = placeChannels(tracks);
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
    camera.position.set(Math.sin(view.theta) * Math.sin(view.phi) * view.radius, view.targetY + Math.cos(view.phi) * view.radius, Math.cos(view.theta) * Math.sin(view.phi) * view.radius);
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

      const place = dragged ? { x: panToX(track.pan), z: volumeToZ(track.volume ?? 0) } : places.get(track.id);
      n.x += (place.x - n.x) * (dragged ? 0.6 : 0.16);
      n.z += (place.z - n.z) * (dragged ? 0.6 : 0.16);

      const loud = tap && !silent ? clamp(1 + (10 * Math.log10(tap.power + 1e-12) + 12) / 48, 0, 1) : 0;
      n.level += (loud - n.level) * (loud > n.level ? 0.4 : 0.1);
      if (tap) { outline(tap.live, n.live); outline(tap.shape, n.known); }
      const bands = n.body.material.uniforms.uBands.value;
      for (let i = 0; i < BANDS; i++) {
        // What it sounds like in general, swelling with what it plays right now
        const aim = n.known[i] * 0.6 + n.live[i] * n.level * 0.55;
        bands[i] += (aim - bands[i]) * (aim > bands[i] ? 0.35 : 0.12);
      }
      const home = tap ? centre(tap.shape) : null;
      // Not heard yet: it waits near the floor
      n.y += ((home == null ? 0.55 : FLOOR_Y + home * HEIGHT) - n.y) * 0.1;

      n.group.position.set(n.x, 0, n.z);
      n.orb.position.y = n.grab.position.y = n.y;
      n.orb.scale.setScalar((near ? 1.18 : 1) * (1 + n.level * 0.35));
      n.orb.material.emissive.set(track.color);
      n.orb.material.emissiveIntensity = silent ? 0.05 : (near ? 0.75 : 0.35) + n.level * 0.5;
      n.body.material.uniforms.uColor.value.set(track.color);
      n.body.material.uniforms.uAlpha.value = silent ? 0.05 : active ? 0.85 : near ? 0.6 : (track.type === 'bus' ? 0.1 : 0.26) + n.level * 0.2;
      n.foot.material.color.set(track.color);
      n.foot.material.opacity = silent ? 0.08 : near ? 0.6 : 0.25;
      // The mark on the floor stays at the true pan and volume, also when the body had to step aside
      stem.set(n.x - panToX(track.pan), n.y, n.z - volumeToZ(track.volume ?? 0));
      n.foot.position.set(-stem.x, 0.02, -stem.z);
      n.stem.position.set(-stem.x, 0, -stem.z);
      n.stem.scale.y = stem.length();
      n.stem.quaternion.setFromUnitVectors(UP, stem.normalize());
      n.stem.material.opacity = silent ? 0.04 : near ? 0.3 : 0.1;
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

    const selection = drawSelection(now);
    drawClashes(now);
    renderer.render(scene, camera);
    onFrame({
      labels, selection, front: isFront(goal),
      zones: ZONES.map((f) => ({ f, ...project(-PAN_WIDTH - 1.1, yOf(f), WALL_Z) })),
    });
  };
  frame = requestAnimationFrame(animate);

  // --- Pointing ---
  const ray = new THREE.Raycaster();
  const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const aim = (e, y = 0) => {
    const box = renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - box.left) / box.width) * 2 - 1, -((e.clientY - box.top) / box.height) * 2 + 1), camera);
    ground.constant = -y;
  };

  return {
    canvas: renderer.domElement,
    wake,
    view: goal,
    front: () => isFront(goal),
    lookFrom: (name) => { Object.assign(goal, VIEWS[name]); wake(); },
    orbit: (dx, dy) => {
      goal.theta = clamp(goal.theta - dx * 0.006, -1.25, 1.25);
      goal.phi = clamp(goal.phi - dy * 0.006, 0.12, 1.54);
      wake();
    },
    zoom: (delta) => { goal.radius = clamp(goal.radius + delta * 0.006, 5.5, 16); wake(); },
    pick: (e) => {
      aim(e);
      return ray.intersectObjects([...nodes.values()].map((n) => n.grab), false)[0]?.object.userData.id || null;
    },
    /** Point of the horizontal plane at the grabbed orb's height, under the pointer. */
    ground: (e, id) => {
      aim(e, nodes.get(id)?.y || 0);
      return ray.ray.intersectPlane(ground, new THREE.Vector3());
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

