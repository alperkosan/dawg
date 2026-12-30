import React, { useState, useEffect, useRef, useCallback } from 'react';
import { ArrowRight } from 'lucide-react';
import DawgLogo from './common/DawgLogo';
import { useLocale } from '../store/useLocaleStore';
import { DAY_PARTS, dayPartStyle, useDayPart } from '../utils/dayPart';
import { createLetterScene } from '@/features/opening/letterScene';
import { openingSong } from '@/features/opening/openingSong';
import { useWayIn } from '@/features/opening/useWayIn';

const rgba = (rgb, a) => `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${Math.max(0, Math.min(1, a))})`;

function formatClock(date) {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

/**
 * DAWG Launch Screen
 * The studio door at the hour it is outside (utils/dayPart.js); at night a dense underground atmosphere:
 * 35mm analog grain, slow chiaroscuro sodium light, silent ticking session clock,
 * monumental typography, zero feature brochures or demo widgets.
 *
 * It stays until the studio behind it is ready: the project that is being opened fills the big letters, and its
 * clips then go from there to their places in the arrangement.
 * `onApproach`: the pointer is on the door.
 * `entered`: the user is on the way in. `opening`: the studio is not ready yet. `onOpen`: this screen is gone.
 */
function StartupScreen({ onStart, onApproach, entered = false, opening = true, onOpen }) {
  const [isReady, setIsReady] = useState(false);
  const [isHoveringDoor, setIsHoveringDoor] = useState(false);
  const [clock, setClock] = useState(() => formatClock(new Date()));
  const { locale, setLocale, t } = useLocale();

  const part = useDayPart();
  const partRef = useRef(part);
  partRef.current = part;

  const canvasRef = useRef(null);
  const lettersRef = useRef(null);
  const sceneRef = useRef(null);
  const rootRef = useRef(null);
  const { named, title, line, leaving, namedRef } = useWayIn({ entered, opening, onOpen, sceneRef, rootRef });
  const openingRef = useRef(opening);
  openingRef.current = opening;
  const enteredRef = useRef(entered);
  enteredRef.current = entered;
  const pointerRef = useRef({ x: 0.62, y: 0.44, tx: 0.62, ty: 0.44 });
  const doorHoverRef = useRef(false);
  doorHoverRef.current = isHoveringDoor || entered;
  const [cameEntered] = useState(entered); // opened over the studio, there was no entrance before it

  // Reveal transition
  useEffect(() => {
    const id = requestAnimationFrame(() => setIsReady(true));
    return () => cancelAnimationFrame(id);
  }, []);

  // Silent live studio clock
  useEffect(() => {
    const interval = setInterval(() => setClock(formatClock(new Date())), 1000);
    return () => clearInterval(interval);
  }, []);

  // Enter / Space launches studio immediately
  useEffect(() => {
    if (entered) return;
    const handleKeyDown = (e) => {
      if (e.target instanceof Element && e.target.matches('input, textarea, select')) return;
      if (e.key === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        onStart?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onStart, entered]);

  // Atmospheric darkroom chiaroscuro + 35mm analog film grain canvas (not a UI widget)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Small offscreen grain tile (160x160) refreshed at cinematic cadence for tactile 35mm film feel
    const grainCanvas = document.createElement('canvas');
    grainCanvas.width = 160;
    grainCanvas.height = 160;
    const gCtx = grainCanvas.getContext('2d');
    const grainImg = gCtx.createImageData(160, 160);

    const refreshGrain = () => {
      const data = grainImg.data;
      for (let i = 0; i < data.length; i += 4) {
        const v = (Math.random() * 255) | 0;
        data[i] = v;
        data[i + 1] = v;
        data[i + 2] = v;
        data[i + 3] = 17;
      }
      gCtx.putImageData(grainImg, 0, 0);
    };
    refreshGrain();

    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)') || { matches: false };
    const scene = createLetterScene(lettersRef.current);
    sceneRef.current = scene;
    document.fonts?.ready?.then(scene.fontsChanged);
    let lettersTop = null;

    let rafId = 0;
    let lastGrainAt = 0;
    let lastFrameAt = performance.now();
    let rawDoor = 0;
    const t0 = performance.now();

    let lastRoomAt = 0;
    const render = (now) => {
      // The project is loading on this same thread: the light may take its time
      const busy = enteredRef.current && !scene.isLeaving();
      if (busy && now - lastFrameAt < 30) {
        rafId = requestAnimationFrame(render);
        return;
      }
      const dt = Math.min(0.05, Math.max(0, (now - lastFrameAt) / 1000));
      lastFrameAt = now;
      const elapsed = (now - t0) / 1000;
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);

      const resized = canvas.width !== w || canvas.height !== h;
      if (resized) {
        canvas.width = w;
        canvas.height = h;
      }

      // Smooth heavy inertia on pointer drift (feels like air pressure in a dark room)
      const p = pointerRef.current;
      p.x += (p.tx - p.x) * 0.03;
      p.y += (p.ty - p.y) * 0.03;

      // True S-curve (smootherstep) nocturnal light inertia — unhurried, zero snap
      if (doorHoverRef.current) {
        rawDoor = Math.min(1, rawDoor + dt / 1.8);
      } else {
        rawDoor = Math.max(0, rawDoor - dt / 1.6);
      }
      const door = rawDoor * rawDoor * rawDoor * (rawDoor * (rawDoor * 6 - 15) + 10);

      const day = DAY_PARTS[partRef.current];
      const { sun, cold, shaft: ray, vignette, beam } = day;
      const clear = rgba(day.base, 0);

      const breath = 0.5 + 0.5 * Math.sin(elapsed * 0.55);
      // One light for the room and for the letters
      const shaftX = w * (0.70 - door * 0.055 + (p.x - 0.5) * 0.025);
      const shaftY = h * 0.5;
      const shaftTheta = ray.theta + door * 0.04;
      const shaftHalfW = w * (0.15 + door * 0.075);

      if (!busy || resized || now - lastRoomAt > 90) {
        lastRoomAt = now;
        // Room base
        ctx.fillStyle = rgba(day.base, 1);
        ctx.fillRect(0, 0, w, h);
        if (day.top) {
          const sky = ctx.createLinearGradient(0, 0, 0, h);
          sky.addColorStop(0, rgba(day.top, 1));
          sky.addColorStop(1, rgba(day.top, 0));
          ctx.fillStyle = sky;
          ctx.fillRect(0, 0, w, h);
        }

        // Slow breathing underground sodium / ember chiaroscuro wash
        const cx1 = w * (sun.x + (p.x - 0.5) * 0.12 + Math.sin(elapsed * 0.22) * 0.035 - door * 0.035);
        const cy1 = h * (sun.y + (p.y - 0.5) * 0.12 + Math.cos(elapsed * 0.19) * 0.035);
        const r1 = Math.max(w, h) * (0.56 + breath * 0.035 + door * 0.08);

        const emberGrad = ctx.createRadialGradient(cx1, cy1, 0, cx1, cy1, r1);
        emberGrad.addColorStop(0, rgba(sun.rgb, sun.a + breath * 0.035 + door * 0.065));
        emberGrad.addColorStop(0.38, rgba(sun.mid, sun.midA + door * 0.032));
        emberGrad.addColorStop(1, clear);
        ctx.fillStyle = emberGrad;
        ctx.fillRect(0, 0, w, h);

        // Secondary deep nocturnal cold edge (sub-basement concrete shadow)
        const cx2 = w * (0.18 - (p.x - 0.5) * 0.08);
        const cy2 = h * (0.82 - (p.y - 0.5) * 0.08);
        const r2 = Math.max(w, h) * 0.55;
        const coldGrad = ctx.createRadialGradient(cx2, cy2, 0, cx2, cy2, r2);
        coldGrad.addColorStop(0, rgba(cold.rgb, cold.a - door * 0.025));
        coldGrad.addColorStop(0.55, partRef.current === 'night' ? 'rgba(18, 20, 30, 0.05)' : rgba(cold.rgb, cold.a * 0.36));
        coldGrad.addColorStop(1, clear);
        ctx.fillStyle = coldGrad;
        ctx.fillRect(0, 0, w, h);

        // Off-frame oblique light spill

        ctx.save();
        ctx.translate(shaftX, shaftY);
        ctx.rotate(shaftTheta);
        const shaft = ctx.createLinearGradient(-shaftHalfW, 0, shaftHalfW, 0);
        shaft.addColorStop(0, rgba(ray.rgb, 0));
        shaft.addColorStop(0.46, rgba(ray.rgb, ray.a + breath * 0.01 + door * 0.036));
        shaft.addColorStop(0.68, rgba(ray.edge, ray.edgeA + door * 0.024));
        shaft.addColorStop(1, rgba(ray.rgb, 0));
        ctx.fillStyle = shaft;
        ctx.fillRect(-shaftHalfW * 1.15, -h, shaftHalfW * 2.3, h * 2);
        ctx.restore();

        // Subtle vertical sub-bass architectural hairlines in the shadows
        ctx.strokeStyle = rgba(day.light ? day.ink : [255, 255, 255], (day.light ? 0.05 : 0.022) + door * 0.006);
        ctx.lineWidth = 1;
        const cols = 6;
        for (let i = 1; i < cols; i++) {
          const lx = Math.round((w / cols) * i) + 0.5;
          ctx.beginPath();
          ctx.moveTo(lx, 0);
          ctx.lineTo(lx, h);
          ctx.stroke();
        }

        // 35mm analog film grain overlay (~16fps update for authentic celluloid texture)
        if (now - lastGrainAt > 62) {
          refreshGrain();
          lastGrainAt = now;
        }
        const pattern = ctx.createPattern(grainCanvas, 'repeat');
        if (pattern) {
          // Grey grain dirties a bright wall, so daylight gets half of it
          ctx.globalAlpha = day.light ? 0.5 : 1;
          ctx.fillStyle = pattern;
          ctx.fillRect(0, 0, w, h);
          ctx.globalAlpha = 1;
        }

        // Heavy edge vignette gently relaxing its grip as the unseen threshold opens
        const vig = ctx.createRadialGradient(
          w * (0.48 + door * 0.045),
          h * 0.5,
          Math.min(w, h) * (0.22 + door * 0.07),
          w * 0.5,
          h * 0.5,
          Math.max(w, h) * (0.78 + door * 0.05)
        );
        vig.addColorStop(0, rgba(vignette.rgb, 0));
        vig.addColorStop(1, rgba(vignette.rgb, vignette.a - door * 0.1));
        ctx.fillStyle = vig;
        ctx.fillRect(0, 0, w, h);

      }

      scene.draw(now, dt, {
        day,
        beam: { x: shaftX, y: shaftY, cos: Math.cos(shaftTheta), sin: Math.sin(shaftTheta), half: shaftHalfW * 0.78, light: beam.a + breath * 0.008 + door * 0.21 },
        wanted: namedRef.current ? openingSong.get() : null,
        whole: !openingRef.current,
        entered: enteredRef.current,
        still: calm.matches,
      });
      if (scene.top() !== lettersTop) {
        lettersTop = scene.top();
        rootRef.current?.style.setProperty('--letters-top', `${lettersTop}px`);
      }

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [namedRef]);

  const handlePointerMove = useCallback((e) => {
    pointerRef.current.tx = e.clientX / Math.max(1, window.innerWidth);
    pointerRef.current.ty = e.clientY / Math.max(1, window.innerHeight);
  }, []);

  return (
    <div
      ref={rootRef}
      className={['startup-screen', isReady && 'is-ready', isHoveringDoor && 'is-door-lit', entered && 'is-entered', cameEntered && 'is-over',
        named && 'is-named', leaving && `is-leaving is-leaving--${leaving}`].filter(Boolean).join(' ')}
      style={dayPartStyle(part)}
      onMouseMove={handlePointerMove}
    >
      <div className="startup-room" inert={entered ? '' : undefined}>
      {/* Living darkroom atmosphere canvas (includes architectural studio doorway) */}
      <canvas ref={canvasRef} className="startup-atmosphere" aria-hidden="true" />

      {/* Minimal perimeter top bar */}
      <header className="startup-topbar">
        <div className="startup-brand">
          <DawgLogo size={26} variant="icon" />
          <span className="startup-brand__name">DAWG</span>
        </div>

        <div className="startup-topbar__right">
          <span className="startup-clock" aria-label="Session time">
            {clock}
          </span>

          <div className="startup-lang" role="group" aria-label="Language">
            <button
              type="button"
              className={`startup-lang__btn ${locale === 'tr' ? 'active' : ''}`}
              onClick={() => setLocale('tr')}
            >
              TR
            </button>
            <span className="startup-lang__slash" aria-hidden="true">/</span>
            <button
              type="button"
              className={`startup-lang__btn ${locale === 'en' ? 'active' : ''}`}
              onClick={() => setLocale('en')}
            >
              EN
            </button>
          </div>
        </div>
      </header>

      {/* Raw, stark editorial entrance — zero pitch, zero widgets */}
      <main className="startup-stage">
        <div className="startup-hero">
          <div className="startup-signal">
            <span className="startup-signal__dot" aria-hidden="true" />
            <span>{t(`boot.tagline.${part}`)}</span>
          </div>

          <h1 className="startup-headline">
            <span>{t(`boot.headlineTop.${part}`)}</span>
            <span className="startup-headline__shadow">{t('boot.headlineBottom')}</span>
          </h1>

          <div className="startup-entry">
            <button
              type="button"
              onClick={onStart}
              onMouseEnter={() => { setIsHoveringDoor(true); onApproach?.(); }}
              onMouseLeave={() => setIsHoveringDoor(false)}
              className="startup-door-btn"
            >
              <span className="startup-door-btn__rec" aria-hidden="true" />
              <span>{t('boot.enter')}</span>
              <ArrowRight size={17} className="startup-door-btn__arrow" />
            </button>

            <span className="startup-enter-hint">
              <kbd>↵</kbd>
              <span>{t('boot.pressEnter')}</span>
            </span>
          </div>
        </div>
      </main>

      {/* Minimal tape-master perimeter footer */}
      <footer className="startup-footer">
        <div className="startup-footer__left">
          <span className="startup-rec-tag">REC</span>
          <span>{t('boot.ready')}</span>
        </div>
        <span className="startup-footer__right">DAWG // 001</span>
      </footer>
      </div>

      {/* The big letters: the wall of the entrance, and then the song that is being opened */}
      <canvas ref={lettersRef} className="startup-letters" aria-hidden="true" />

      {entered && (
        <div className="startup-song" role="status" aria-live="polite">
          {title && <h1 className="startup-song__title">{title}</h1>}
          <p className="startup-song__line">{line && t(line.key).replace('{count}', line.count)}</p>
        </div>
      )}
    </div>
  );
}

export default StartupScreen;
