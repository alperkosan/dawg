import { getPlate, BONE, INK } from './plates';

/**
 * What an effect does to a sound, as a picture: solid is what comes out, faint is what went in.
 * 32 x 32, two weights, no letters except the half of Halftime.
 */
const bar = (x, h, y = 26, w = 3, o = 1) => <rect key={`${x}-${y}-${h}-${o}`} x={x} y={y - h} width={w} height={h} rx="1" opacity={o} />;
const line = (d, w = 2.4, o = 1) => <path key={d} d={d} fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" opacity={o} />;
const FAINT = 0.38;

const DRAWINGS = {
  // One hit stands out and comes down to the others
  Compressor: <>{bar(4, 14, 27, 4)}{bar(11, 24, 27, 4, FAINT)}{bar(11, 15, 27, 4)}{bar(18, 12, 27, 4)}{bar(25, 14, 27, 4)}</>,
  // The water steps back where the rock stands, and returns
  MakeRoom: <><path d="M11 27V9c0-3.500 2-5 3.500-5S18 6 19 10l3.500 17z" opacity={FAINT} />{line('M2 13h5c2.500 0 3 9.500 6 9.500 5 0 6-9.500 12-9.500h5', 3)}</>,
  // Nothing passes the ceiling
  Limiter: <>{line('M4 9h24', 3)}{bar(5, 9)}{bar(11, 15)}{bar(17, 15)}{bar(23, 11)}</>,
  // The hiss between two vowels comes down
  DeEsser: <>{line('M3 20c2-6 5-6 7 0M22 20c2-6 5-6 7 0', 2.8)}{line('M12 20l1-14 1.500 14L16 4l1.500 16L19 6l1 14', 1.8, FAINT)}{line('M12.500 20l1.200-5 1.200 5 1.200-5 1.200 5 1.200-5 1.200 5', 2)}</>,
  // Two leaves, and what comes through between them
  Gate: <>{bar(5, 9, 11, 5)}{bar(5, 9, 30, 5)}{bar(22, 9, 11, 5)}{bar(22, 9, 30, 5)}{line('M2 16h28', 3)}</>,
  // Three parts, each pressed by its own line
  Multiband: <>{bar(4, 22, 27, 6, FAINT)}{bar(13, 17, 27, 6, FAINT)}{bar(22, 21, 27, 6, FAINT)}{bar(4, 11, 27, 6)}{bar(13, 14, 27, 6)}{bar(22, 8, 27, 6)}</>,
  // A box with a switch for the foot, on its cable
  Pedalboard: <>{line('M2 21h5M25 21h5', 2.4, FAINT)}{line('M9 4h14v24H9z', 2.4)}<circle cx="16" cy="21.500" r="3" />{line('M13 11.500l1.500-3M18.500 11.500l1.500-3', 2)}</>,
  // The first instant of a hit
  TransientDesigner: <>{line('M4 26l4-21 3 13 4 3 5 2.500 8 2.500', 2.6)}</>,
  // Everything grows
  Maximizer: <>{bar(4, 6, 26, 4, FAINT)}{bar(10, 9, 26, 4, FAINT)}{bar(17, 15, 26, 4)}{bar(24, 21, 26, 4)}</>,
  // Away from the middle, both ways
  Imager: <>{line('M16 7v18', 2.4, FAINT)}{line('M12 16H4m4-4.500L3.500 16 8 20.500M20 16h8m-4-4.500l4.500 4.500-4.500 4.500')}</>,
  // Pressed from above, lifted from below
  OTT: <>{line('M4 16h24', 3)}{line('M16 3v7m-3.500-3L16 10.500 19.500 7M16 29v-7m-3.500 3l3.500-3.500 3.500 3.500')}</>,
  MultiBandEQ: <>{line('M3 20h4c3 0 3-11 6.500-11S17 23 20 23s3-6 9-6')}<circle cx="13.500" cy="9" r="3" /><circle cx="20" cy="23" r="3" /></>,
  // The top is cut, and the cut moves
  TidalFilter: <>{line('M3 11h7c4 0 5 2 7 14', 2.4, FAINT)}{line('M3 11h14c5 0 6 2 8 14')}{line('M20 5h7m-2.500-2.500L27 5l-2.500 2.500', 2)}</>,
  BassEnhancer808: <>{line('M3 14c3.500-13 9.500-13 13 0s9.500 13 13 0', 4)}</>,
  Saturator: <path d="M16.500 3c1 5 7.500 7.500 7.500 15a8 8 0 0 1-16 0c0-3.500 1.800-5.500 3-7.500.6 1.800 1.300 2.700 2.500 3.300C13 10 14 6 16.500 3zm-.3 14c-1.700 1.700-2.700 3-2.700 4.700a2.700 2.700 0 0 0 5.400 0c0-1.700-1.200-3-2.700-4.700z" fillRule="evenodd" />,
  // The tips are gone
  Clipper: <>{line('M8 10l2-4 2 4M20 10l2-4 2 4', 2, FAINT)}{line('M3 24L8 10.500h4L17 24l3.500-13.500h4L29 24', 2.6)}</>,
  ArcadeCrusher: <>{line('M3 20h4v-6h4V8h5v6h3v8h4v-5h3v3h3', 2.8)}</>,
  Vinyl: <><path d="M16 3a13 13 0 1 0 0 26 13 13 0 0 0 0-26zm0 10.500a2.500 2.500 0 1 1 0 5 2.500 2.500 0 0 1 0-5z" fillRule="evenodd" opacity=".95" /><path d="M16 7.500a8.500 8.500 0 0 1 8.500 8.500M7.500 16a8.500 8.500 0 0 0 8.500 8.500" fill="none" stroke="var(--tile)" strokeWidth="1.600" /></>,
  // A lit window behind mist, one bar wiped clear
  Bugu: <><path d="M6 4h20v24H6z" fill="none" stroke="currentColor" strokeWidth="2.400" strokeLinejoin="round" /><circle cx="12" cy="12" r="2.600" opacity={FAINT} /><circle cx="12" cy="20" r="2.600" opacity={FAINT} /><path d="M17.500 7.500c1.500-.8 4.500-.8 5.500 0v14.500c-1.200 1.600-1.800.2-2.600 1.900-.7-1.500-1.800-.5-2.900-1.900z" /></>,
  // A sound in a room
  ModernReverb: <><circle cx="7" cy="16" r="3.500" />{line('M13 9.500a9 9 0 0 1 0 13')}{line('M18 6a14 14 0 0 1 0 20', 2.4, 0.65)}{line('M23 3a19 19 0 0 1 0 26', 2.4, FAINT)}</>,
  // The same hit again and again
  ModernDelay: <>{bar(3, 21, 27, 4)}{bar(11, 15, 27, 4, 0.75)}{bar(19, 10, 27, 4, 0.52)}{bar(26, 6, 27, 3, FAINT)}</>,
  StardustChorus: <>{line('M3 16c4-9 8-9 13 0s9 9 13 0', 2.6)}{line('M3 11c4-9 8-9 13 0s9 9 13 0', 2, FAINT)}{line('M3 21c4-9 8-9 13 0s9 9 13 0', 2, FAINT)}</>,
  VortexPhaser: <>{line('M16 16c0-2.500 4-2.500 4 .8 0 4.200-8.500 4.500-8.500-1.300C11.500 8 24.500 8 24.500 17c0 10-18 10.500-18-1C6.500 9 11 4.500 17 4')}</>,
  // Round the head, left to right
  OrbitPanner: <>{line('M5 20c0-13 22-13 22 0', 2.2)}{line('M23.500 17.500l3.500 3.500 2.500-4.300', 2.2)}<circle cx="5" cy="22" r="3.500" /><circle cx="16" cy="25" r="2.200" opacity={FAINT} /></>,
  HalfTime: <><text x="16" y="24" textAnchor="middle" fontSize="24" fontWeight="800" fontFamily="inherit">½</text></>,
  // Open, shut, open, stutter
  Scratcher: <><circle cx="13" cy="14" r="9" fill="none" stroke="currentColor" strokeWidth="3" /><circle cx="13" cy="14" r="2" /><path d="M25 4h4v12l-7 7-3-3 6-6zM4 26h23v2H4zM10 24h5v6h-5z" /></>,
  RhythmFX: <>{bar(3, 18, 25, 6)}{bar(12, 18, 25, 3, FAINT)}{bar(17, 18, 25, 3)}{bar(22, 18, 25, 2)}{bar(26, 18, 25, 2)}</>,
  // How much of every height there is
  Spectrum: <>{line('M3 27h26', 2, FAINT)}{line('M3 22c2 0 2.500-13 5-13s2 9 4.500 9 2-12 4-12 2.500 15 4.500 15 2.500-5 4-5 2 6 4 6')}</>,
  // The same, one moment after another
  Spectrogram: <>{[[4, 20, 6], [4, 9, 3], [10, 19, 6], [10, 11, 3], [16, 14, 7], [16, 25, 3], [22, 12, 6], [22, 22, 5]].map(([x, y, h]) => <rect key={`${x}${y}`} x={x} y={y} width="5" height={h} rx="1" />)}{bar(4, 22, 28, 23, 0.16)}</>,
  // A level between its marks
  Loudness: <>{line('M6 25a13 13 0 1 1 20 0', 2.4, FAINT)}{line('M16 19L23 9.500', 3)}<circle cx="16" cy="19.500" r="2.800" /></>,
  // Left against right
  StereoField: <>{line('M16 3l13 13-13 13L3 16z', 2, FAINT)}<ellipse cx="16" cy="16" rx="4" ry="9" /></>,
  // The wave itself
  Scope: <>{line('M3 5v22h26', 2, FAINT)}{line('M6 16c2.500-12 5-12 7 0s4.500 12 7 0 4-8 6-4')}</>,
  PitchShifter: <><ellipse cx="9" cy="23" rx="4.500" ry="3.500" />{line('M13 23V6.500')}{line('M22 27V5m-4 4.500L22 5l4 4.500M18 22.500l4 4.500 4-4.500', 2.2)}</>,
};

export function EffectIcon({ type, size = 36 }) {
  const { paint, dark } = getPlate(type);
  return (
    <svg
      className="effect-icon" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false"
      style={{ background: paint, color: dark ? BONE : INK, '--tile': paint, padding: Math.round(size / 9), borderRadius: Math.round(size / 6), flex: 'none', boxSizing: 'border-box' }}
      fill="currentColor"
    >
      {DRAWINGS[type]}
    </svg>
  );
}
