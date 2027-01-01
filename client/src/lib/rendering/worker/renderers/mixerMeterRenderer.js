import { dbToPosition } from '../../../utils/levelScale.js';

const DEFAULT_PALETTE = {
  // Light themes: lettering, a wash that lifts, and how strong black shading is
  ink: '242, 239, 234',
  lift: '255, 255, 255',
  shade: 1,
  background: '#05080f',
  rail: '#0e141f',
  grid: '#1e2633',
  safe: '#22c55e',
  warn: '#eab308',
  hot: '#f59e0b',
  clip: '#ef4444',
  text: 'rgba(255,255,255,0.6)',
  glass: 'rgba(255,255,255,0.06)'
};

const PEAK_HOLD_DURATION = 2000; // ms
const PEAK_RELEASE_RATE = 30; // dB per second
const GHOST_DECAY_RATE = 50; // dB per second
const SCALE_TICKS = [12, 6, 3, 0, -3, -6, -12, -18, -24, -30, -36, -42, -48, -54, -60];
const LABELED_SCALE_TICKS = new Set([12, 6, 3, 0, -3, -6, -12, -24, -36, -48, -60]);

const DEFAULT_WIDTH = 24;
const DEFAULT_HEIGHT = 140;

const getColor = (palette, db) => {
  if (db > 0) return palette.clip;
  if (db > -6) return palette.hot;
  if (db > -18) return palette.warn;
  return palette.safe;
};

