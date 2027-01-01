/**
 * The big DAWG on the wall of the entrance. A song that is being opened fills the letters from the inside, clip by
 * clip as its sounds arrive; when it is whole the clips leave the letters for their places in the studio.
 */
import { clipHeightIn, clipInset } from '@/features/arrangement_v2/clipBox';
import { acrossLetters, arrivedPart } from './openingSong';

const GREY = '#94a3b8';
const FLIGHT_MS = 720;
const FADE_MS = 340;
const SWEEP_S = 1.5; // the light goes once through the letters
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const mix = (a, b, t) => a + (b - a) * t;
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const TIGHT = 0.05; // of the size, between two letters

/** Where each letter stands: one line, or two on a narrow screen. */
export function placeLetters(ctx, w, h, family) {
    const narrow = w <= 720;
    const pad = narrow ? 24 : clamp(w * 0.05, 28, 68);
    const lines = narrow ? ['DA', 'WG'] : ['DAWG'];
    const gap = narrow ? 12 : 0;
    ctx.font = `900 100px ${family}`;
    const wide = (letter) => ctx.measureText(letter).width / 100;
    const lineWidth = (line) => [...line].reduce((sum, letter) => sum + wide(letter) - TIGHT, TIGHT);
    const cap = (ctx.measureText('D').actualBoundingBoxAscent || 73) / 100;
    const full = w - pad * 2;
    const size = Math.min(...lines.map((line) => full / lineWidth(line)), (h * (narrow ? 0.46 : 0.42) - gap) / lines.length / cap);
    const width = Math.max(...lines.map((line) => lineWidth(line) * size));
    const height = lines.length * cap * size + gap * (lines.length - 1);
    const y = h - height - (narrow ? 72 : 78); // the line at the foot of the entrance stays free
    const letters = lines.flatMap((line, i) => {
        const stretch = width / (lineWidth(line) * size);
        let x = pad;
        return [...line].map((letter) => {
            const at = { letter, x, y: y + i * (cap * size + gap) + cap * size, stretch };
            x += (wide(letter) - TIGHT) * size * stretch;
            return at;
        });
    });
    // What is inked, edge to edge: a letter does not fill its own box, and round ones reach above and below the others
    const edges = letters.map(({ letter, x, y: foot, stretch }) => {
        const { actualBoundingBoxLeft: l = 0, actualBoundingBoxRight: r = wide(letter) * 100, actualBoundingBoxAscent: a = cap * 100, actualBoundingBoxDescent: d = 0 } = ctx.measureText(letter);
        const unit = size / 100;
        return { left: x - l * unit * stretch, right: x + r * unit * stretch, top: foot - a * unit, bottom: foot + d * unit };
    });
    const left = Math.min(...edges.map((e) => e.left)), top = Math.min(...edges.map((e) => e.top));
    const ink = { x: left, y: top, width: Math.max(...edges.map((e) => e.right)) - left, height: Math.max(...edges.map((e) => e.bottom)) - top };
    return { x: pad, y, width, height, font: `900 ${size}px ${family}`, letters, ink };
}

