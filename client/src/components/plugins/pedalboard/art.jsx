/** What is printed on every pedal: a picture of what it does to a sound. 120 x 56, drawn with the pedal's own ink. */
const range = (n) => Array.from({ length: n }, (_, i) => i);
const path = (d, w = 2.5, o = 1) => <path key={d} d={d} fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" opacity={o} />;
const sine = (x0, x1, y, high, long, shift = 0) => `M${range(41).map((i) => { const x = x0 + (x1 - x0) * i / 40; return `${x.toFixed(1)} ${(y - high * Math.sin((x - x0 + shift) / long * Math.PI * 2)).toFixed(1)}`; }).join('L')}`;

export const ART = {
  // Two doors, and what gets through
  gate: <><path d="M0 4h38v48H0zM82 4h38v48H82z" fill="currentColor" className="pb-doors" />{path('M50 28h4l3-14 5 30 4-22 2 6h4', 2.5)}</>,
  // Every peak pressed to one height
  comp: <>{range(13).map((i) => { const h = [9, 15, 24, 18, 30, 26, 38, 22, 33, 17, 25, 12, 8][i]; return <g key={i}><rect x={i * 9.2 + 1} y={28 - h / 2 - 4} width="5" height={h + 8} opacity=".28" /><rect x={i * 9.2 + 1} y="17" width="5" height="22" /></g>; })}</>,
  // A sun that is about to be too much
  drive: <><path d="M32 50a28 28 0 0 1 56 0z" fill="currentColor" />{range(9).map((i) => { const a = Math.PI * (i + 0.5) / 9, x = Math.cos(a), y = Math.sin(a); return path(`M${(60 - x * 34).toFixed(1)} ${(50 - y * 34).toFixed(1)}L${(60 - x * (i % 2 ? 44 : 49)).toFixed(1)} ${(50 - y * (i % 2 ? 44 : 49)).toFixed(1)}`, 3.5); })}</>,
  // Torn along the edge
  dist: <path d="M0 34L10 12l8 20L30 4l7 30 11-22 6 18L66 2l8 32 10-20 7 18 12-26 6 26 11-14v34H0z" fill="currentColor" />,
  // A record of something that melted
  fuzz: <>{range(5).map((i) => { const r = 6 + i * 9.5; return path(`M${range(37).map((k) => { const a = k / 36 * Math.PI * 2, q = r * (1 + 0.11 * Math.sin(a * 5 + i * 1.1)); return `${(60 + Math.cos(a) * q * 1.22).toFixed(1)} ${(28 + Math.sin(a) * q * 0.62).toFixed(1)}`; }).join('L')}z`, 4.2); })}</>,
  // The same wave, three times, never in the same place
  chorus: <>{path(sine(2, 118, 28, 17, 58, -9), 3, 0.35)}{path(sine(2, 118, 28, 17, 58, 9), 3, 0.35)}{path(sine(2, 118, 28, 17, 58), 3.5)}</>,
  // Two fields of rings that slide over each other
  phaser: <>{range(7).map((i) => <g key={i} fill="none" stroke="currentColor" strokeWidth="2.6"><circle cx="38" cy="58" r={8 + i * 8.5} /><circle className="pb-slide" cx="82" cy="58" r={8 + i * 8.5} /></g>)}</>,
  // Louder, softer, louder
  trem: <>{range(16).map((i) => { const h = 8 + 44 * (0.5 + 0.5 * Math.cos(i / 15 * Math.PI * 4)); return <rect key={i} x={i * 7.5 + 1} y={28 - h / 2} width="4" height={h} rx="2" />; })}</>,
  // One hit, and every answer is further away
  delay: <>{range(6).map((i) => <circle key={i} cx={17 + i * 18.5} cy="28" r={15 - i * 2.2} opacity={1 - i * 0.16} />)}</>,
  // The spring in the tank
  reverb: <>{range(11).map((i) => <ellipse key={i} cx={18 + i * 8.4} cy="28" rx="7" ry="19" fill="none" stroke="currentColor" strokeWidth="2.6" transform={`rotate(14 ${18 + i * 8.4} 28)`} />)}{path('M0 28h9M111 28h9', 2.6)}</>,
};
