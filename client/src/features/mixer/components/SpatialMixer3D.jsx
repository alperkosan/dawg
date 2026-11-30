/**
 * SPATIAL MIXER 3D — Three.js Acoustic Soundstage (Nocturnal Underground)
 *
 * Interactive 3D spatial representation of the Mixer console:
 * - X Axis (-4.4 .. +4.4)  -> Stereo Pan (-1.0 L .. +1.0 R)
 * - Z Axis (+2.4 .. -3.8)  -> Depth / Volume (+12 dB front .. -60 dB back; 0 dB on Unity Arc)
 * - Y Axis & Floor Ripple  -> Real-time audio energy via meterService
 * - Dragging any orb updates real Pan & Volume in useMixerStore
 * - Double-clicking an orb resets Pan to Center & Volume to 0.0 dB
 * - Dragging empty stage orbits the camera smoothly; camera presets: Perspektif / Üstten / Önden
 * - Full WebGL resource disposal on unmount (zero GPU leaks when switching A/B back to 2D)
 */

import React, { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import * as THREE from 'three';
import { CURSORS } from '@/lib/ui/cursorSystem';
import { useMixerStore } from '@/store/useMixerStore';
import { meterService } from '@/lib/services/MeterService';
import { RotateCcw } from 'lucide-react';
import './SpatialMixer3D.css';

// Spatial <-> Audio parameter mapping constants
const PAN_HALF_WIDTH = 4.5;
const Z_LOUD = 2.4;   // +12 dB (closest to listener)
const Z_QUIET = -3.8; // -60 dB (deepest in chamber)
const VOL_MIN = -60;
const VOL_MAX = 12;

const panToX = (pan = 0) => Math.max(-1, Math.min(1, pan)) * PAN_HALF_WIDTH;
const xToPan = (x) => Math.max(-1, Math.min(1, x / PAN_HALF_WIDTH));

// Perceptual mixing depth curve: spreads the critical -24..+6 dB range generously across the chamber
const volumeToZ = (db = 0) => {
  const clamped = Math.max(VOL_MIN, Math.min(VOL_MAX, db));
  const linear = (clamped - VOL_MIN) / (VOL_MAX - VOL_MIN); // 0..1
  const curved = Math.pow(linear, 2.2); // expands top 24 dB across ~65% of stage depth
  return Z_QUIET + curved * (Z_LOUD - Z_QUIET);
};

const zToVolume = (z) => {
  const clamped = Math.max(Z_QUIET, Math.min(Z_LOUD, z));
  const curved = (clamped - Z_QUIET) / (Z_LOUD - Z_QUIET);
  const linear = Math.pow(Math.max(0, curved), 1 / 2.2);
  let db = VOL_MIN + linear * (VOL_MAX - VOL_MIN);
  // Subtle magnetic snap near 0 dB unity
  if (Math.abs(db) < 0.4) db = 0;
  return Math.round(db * 10) / 10;
};

const formatPan = (pan = 0) => {
  const v = Math.round(pan * 100);
  if (Math.abs(v) <= 2) return 'C';
  return v < 0 ? `L${Math.abs(v)}` : `R${v}`;
};

const formatDb = (db = 0) => {
  if (db <= -59.5) return '-∞ dB';
  return `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`;
};

const CAMERA_PRESETS = {
  perspective: { theta: 0, phi: 0.88, radius: 10.6, targetY: 0.15 },
  top: { theta: 0, phi: 0.12, radius: 11.2, targetY: 0 },
  front: { theta: 0, phi: 1.38, radius: 10.2, targetY: 0.35 },
};

/**
 * Compute gentle visual-only anti-overlap offsets so channels initialized
 * at identical (C, 0.0 dB) remain distinct & clickable without mutating store values.
 */
function computeVisualPositions(tracks) {
  const pts = tracks.map((tr) => ({
    id: tr.id,
    x: panToX(tr.pan || 0),
    z: volumeToZ(typeof tr.volume === 'number' ? tr.volume : 0),
    vx: 0,
    vz: 0,
  }));

  const minDist = 0.82;
  for (let iter = 0; iter < 5; iter++) {
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const dx = pts[j].x - pts[i].x;
        const dz = pts[j].z - pts[i].z;
        const dist = Math.hypot(dx, dz);
        if (dist < minDist) {
          // Deterministic golden-angle separation when exact overlap
          const angle = dist > 0.001 ? Math.atan2(dz, dx) : (i * 2.39996 + j * 1.1);
          const push = (minDist - dist) * 0.5;
          const ox = Math.cos(angle) * push;
          const oz = Math.sin(angle) * push;
          pts[i].x -= ox;
          pts[i].z -= oz;
          pts[j].x += ox;
          pts[j].z += oz;
        }
      }
    }
  }

  const map = new Map();
  pts.forEach((p, idx) => {
    map.set(p.id, {
      x: Math.max(-PAN_HALF_WIDTH - 0.5, Math.min(PAN_HALF_WIDTH + 0.5, p.x)),
      z: Math.max(Z_QUIET - 0.4, Math.min(Z_LOUD + 0.4, p.z)),
      baseY: 0.62 + (idx % 3) * 0.14,
    });
  });
  return map;
}

