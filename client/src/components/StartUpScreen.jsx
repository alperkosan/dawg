import React, { useState, useEffect, useRef, useCallback } from 'react';
import { ArrowRight } from 'lucide-react';
import DawgLogo from './common/DawgLogo';
import { useLocale } from '../store/useLocaleStore';
import { DAY_PARTS, dayPartStyle, useDayPart } from '../utils/dayPart';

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
 */
function StartupScreen({ onStart }) {
  const [isReady, setIsReady] = useState(false);
  const [isHoveringDoor, setIsHoveringDoor] = useState(false);
  const [clock, setClock] = useState(() => formatClock(new Date()));
  const { locale, setLocale, t } = useLocale();

  const part = useDayPart();
  const partRef = useRef(part);
  partRef.current = part;

  const canvasRef = useRef(null);
  const monolithRef = useRef(null);
  const pointerRef = useRef({ x: 0.62, y: 0.44, tx: 0.62, ty: 0.44 });
  const doorHoverRef = useRef(false);
  doorHoverRef.current = isHoveringDoor;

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
    const handleKeyDown = (e) => {
      if (e.target instanceof Element && e.target.matches('input, textarea, select')) return;
      if (e.key === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        onStart?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onStart]);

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

    let rafId = 0;
    let lastGrainAt = 0;
    let lastFrameAt = performance.now();
    let rawDoor = 0;
    const t0 = performance.now();

    // Cache monolith bounding box so the oblique light beam can illuminate the exact
    // pixels of "DAWG" it intersects without triggering layout reflows inside RAF.
    let monoCenter = { x: window.innerWidth * 0.55, y: window.innerHeight * 0.85 };
    const measureMonolith = () => {
      const el = monolithRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      monoCenter = { x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 };
    };
    measureMonolith();
    document.fonts?.ready?.then(measureMonolith);
    window.addEventListener('resize', measureMonolith);

    const render = (now) => {
      const dt = Math.min(0.05, Math.max(0, (now - lastFrameAt) / 1000));
      lastFrameAt = now;
      const elapsed = (now - t0) / 1000;
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);

      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        measureMonolith();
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

      // Room base
      ctx.fillStyle = rgba(day.base, 1);
      ctx.fillRect(0, 0, w, h);

      // Slow breathing underground sodium / ember chiaroscuro wash
      const breath = 0.5 + 0.5 * Math.sin(elapsed * 0.55);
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

      // Off-frame oblique light spill — shared physical geometry between canvas beam and DAWG monolith
      const shaftX = w * (0.70 - door * 0.055 + (p.x - 0.5) * 0.025);
      const shaftY = h * 0.5;
      const shaftTheta = ray.theta + door * 0.04;
      const shaftHalfW = w * (0.15 + door * 0.075);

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
      if (ray.panes) {
        // Midday: the window itself lands on the wall, two panes with a bar between them
        const paneW = shaftHalfW * 0.62;
        const gap = Math.max(8, w * 0.009);
        const topY = -h * 0.36;
        const paneH = h * (0.62 + door * 0.05);
        for (const x of [-paneW - gap / 2, gap / 2]) {
          const pane = ctx.createLinearGradient(0, topY, 0, topY + paneH);
          pane.addColorStop(0, rgba(ray.rgb, ray.panes + door * 0.2));
          pane.addColorStop(1, rgba(ray.rgb, ray.panes * 0.45 + door * 0.2));
          ctx.fillStyle = pane;
          ctx.fillRect(x, topY, paneW, paneH * 0.48);
          ctx.fillRect(x, topY + paneH * 0.48 + gap, paneW, paneH * 0.52 - gap);
        }
      }
      ctx.restore();

      // Project the exact same oblique beam onto the DAWG monolith so ONLY the slice
      // touched by the opening light catches warm copper while the rest stays in shadow.
      const monoEl = monolithRef.current;
      if (monoEl) {
        const cosT = Math.cos(shaftTheta);
        const sinT = Math.sin(shaftTheta);
        const perpDist = (monoCenter.x - shaftX) * cosT + (monoCenter.y - shaftY) * sinT;
        const cssDeg = 90 + (shaftTheta * 180) / Math.PI;
        const beamIntensity = beam.a + breath * 0.008 + door * 0.21;
        const beamHalfPx = shaftHalfW * 0.78;

        monoEl.style.setProperty('--beam-deg', `${cssDeg.toFixed(2)}deg`);
        monoEl.style.setProperty('--beam-offset', `${(-perpDist).toFixed(1)}px`);
        monoEl.style.setProperty('--beam-half', `${beamHalfPx.toFixed(1)}px`);
        monoEl.style.setProperty('--beam-intensity', beamIntensity.toFixed(4));
      }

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

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', measureMonolith);
    };
  }, []);

  const handlePointerMove = useCallback((e) => {
    pointerRef.current.tx = e.clientX / Math.max(1, window.innerWidth);
    pointerRef.current.ty = e.clientY / Math.max(1, window.innerHeight);
  }, []);

  return (
    <div
      className={`startup-screen ${isReady ? 'is-ready' : ''} ${isHoveringDoor ? 'is-door-lit' : ''}`}
      style={dayPartStyle(part)}
      onMouseMove={handlePointerMove}
    >
      {/* Living darkroom atmosphere canvas (includes architectural studio doorway) */}
      <canvas ref={canvasRef} className="startup-atmosphere" aria-hidden="true" />

      {/* Monumental recessed underground watermark — illuminated only where the oblique light beam strikes it */}
      <div ref={monolithRef} className="startup-monolith" aria-hidden="true">
        DAWG
      </div>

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
              onMouseEnter={() => setIsHoveringDoor(true)}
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
  );
}

export default StartupScreen;