export function createLetterScene(canvas) {
    const ctx = canvas.getContext('2d');
    const layer = document.createElement('canvas');
    const inside = layer.getContext('2d');
    const mask = document.createElement('canvas'); // the letters, cut once
    const family = getComputedStyle(canvas).fontFamily;
    let place = null, box = null, size = '', scale = 1, w = 0, h = 0;
    let song = null, rows = [], across = [], shown = 0;
    let flight = null;
    let awake = 0, sweep = 0;

    const write = (to) => {
        to.font = place.font;
        for (const { letter, x, y, stretch } of place.letters) {
            to.save();
            to.translate(x, y);
            to.scale(stretch, 1);
            to.fillText(letter, 0, 0);
            to.restore();
        }
    };

    const measure = () => {
        w = Math.max(1, window.innerWidth);
        h = Math.max(1, window.innerHeight);
        scale = Math.min(2, window.devicePixelRatio || 1);
        const key = `${w}x${h}@${scale}`;
        if (key === size) return;
        size = key;
        canvas.width = Math.round(w * scale);
        canvas.height = Math.round(h * scale);
        place = placeLetters(ctx, w, h, family);
        const { ink } = place;
        const x = Math.floor(ink.x) - 2, y = Math.floor(ink.y) - 2;
        box = { x, y, w: Math.ceil(ink.width) + 5, h: Math.ceil(ink.height) + 5 };
        for (const c of [layer, mask]) {
            c.width = Math.round(box.w * scale);
            c.height = Math.round(box.h * scale);
        }
        const cut = mask.getContext('2d');
        cut.setTransform(scale, 0, 0, scale, -x * scale, -y * scale);
        write(cut);
    };
    const drawClips = (to, light, m, opacity) => {
        const count = song.rows.length;
        const { ink } = place;
        const filled = count > 12 ? 0.86 : 0.94; // of a row, the rest is the line between two
        const step = ink.height / (count - 1 + filled);
        const barHeight = step * filled;
        const dim = (light ? 0.2 : 0.17) * (1 - m) * opacity;
        const goal = flight?.place;
        const pixels = goal && goal.canvas.width / goal.canvas.clientWidth;
        song.bars.forEach(({ row, start, length }, i) => {
            const { left: begins, right: ends } = across[i];
            const full = clamp((rows[row] - begins) / (ends - begins));
            const from = { x: ink.x + begins * ink.width, y: ink.y + row * step, w: (ends - begins) * ink.width, h: barHeight };
            to.fillStyle = song.rows[row].color || GREY;
            let { x, y, w: width, h: height } = from;
            let end = null;
            if (goal) {
                end = { x: start * goal.beat - goal.scrollX, y: row * goal.row - goal.scrollY + clipInset(goal.row), w: length * goal.beat, h: clipHeightIn(goal.row) };
                x = mix(x, goal.rect.left + end.x, m);
                y = mix(y, goal.rect.top + end.y, m);
                width = mix(width, end.w, m);
                height = mix(height, end.h, m);
            }
            const gap = across[i].right < 1 || m > 0 ? Math.min(0.9, width * 0.2) : 0;
            if (full < 1) {
                to.globalAlpha = dim * shown;
                to.fillRect(x, y, width - gap, height);
            }
            // The colour gives way to the clip as the studio draws it
            to.globalAlpha = opacity * shown * (m > 0.6 ? (1 - m) / 0.4 : 1);
            if (full > 0) to.fillRect(x, y, (width - gap) * full, height);
            if (!end || m <= 0) return;
            const left = Math.max(0, end.x), right = Math.min(goal.rect.width, end.x + end.w);
            const top = Math.max(0, end.y), bottom = Math.min(goal.rect.height, end.y + end.h);
            if (right - left < 1 || bottom - top < 1) return; // it lands outside the window
            const kx = width / end.w, ky = height / end.h;
            to.globalAlpha = opacity * clamp(m * 1.6);
            to.drawImage(goal.canvas, left * pixels, top * pixels, (right - left) * pixels, (bottom - top) * pixels,
                x + (left - end.x) * kx, y + (top - end.y) * ky, (right - left) * kx, (bottom - top) * ky);
        });
        to.globalAlpha = 1;
    };

    return {
        /** Top of the letters: the name of the project stands on them. */
        top() { measure(); return place.y; },
        fontsChanged() { size = ''; },
        /** Everything that is drawn has caught up with the sounds that arrived. */
        isFull: () => !song || rows.every((part) => part > 0.995),
        /** @returns {number} how long the way to the studio takes */
        leave(goal) {
            flight = { place: song?.arranged ? goal : null, since: performance.now() };
            flight.ms = flight.place ? FLIGHT_MS : FADE_MS;
            if (flight.place) flight.place.canvas.style.visibility = 'hidden';
            return flight.ms;
        },
        isLeaving: () => Boolean(flight),
        /** The studio shows its own clips again. */
        land() {
            if (flight?.place) flight.place.canvas.style.visibility = '';
            flight = null;
        },
        draw(now, dt, { day, beam, wanted, whole, entered, still }) {
            measure();
            if (wanted !== song) {
                song = wanted?.bars.length ? wanted : null;
                rows = song ? song.rows.map(() => 0) : [];
                across = song ? acrossLetters(song) : [];
                shown = 0;
            }
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.setTransform(scale, 0, 0, scale, 0, 0);

            const progress = flight ? clamp((now - flight.since) / flight.ms) : 0;
            const m = flight ? ease(progress) : 0;
            const ink = day.ink.join(', ');
            if (song) {
                shown = Math.min(1, shown + dt / 0.35);
                const follow = 1 - Math.exp(-dt / (whole ? 0.06 : 0.11));
                rows = rows.map((part, i) => part + ((whole ? 1 : arrivedPart(song, song.rows[i].needs)) - part) * follow);
                if (flight) rows = rows.map(() => 1);
            }

            // Entered, the letters wake at once: a light goes through them until the song is there to fill them
            awake = clamp(awake + (entered ? dt : -dt) / 0.3);
            sweep = awake && !still ? sweep + dt / SWEEP_S : 0;
            const lit = Math.max(shown, awake);

            // The letters themselves, warm where the light of the room falls on them
            ctx.globalAlpha = 1 - m;
            ctx.fillStyle = `rgba(${ink}, ${0.028 * day.k + lit * (day.light ? 0.06 : 0.055)})`;
            write(ctx);
            const glow = ctx.createLinearGradient(beam.x - beam.cos * beam.half, beam.y - beam.sin * beam.half, beam.x + beam.cos * beam.half, beam.y + beam.sin * beam.half);
            const [core, edge] = [day.beam.rgb.join(', '), day.beam.edge.join(', ')];
            glow.addColorStop(0, `rgba(${edge}, 0)`);
            glow.addColorStop(0.26, `rgba(${edge}, ${clamp(beam.light * 0.45)})`);
            glow.addColorStop(0.5, `rgba(${core}, ${clamp(beam.light)})`);
            glow.addColorStop(0.725, `rgba(${edge}, ${clamp(beam.light * 0.5)})`);
            glow.addColorStop(1, `rgba(${edge}, 0)`);
            ctx.fillStyle = glow;
            write(ctx);
            const passing = awake * (1 - shown) * (day.light ? 0.2 : 0.26);
            if (sweep && passing > 0.002) {
                const width = place.width * 0.34;
                const x = place.x - width + ((sweep % 1) * (place.width + width * 2));
                const light = ctx.createLinearGradient(x - width, 0, x + width, 0);
                light.addColorStop(0, `rgba(${ink}, 0)`);
                light.addColorStop(0.5, `rgba(${ink}, ${passing})`);
                light.addColorStop(1, `rgba(${ink}, 0)`);
                ctx.fillStyle = light;
                write(ctx);
            }
            ctx.globalAlpha = 1;
            if (!song) return;

            // Without a place in the studio to go to, the clips stay in the letters and fade with the room
            const alpha = flight && !flight.place ? 1 - clamp(progress / 0.9) : 1;
            const open = flight?.place ? clamp(m * 2.2) : 0; // how far the letters let go
            if (open > 0) {
                ctx.globalAlpha = 1;
                drawClips(ctx, day.light, m, open);
            }
            if (open >= 1) return;
            // Cut to the letters. Only their own box is touched: the project is loading on the same thread
            inside.setTransform(1, 0, 0, 1, 0, 0);
            inside.clearRect(0, 0, layer.width, layer.height);
            inside.setTransform(scale, 0, 0, scale, -box.x * scale, -box.y * scale);
            drawClips(inside, day.light, m, 1);
            inside.setTransform(1, 0, 0, 1, 0, 0);
            inside.globalCompositeOperation = 'destination-in';
            inside.drawImage(mask, 0, 0);
            inside.globalCompositeOperation = 'source-over';
            ctx.globalAlpha = alpha * (1 - open);
            ctx.drawImage(layer, box.x, box.y, box.w, box.h);
            ctx.globalAlpha = 1;
        },
    };
}