const SpatialMixer3D = ({
  tracks = [],
  trackIndexMap,
  activeChannelId,
  onSelectChannel,
  isVisible = true,
}) => {
  const mountRef = useRef(null);
  const labelsLayerRef = useRef(null);
  const labelElsRef = useRef(new Map());

  const [cameraPreset, setCameraPreset] = useState('perspective');
  const [webglError, setWebglError] = useState(null);
  const [hoveredId, setHoveredId] = useState(null);
  const [draggingId, setDraggingId] = useState(null);

  const handleMixerParamChange = useMixerStore(state => state.handleMixerParamChange);
  const toggleMute = useMixerStore(state => state.toggleMute);
  const toggleSolo = useMixerStore(state => state.toggleSolo);

  // Refs synced to RAF loop so WebGL loop never restarts on React state changes
  const tracksRef = useRef(tracks);
  const activeIdRef = useRef(activeChannelId);
  const hoveredIdRef = useRef(null);
  const draggingIdRef = useRef(null);
  const isVisibleRef = useRef(isVisible);
  const levelsRef = useRef(new Map()); // trackId -> { peak, rms }
  const visualPosRef = useRef(new Map());
  const cameraTargetRef = useRef({ ...CAMERA_PRESETS.perspective });
  const cameraCurrentRef = useRef({ ...CAMERA_PRESETS.perspective });
  const callbacksRef = useRef({
    onSelectChannel,
    handleMixerParamChange,
  });

  useEffect(() => {
    callbacksRef.current = { onSelectChannel, handleMixerParamChange };
  }, [onSelectChannel, handleMixerParamChange]);

  useEffect(() => {
    tracksRef.current = tracks;
    visualPosRef.current = computeVisualPositions(tracks);
  }, [tracks]);

  useEffect(() => {
    activeIdRef.current = activeChannelId;
  }, [activeChannelId]);

  useEffect(() => {
    isVisibleRef.current = isVisible;
  }, [isVisible]);

  // Subscribe to real-time audio meters for visible channels
  const trackIdsKey = useMemo(() => tracks.map(t => t.id).join('|'), [tracks]);
  useEffect(() => {
    if (!isVisible) return;
    const unsubs = tracks.map((tr) =>
      meterService.subscribe(tr.id, (levels) => {
        levelsRef.current.set(tr.id, levels);
      })
    );
    return () => {
      unsubs.forEach(fn => {
        try { fn?.(); } catch {}
      });
    };
  }, [trackIdsKey, isVisible]);

  // Apply camera preset smoothly
  const applyPreset = useCallback((presetKey) => {
    setCameraPreset(presetKey);
    const preset = CAMERA_PRESETS[presetKey];
    if (preset) {
      cameraTargetRef.current = { ...preset };
    }
  }, []);

  // Main Three.js Scene Lifecycle
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch (err) {
      setWebglError(err?.message || 'WebGL başlatılamadı');
      return;
    }

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x060609, 1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x060609);
    scene.fog = new THREE.FogExp2(0x060609, 0.055);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 60);

    // Subtle darkroom lighting (cool overhead key + soft warm rim)
    const ambientLight = new THREE.AmbientLight(0xd8dde8, 0.55);
    scene.add(ambientLight);

    const keyLight = new THREE.DirectionalLight(0xf2efea, 1.05);
    keyLight.position.set(3, 9, 5);
    scene.add(keyLight);

    const rimLight = new THREE.PointLight(0xd99b43, 0.7, 18);
    rimLight.position.set(-4, 3, -5);
    scene.add(rimLight);

    // --- Architectural Acoustic Chamber Floor ---
    const stageGroup = new THREE.Group();
    scene.add(stageGroup);

    // Subtle matte acoustic floor disc
    const floorGeo = new THREE.CircleGeometry(6.8, 64);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x0b0b10,
      roughness: 0.92,
      metalness: 0.08,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = 0;
    stageGroup.add(floorMesh);

    const disposableGeos = [floorGeo];
    const disposableMats = [floorMat];

    // Concentric depth/dB arcs around listener at (0, 0, 3.6)
    const listenerZ = 3.6;
    const dbArcs = [
      { db: 0, opacity: 0.24, color: 0xf2efea },
      { db: -6, opacity: 0.12, color: 0xa1a1aa },
      { db: -12, opacity: 0.09, color: 0xa1a1aa },
      { db: -24, opacity: 0.065, color: 0xa1a1aa },
    ];

    dbArcs.forEach(({ db, opacity, color }) => {
      const z = volumeToZ(db);
      const r = Math.abs(listenerZ - z);
      const pts = [];
      const segments = 72;
      for (let i = 0; i <= segments; i++) {
        const angle = -Math.PI / 2 + ((i / segments) - 0.5) * 2.05;
        const px = Math.cos(angle) * r;
        const pz = listenerZ + Math.sin(angle) * r;
        if (Math.abs(px) <= PAN_HALF_WIDTH + 0.9 && pz >= Z_QUIET - 0.7) {
          pts.push(new THREE.Vector3(px, 0.012, pz));
        }
      }
      if (pts.length > 2) {
        const g = new THREE.BufferGeometry().setFromPoints(pts);
        const m = new THREE.LineBasicMaterial({ color, transparent: true, opacity });
        stageGroup.add(new THREE.Line(g, m));
        disposableGeos.push(g);
        disposableMats.push(m);
      }
    });

    // Stereo field guides: Center (C), Left (-45deg), Right (+45deg)
    const guideAngles = [
      { xEnd: 0, zEnd: Z_QUIET - 0.5, opacity: 0.18 },
      { xEnd: -PAN_HALF_WIDTH - 0.4, zEnd: Z_QUIET + 0.3, opacity: 0.11 },
      { xEnd: PAN_HALF_WIDTH + 0.4, zEnd: Z_QUIET + 0.3, opacity: 0.11 },
    ];
    guideAngles.forEach(({ xEnd, zEnd, opacity }) => {
      const g = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0.012, listenerZ),
        new THREE.Vector3(xEnd, 0.012, zEnd),
      ]);
      const m = new THREE.LineBasicMaterial({ color: 0xf2efea, transparent: true, opacity });
      stageGroup.add(new THREE.Line(g, m));
      disposableGeos.push(g);
      disposableMats.push(m);
    });

    // Minimal Listener sweet-spot marker at front center
    const listenerRingGeo = new THREE.RingGeometry(0.2, 0.24, 32);
    const listenerRingMat = new THREE.MeshBasicMaterial({
      color: 0xf2efea,
      transparent: true,
      opacity: 0.35,
      side: THREE.DoubleSide,
    });
    const listenerRing = new THREE.Mesh(listenerRingGeo, listenerRingMat);
    listenerRing.rotation.x = -Math.PI / 2;
    listenerRing.position.set(0, 0.018, listenerZ);
    stageGroup.add(listenerRing);
    disposableGeos.push(listenerRingGeo);
    disposableMats.push(listenerRingMat);

    // Shared architectural geometries for matte obsidian sound emitters
    const sphereGeo = new THREE.SphereGeometry(0.18, 28, 20);
    const busGeo = new THREE.OctahedronGeometry(0.22, 0);
    const haloGeo = new THREE.TorusGeometry(0.24, 0.012, 10, 36);
    const footRingGeo = new THREE.RingGeometry(0.12, 0.16, 24);
    const rippleRingGeo = new THREE.RingGeometry(0.2, 0.23, 28);
    const stemGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 1, 0),
    ]);
    disposableGeos.push(sphereGeo, busGeo, haloGeo, footRingGeo, rippleRingGeo, stemGeo);

    // Dynamic map of trackId -> Three.js node bundle
    const nodeMap = new Map();
    const nodesGroup = new THREE.Group();
    scene.add(nodesGroup);

    const syncNodes = () => {
      const currentTracks = tracksRef.current || [];
      const currentIds = new Set(currentTracks.map(t => t.id));

      // Remove stale nodes
      for (const [id, bundle] of nodeMap.entries()) {
        if (!currentIds.has(id)) {
          nodesGroup.remove(bundle.group);
          bundle.orbMat.dispose();
          bundle.haloMat.dispose();
          bundle.footMat.dispose();
          bundle.rippleMat.dispose();
          bundle.stemMat.dispose();
          nodeMap.delete(id);
        }
      }

      // Create / update matte obsidian nodes with crisp equatorial halo
      currentTracks.forEach((tr) => {
        let bundle = nodeMap.get(tr.id);
        const colorHex = tr.color || '#D99B43';
        if (!bundle) {
          const group = new THREE.Group();
          const orbMat = new THREE.MeshStandardMaterial({
            color: 0x14151c,
            emissive: new THREE.Color(colorHex),
            emissiveIntensity: 0.14,
            roughness: 0.36,
            metalness: 0.72,
          });
          const orb = new THREE.Mesh(tr.type === 'bus' ? busGeo : sphereGeo, orbMat);
          orb.userData = { trackId: tr.id };

          const haloMat = new THREE.MeshBasicMaterial({
            color: new THREE.Color(colorHex),
            transparent: true,
            opacity: 0.52,
          });
          const halo = new THREE.Mesh(haloGeo, haloMat);
          halo.rotation.x = Math.PI / 2;

          const footMat = new THREE.MeshBasicMaterial({
            color: new THREE.Color(colorHex),
            transparent: true,
            opacity: 0.22,
            side: THREE.DoubleSide,
          });
          const foot = new THREE.Mesh(footRingGeo, footMat);
          foot.rotation.x = -Math.PI / 2;
          foot.position.y = 0.018;

          const rippleMat = new THREE.MeshBasicMaterial({
            color: new THREE.Color(colorHex),
            transparent: true,
            opacity: 0,
            side: THREE.DoubleSide,
          });
          const ripple = new THREE.Mesh(rippleRingGeo, rippleMat);
          ripple.rotation.x = -Math.PI / 2;
          ripple.position.y = 0.016;

          const stemMat = new THREE.LineBasicMaterial({
            color: 0xf2efea,
            transparent: true,
            opacity: 0.14,
          });
          const stem = new THREE.Line(stemGeo, stemMat);

          group.add(orb, halo, foot, ripple, stem);
          nodesGroup.add(group);

          bundle = {
            group,
            orb,
            orbMat,
            halo,
            haloMat,
            foot,
            footMat,
            ripple,
            rippleMat,
            stem,
            stemMat,
            currentX: panToX(tr.pan || 0),
            currentZ: volumeToZ(typeof tr.volume === 'number' ? tr.volume : 0),
            currentY: 0.65,
            smoothEnergy: 0,
          };
          nodeMap.set(tr.id, bundle);
        } else {
          bundle.orbMat.emissive.set(colorHex);
          bundle.haloMat.color.set(colorHex);
          bundle.footMat.color.set(colorHex);
          bundle.rippleMat.color.set(colorHex);
        }
      });
    };

    // --- Raycasting & Pointer Interactions ---
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const dragIntersect = new THREE.Vector3();

    let isOrbiting = false;
    let orbitLastX = 0;
    let orbitLastY = 0;
    let lastClickTime = 0;
    let lastClickTrackId = null;

    const updatePointerNdc = (e) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const pickOrb = () => {
      raycaster.setFromCamera(pointer, camera);
      const meshes = Array.from(nodeMap.values()).map(b => b.orb);
      const hits = raycaster.intersectObjects(meshes, false);
      return hits.length > 0 ? hits[0].object.userData.trackId : null;
    };

    const onPointerDown = (e) => {
      if (e.button !== 0) return;
      updatePointerNdc(e);
      const hitId = pickOrb();

      if (hitId) {
        const now = performance.now();
        // Double-click resets Pan to Center and Volume to 0.0 dB
        if (lastClickTrackId === hitId && now - lastClickTime < 340) {
          callbacksRef.current.handleMixerParamChange?.(hitId, 'pan', 0);
          callbacksRef.current.handleMixerParamChange?.(hitId, 'volume', 0);
          lastClickTrackId = null;
          return;
        }
        lastClickTrackId = hitId;
        lastClickTime = now;

        draggingIdRef.current = hitId;
        setDraggingId(hitId);
        callbacksRef.current.onSelectChannel?.(hitId);
        renderer.domElement.style.cursor = CURSORS.grabbing;
        renderer.domElement.setPointerCapture?.(e.pointerId);
      } else {
        isOrbiting = true;
        orbitLastX = e.clientX;
        orbitLastY = e.clientY;
        renderer.domElement.style.cursor = CURSORS.grabbing;
        renderer.domElement.setPointerCapture?.(e.pointerId);
      }
    };

    const onPointerMove = (e) => {
      updatePointerNdc(e);

      if (draggingIdRef.current) {
        const dragId = draggingIdRef.current;
        raycaster.setFromCamera(pointer, camera);
        if (raycaster.ray.intersectPlane(dragPlane, dragIntersect)) {
          const nextPan = xToPan(dragIntersect.x);
          const nextVol = zToVolume(dragIntersect.z);
          callbacksRef.current.handleMixerParamChange?.(dragId, 'pan', Math.round(nextPan * 100) / 100);
          callbacksRef.current.handleMixerParamChange?.(dragId, 'volume', nextVol);
          const bundle = nodeMap.get(dragId);
          if (bundle) {
            bundle.currentX = panToX(nextPan);
            bundle.currentZ = volumeToZ(nextVol);
          }
        }
        return;
      }

      if (isOrbiting) {
        const dx = e.clientX - orbitLastX;
        const dy = e.clientY - orbitLastY;
        orbitLastX = e.clientX;
        orbitLastY = e.clientY;

        cameraTargetRef.current.theta = Math.max(
          -1.25,
          Math.min(1.25, cameraTargetRef.current.theta - dx * 0.006)
        );
        cameraTargetRef.current.phi = Math.max(
          0.12,
          Math.min(1.42, cameraTargetRef.current.phi - dy * 0.006)
        );
        return;
      }

      // Hover hit-test
      const hitId = pickOrb();
      if (hitId !== hoveredIdRef.current) {
        hoveredIdRef.current = hitId;
        setHoveredId(hitId);
        renderer.domElement.style.cursor = hitId ? CURSORS.grab : CURSORS.default;
      }
    };

    const onPointerUp = (e) => {
      if (draggingIdRef.current) {
        draggingIdRef.current = null;
        setDraggingId(null);
      }
      isOrbiting = false;
      renderer.domElement.style.cursor = hoveredIdRef.current ? CURSORS.grab : CURSORS.default;
      try { renderer.domElement.releasePointerCapture?.(e.pointerId); } catch {}
    };

    const onWheel = (e) => {
      e.preventDefault();
      cameraTargetRef.current.radius = Math.max(
        6.5,
        Math.min(16.0, cameraTargetRef.current.radius + e.deltaY * 0.006)
      );
    };

    const domEl = renderer.domElement;
    domEl.addEventListener('pointerdown', onPointerDown);
    domEl.addEventListener('pointermove', onPointerMove);
    domEl.addEventListener('pointerup', onPointerUp);
    domEl.addEventListener('pointercancel', onPointerUp);
    domEl.addEventListener('wheel', onWheel, { passive: false });

    // Responsive ResizeObserver
    const resizeObserver = new ResizeObserver(() => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    // --- Animation Loop ---
    const projVec = new THREE.Vector3();
    let rafId = 0;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      if (!isVisibleRef.current) return;

      syncNodes();

      // Smooth damped camera orbit
      const cur = cameraCurrentRef.current;
      const tgt = cameraTargetRef.current;
      cur.theta += (tgt.theta - cur.theta) * 0.12;
      cur.phi += (tgt.phi - cur.phi) * 0.12;
      cur.radius += (tgt.radius - cur.radius) * 0.12;
      cur.targetY += (tgt.targetY - cur.targetY) * 0.12;

      camera.position.set(
        Math.sin(cur.theta) * Math.sin(cur.phi) * cur.radius,
        Math.cos(cur.phi) * cur.radius,
        Math.cos(cur.theta) * Math.sin(cur.phi) * cur.radius
      );
      camera.lookAt(0, cur.targetY, -0.35);

      const cw = container.clientWidth;
      const ch = container.clientHeight;

      // Update each channel orb & project its 2D retina label
      (tracksRef.current || []).forEach((tr) => {
        const bundle = nodeMap.get(tr.id);
        if (!bundle) return;

        const isActive = tr.id === activeIdRef.current;
        const isHovered = tr.id === hoveredIdRef.current;
        const isDragged = tr.id === draggingIdRef.current;
        const isMuted = Boolean(tr.isMuted);

        const targetPos = isDragged
          ? { x: bundle.currentX, z: bundle.currentZ, baseY: 0.72 }
          : (visualPosRef.current.get(tr.id) || {
              x: panToX(tr.pan || 0),
              z: volumeToZ(typeof tr.volume === 'number' ? tr.volume : 0),
              baseY: 0.65,
            });

        // Smooth interpolation toward target acoustic coordinates
        const lerpRate = isDragged ? 0.55 : 0.16;
        bundle.currentX += (targetPos.x - bundle.currentX) * lerpRate;
        bundle.currentZ += (targetPos.z - bundle.currentZ) * lerpRate;

        // Live meter energy -> smooth Y lift + floor ripple
        const meter = levelsRef.current.get(tr.id);
        const peakDb = meter?.peak ?? -60;
        const rawEnergy = isMuted ? 0 : Math.max(0, Math.min(1, (peakDb + 54) / 54));
        bundle.smoothEnergy += (rawEnergy - bundle.smoothEnergy) * 0.25;

        const targetY = targetPos.baseY + bundle.smoothEnergy * 0.55 + (isDragged ? 0.14 : 0);
        bundle.currentY += (targetY - bundle.currentY) * 0.22;

        bundle.group.position.set(bundle.currentX, 0, bundle.currentZ);
        bundle.orb.position.y = bundle.currentY;
        bundle.halo.position.y = bundle.currentY;

        const scale = isDragged ? 1.2 : isActive ? 1.12 : isHovered ? 1.07 : 1.0;
        const audioScale = 1 + bundle.smoothEnergy * 0.16;
        bundle.orb.scale.setScalar(scale * audioScale);
        bundle.halo.scale.setScalar(scale * (1 + bundle.smoothEnergy * 0.22));
        if (tr.type === 'bus') {
          bundle.orb.rotation.y += 0.008;
        }

        // Refined matte obsidian emissive — subtle idle, crisp equatorial halo
        const targetEmissive = isMuted
          ? 0.03
          : isDragged
            ? 0.55
            : isActive
              ? 0.36
              : isHovered
                ? 0.26
                : 0.12 + bundle.smoothEnergy * 0.25;
        bundle.orbMat.emissiveIntensity += (targetEmissive - bundle.orbMat.emissiveIntensity) * 0.2;
        bundle.haloMat.opacity = isMuted ? 0.12 : isDragged ? 0.95 : isActive ? 0.82 : isHovered ? 0.68 : 0.44;

        // Vertical drop stem from floor (0.02) to orb bottom
        bundle.stem.scale.set(1, Math.max(0.05, bundle.currentY - 0.16), 1);
        bundle.stem.position.y = 0.02;
        bundle.stemMat.opacity = isDragged || isActive ? 0.36 : isMuted ? 0.05 : 0.14;

        // Floor anchor ring + audio ripple
        bundle.footMat.opacity = isDragged || isActive ? 0.55 : isMuted ? 0.08 : 0.2;
        bundle.ripple.scale.setScalar(1 + bundle.smoothEnergy * 2.2);
        bundle.rippleMat.opacity = bundle.smoothEnergy > 0.05 ? bundle.smoothEnergy * 0.35 : 0;

        // Project 3D position -> crisp DOM label
        const labelEl = labelElsRef.current.get(tr.id);
        if (labelEl) {
          projVec.set(bundle.currentX, bundle.currentY + 0.34, bundle.currentZ);
          projVec.project(camera);
          const inFront = projVec.z < 1;
          if (inFront) {
            const sx = (projVec.x * 0.5 + 0.5) * cw;
            const sy = (-projVec.y * 0.5 + 0.5) * ch;
            labelEl.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
            labelEl.style.opacity = isMuted ? '0.38' : isActive || isHovered || isDragged ? '1' : '0.72';
          } else {
            labelEl.style.opacity = '0';
          }
        }
      });

      renderer.render(scene, camera);
    };

    animate();

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      domEl.removeEventListener('pointerdown', onPointerDown);
      domEl.removeEventListener('pointermove', onPointerMove);
      domEl.removeEventListener('pointerup', onPointerUp);
      domEl.removeEventListener('pointercancel', onPointerUp);
      domEl.removeEventListener('wheel', onWheel);

      for (const bundle of nodeMap.values()) {
        bundle.orbMat.dispose();
        bundle.haloMat.dispose();
        bundle.footMat.dispose();
        bundle.rippleMat.dispose();
        bundle.stemMat.dispose();
      }
      nodeMap.clear();
      disposableGeos.forEach(g => g.dispose());
      disposableMats.forEach(m => m.dispose());
      renderer.dispose();
      if (domEl.parentNode === container) {
        container.removeChild(domEl);
      }
    };
  }, []);

  const inspectedTrack = useMemo(() => {
    const id = draggingId || hoveredId || activeChannelId;
    return tracks.find(t => t.id === id) || null;
  }, [tracks, draggingId, hoveredId, activeChannelId]);

  if (webglError) {
    return (
      <div className="spatial-mixer-3d spatial-mixer-3d--fallback">
        <p>3D Sahne başlatılamadı</p>
        <span>{webglError}</span>
      </div>
    );
  }

  return (
    <div className="spatial-mixer-3d">
      {/* Three.js WebGL Mount */}
      <div ref={mountRef} className="spatial-mixer-3d__canvas-mount" />

      {/* Projected 2D Retina Labels Layer */}
      <div ref={labelsLayerRef} className="spatial-mixer-3d__labels" aria-hidden="true">
        {tracks.map((tr) => {
          const idxNum = trackIndexMap?.get(tr.id);
          const code = tr.type === 'bus'
            ? (idxNum ? `B${idxNum}` : 'BUS')
            : (idxNum ? String(idxNum).padStart(2, '0') : '--');
          const isSelected = tr.id === activeChannelId || tr.id === draggingId;
          return (
            <div
              key={tr.id}
              ref={(el) => {
                if (el) labelElsRef.current.set(tr.id, el);
                else labelElsRef.current.delete(tr.id);
              }}
              className={`spatial-mixer-3d__label ${isSelected ? 'is-active' : ''}`}
            >
              <span className="spatial-mixer-3d__label-code">{code}</span>
              <span className="spatial-mixer-3d__label-name">{tr.name}</span>
            </div>
          );
        })}
      </div>

      {/* Top-Left: Camera Presets */}
      <div className="spatial-mixer-3d__hud-top">
        <div className="spatial-mixer-3d__cam-group" role="tablist" aria-label="Kamera Açısı">
          {[
            { id: 'perspective', label: 'Perspektif' },
            { id: 'top', label: 'Üstten' },
            { id: 'front', label: 'Önden' },
          ].map((preset) => (
            <button
              key={preset.id}
              type="button"
              role="tab"
              aria-selected={cameraPreset === preset.id}
              className={`spatial-mixer-3d__cam-btn ${cameraPreset === preset.id ? 'is-active' : ''}`}
              onClick={() => applyPreset(preset.id)}
            >
              {preset.label}
            </button>
          ))}
        </div>

        <div className="spatial-mixer-3d__axis-legend">
          <span>X: Pan</span>
          <span>·</span>
          <span>Z: Ses / Derinlik</span>
        </div>
      </div>

      {/* Bottom: Selected / Dragged Channel Micro-Inspector */}
      {inspectedTrack && (
        <div className="spatial-mixer-3d__hud-bottom">
          <div className="spatial-mixer-3d__inspector">
            <span
              className="spatial-mixer-3d__inspector-dot"
              style={{ backgroundColor: inspectedTrack.color || '#D99B43' }}
            />
            <span className="spatial-mixer-3d__inspector-name">{inspectedTrack.name}</span>
            <span className="spatial-mixer-3d__inspector-val">
              {formatPan(inspectedTrack.pan)}
            </span>
            <span className="spatial-mixer-3d__inspector-val">
              {formatDb(typeof inspectedTrack.volume === 'number' ? inspectedTrack.volume : 0)}
            </span>

            <div className="spatial-mixer-3d__inspector-actions">
              <button
                type="button"
                className={`spatial-mixer-3d__mini-btn ${inspectedTrack.isMuted ? 'is-mute' : ''}`}
                onClick={() => toggleMute(inspectedTrack.id)}
                title="Sustur (M)"
              >
                M
              </button>
              <button
                type="button"
                className={`spatial-mixer-3d__mini-btn ${inspectedTrack.isSolo ? 'is-solo' : ''}`}
                onClick={() => toggleSolo(inspectedTrack.id)}
                title="Solo (S)"
              >
                S
              </button>
              <button
                type="button"
                className="spatial-mixer-3d__mini-btn"
                onClick={() => {
                  handleMixerParamChange(inspectedTrack.id, 'pan', 0);
                  handleMixerParamChange(inspectedTrack.id, 'volume', 0);
                }}
                title="Pan C & 0.0 dB sıfırla"
              >
                <RotateCcw size={10} />
              </button>
            </div>
          </div>

          <div className="spatial-mixer-3d__hint">
            Düğümü sürükle: Pan &amp; Ses · Boş alanı sürükle: Kamera · Çift tık: Sıfırla
          </div>
        </div>
      )}
    </div>
  );
};

export default SpatialMixer3D;