export const mixerMeterRenderer = {
  create(initialState = {}, { markDirty }) {
    let state = {
      width: initialState.width || 24,
      height: initialState.height || 140,
      devicePixelRatio: initialState.devicePixelRatio || 1,
      palette: { ...DEFAULT_PALETTE, ...(initialState.palette || {}) },
      peak: -60,
      left: -60,
      right: -60,
      rms: -60,
      peakHold: -60,
      ghostTrail: -60,
      peakHoldTimestamp: 0,
      lastRenderTs: 0
    };

    // Times are this worker's frame times: performance.now() of the page counts from another start
    const updateState = (nextState, now) => {
      const nextPalette = nextState.palette
        ? { ...state.palette, ...nextState.palette }
        : state.palette;

      state = {
        ...state,
        ...nextState,
        palette: nextPalette
      };

      if (nextState.levels) {
        const { peak = -60, rms = -60, left = peak, right = peak } = nextState.levels;
        state.left = left;
        state.right = right;
        state.peak = peak;
        state.rms = rms;

        if (peak >= state.peakHold) {
          state.peakHold = peak;
          state.peakHoldTimestamp = now;
        }

        if (peak >= state.ghostTrail) state.ghostTrail = peak;
      }
    };

    let holdTimer = null;
    const animateDynamics = (timestamp) => {
      // After a rest the last frame is long ago; the fall still starts smoothly
      const delta = Math.min(0.05, (timestamp - state.lastRenderTs) / 1000);
      let needsAnimation = false;

      if (state.peakHold > state.peak) {
        const wait = PEAK_HOLD_DURATION - (timestamp - state.peakHoldTimestamp);
        if (wait <= 0) {
          state.peakHold = Math.max(state.peak, state.peakHold - PEAK_RELEASE_RATE * delta);
          needsAnimation = true;
        } else if (!holdTimer) {
          // Nothing moves until the hold ends: sleep instead of drawing the same picture
          holdTimer = setTimeout(() => { holdTimer = null; markDirty(); }, wait + 1);
        }
      }

      if (state.ghostTrail > state.peak) {
        const decay = GHOST_DECAY_RATE * delta;
        state.ghostTrail = Math.max(state.peak, state.ghostTrail - decay);
        needsAnimation = true;
      }

      state.lastRenderTs = timestamp;

      if (needsAnimation) {
        markDirty();
      }
    };

    const drawScale = (ctx, palette, width, height, railX, railWidth) => {
      const padY = 12;
      const innerH = Math.max(1, height - padY * 2);
      ctx.font = '8.5px Inter, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = `rgba(${palette.ink}, ${palette.shade < 1 ? 0.7 : 0.36})`;
      const scaleStart = railX + railWidth + 6;
      const scaleEnd = width - 4;

      SCALE_TICKS.forEach((db) => {
        const y = padY + (1 - dbToPosition(db)) * innerH;
        const isMajor = db % 6 === 0;
        ctx.strokeStyle = `rgba(${palette.lift}, ${isMajor ? 0.08 : 0.03})`;
        ctx.lineWidth = isMajor ? 1 : 0.6;
        ctx.beginPath();
        ctx.moveTo(scaleStart, y);
        ctx.lineTo(scaleStart + (isMajor ? 6 : 3), y);
        ctx.stroke();

        if (LABELED_SCALE_TICKS.has(db)) {
          ctx.fillText(db > 0 ? `+${db}` : db, scaleEnd - 17, y);
        }
      });
    };

    const render = (canvas, ctx, _ignoredState, timestamp = performance.now()) => {
      if (!canvas || !ctx) {
        return;
      }

      const dpr = state.devicePixelRatio || self.devicePixelRatio || 1;
      const width = typeof state.width === 'number' && state.width > 0 ? state.width : (canvas.width ? canvas.width / dpr : DEFAULT_WIDTH);
      const height = typeof state.height === 'number' && state.height > 0 ? state.height : (canvas.height ? canvas.height / dpr : DEFAULT_HEIGHT);

      if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
        canvas.width = Math.max(1, width * dpr);
        canvas.height = Math.max(1, height * dpr);
        if (canvas.style) {
          canvas.style.width = `${width}px`;
          canvas.style.height = `${height}px`;
        }
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      animateDynamics(timestamp);

      ctx.fillStyle = state.palette.background;
      ctx.fillRect(0, 0, width, height);

      const railX = 8;
      const railWidth = Math.max(12, width - 38);
      const railY = 12;
      const railHeight = Math.max(1, height - 24);

      ctx.fillStyle = `rgba(0, 0, 0, ${0.32 * state.palette.shade})`;
      ctx.fillRect(railX, railY, railWidth, railHeight);

      const levelGradient = ctx.createLinearGradient(0, railY + railHeight, 0, railY);
      levelGradient.addColorStop(0, state.palette.safe);
      levelGradient.addColorStop(0.55, state.palette.warn);
      levelGradient.addColorStop(0.85, state.palette.hot);
      levelGradient.addColorStop(1, state.palette.clip);

      const drawSegments = () => {
        for (let db = -48; db <= 0; db += 12) {
          const percent = dbToPosition(db);
          const y = railY + railHeight - percent * railHeight;
          ctx.strokeStyle = `rgba(${state.palette.lift}, ${db === 0 ? 0.12 : 0.035})`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(railX, y);
          ctx.lineTo(railX + railWidth, y);
          ctx.stroke();
        }
      };

      drawSegments();

      const drawBar = (percent, color, options = {}) => {
        const { opacity = 1, inset = 0, glow = false, side = null } = options;
        const barHeight = percent * railHeight;
        const half = side === null ? railWidth : (railWidth - 2) / 2; // left and right, with a gap between them
        const x = railX + inset + (side ? half + 2 : 0);
        const widthPx = half - inset * 2;
        const y = railY + railHeight - barHeight;
        ctx.globalAlpha = opacity;
        ctx.fillStyle = color;
        ctx.fillRect(x, y, widthPx, barHeight);
        if (glow) {
          ctx.shadowColor = color;
          ctx.shadowBlur = 10;
          ctx.fillRect(x, y - 1, widthPx, 3);
          ctx.shadowBlur = 0;
        }
        ctx.globalAlpha = 1;
      };

      const rmsPercent = dbToPosition(state.rms);
      const peakHoldPercent = dbToPosition(state.peakHold);
      const ghostPercent = dbToPosition(state.ghostTrail);

      const peakColor = getColor(state.palette, state.peak);
      const rmsColor = getColor(state.palette, state.rms);

      if (ghostPercent > 0) {
        drawBar(ghostPercent, peakColor, { opacity: 0.18, inset: 1 });
      }

      drawBar(rmsPercent, levelGradient, { opacity: 0.4, inset: 3 });

      [state.left, state.right].forEach((level, side) => drawBar(dbToPosition(level), levelGradient, { inset: 0.5, glow: level >= -3, side }));

      if (peakHoldPercent > 0) {
        const y = railY + railHeight - peakHoldPercent * railHeight;
        ctx.strokeStyle = getColor(state.palette, state.peakHold);
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(railX, y);
        ctx.lineTo(railX + railWidth, y);
        ctx.stroke();
        ctx.fillStyle = ctx.strokeStyle;
        ctx.beginPath();
        ctx.arc(railX + railWidth + 3, y, 3, 0, Math.PI * 2);
        ctx.fill();
      }

      const glassGradient = ctx.createLinearGradient(railX, railY, railX, railY + railHeight);
      glassGradient.addColorStop(0, 'rgba(255,255,255,0.12)');
      glassGradient.addColorStop(0.25, 'rgba(255,255,255,0.02)');
      glassGradient.addColorStop(0.75, 'rgba(255,255,255,0)');
      ctx.fillStyle = glassGradient;
      ctx.fillRect(railX, railY, railWidth, railHeight);

      drawScale(ctx, state.palette, width, height, railX, railWidth);

      ctx.restore();
    };

    return (canvas, ctx, patches, timestamp) => {
      patches.forEach(({ width, height, devicePixelRatio, palette, levels }) => updateState({
        width: width ?? state.width,
        height: height ?? state.height,
        devicePixelRatio: devicePixelRatio ?? state.devicePixelRatio,
        palette,
        levels
      }, timestamp));
      render(canvas, ctx, state, timestamp);
    };
  }
};


