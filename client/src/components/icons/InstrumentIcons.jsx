/**
 * What is on the channel, seen from very close: one telling part of the instrument fills a tile in the
 * channel's colour. Three inks only: the tile, bone (.b) and black (.k). Drawn on a 48 grid for 16 px and up.
 */
import { instrumentKind } from '@/config/instrumentNames';
import './BrandIcons.css';

const Key = ({ x }) => <path className="k" d={`M${x} 0h13v29h-13zM${x + 5.6} 29h1.8v19h-1.8z`} />;

const DRAWINGS = {
  // A quarter of the head, with the patch the beater hits
  kick: (<>
    <circle className="k" cx="48" cy="48" r="43" /><circle className="b" cx="48" cy="48" r="35.500" /><circle className="t" cx="48" cy="48" r="14" />
  </>),
  // Two sticks on the head
  snare: (<>
    <circle className="k" cx="24" cy="38" r="27" /><circle className="b" cx="24" cy="38" r="21.500" />
    <path className="ks" strokeWidth="5.500" d="M4-4l17 34M44-4L27 30" />
  </>),
  // One stick laid across the edge
  rim: (<>
    <circle className="k" cx="0" cy="48" r="38" /><circle className="b" cx="0" cy="48" r="30.500" />
    <path className="ks" strokeWidth="11" d="M9 35L52-2" /><path className="bs" strokeWidth="5.500" d="M10 34L52-2" />
  </>),
  clap: (<>
    <path className="bs" strokeWidth="6.500" d="M14.500 28V13M22 28V8M29.500 28V10M37 28V17M14 40L5.500 29" />
    <path className="b" d="M11.250 26h29v12c0 6-3 10-6 12H18c-4-2-6.750-6-6.750-11z" />
    <path className="ks" strokeWidth="1.600" d="M18.250 14v13M25.750 11v16M33.250 14v13" />
  </>),
  // Closed: the two cymbals touch
  hat: (<>
    <path className="k" d="M22 0h4v48h-4z" />
    <path className="b" d="M-2 23.200C10 20.500 16 17 18 13h12c2 4 8 7.500 20 10.200zM-2 26.200h52C38 29 32 32 30 36H18c-2-4-8-7-20-9.800z" />
    <path className="k" d="M-2 23.200h52v3H-2z" />
  </>),
  // Open: air between them
  'open-hat': (<>
    <path className="k" d="M22 0h4v48h-4z" />
    <path className="b" d="M-2 17.200C10 14.500 16 11 18 7h12c2 4 8 7.500 20 10.200zM-2 32.800h52C38 35.600 32 38.600 30 42.600H18c-2-4-8-7-20-9.800z" />
    <path className="k" d="M-2 17.200h52v3.400H-2zM-2 29.400h52v3.400H-2z" />
  </>),
  cymbal: (<>
    <path className="ks" strokeWidth="4" d="M24 20v32" />
    <g transform="rotate(-20 24 21)">
      <ellipse className="k" cx="24" cy="23.500" rx="27" ry="7" /><ellipse className="b" cx="24" cy="20.500" rx="27" ry="7" />
      <path className="k" d="M18 19.500c.7-3.700 3-5.300 6-5.300s5.300 1.600 6 5.300c-3 1.500-9 1.500-12 0z" />
    </g>
  </>),
  drum: (<>
    <path className="k" d="M3 15h42v40H3z" />
    <path className="t" d="M7 18h34v40H7z" />
    <path className="bs" strokeWidth="3.500" d="M14 29v19M24 31v19M34 29v19" />
    <ellipse className="k" cx="24" cy="15" rx="23" ry="11" /><ellipse className="b" cx="24" cy="14" rx="18.500" ry="7.500" />
  </>),
  // A bass speaker
  sub: (<>
    <circle className="k" cx="24" cy="24" r="21" /><circle className="b" cx="24" cy="24" r="16.500" />
    <circle className="k" cx="24" cy="24" r="10.500" /><circle className="t" cx="24" cy="24" r="6" />
  </>),
  piano: (<><path className="b" d="M0 7h48v41H0z" /><Key x={9} /><Key x={29} /><path className="t" d="M0 0h48v7H0z" /></>),
  // Knobs above the keys
  keys: (<>
    <path className="b" d="M0 20h48v28H0z" /><path className="k" d="M8.500 20h11v15h-11zM28.500 20h11v15h-11zM13.100 35h1.800v13h-1.800zM33.100 35h1.800v13h-1.800z" />
    <circle className="b" cx="12" cy="10" r="5" /><path className="k" d="M24 8h17v4H24z" />
  </>),
  // Pipes
  organ: (<>
    <path className="b" d="M4 48V21l4.250-5 4.250 5v27zM15 48V11l4.250-5 4.250 5v37zM26 48V5l4.250-5 4.250 5v43zM37 48V15l4.250-5 4.250 5v33z" />
    <path className="k" d="M5.500 36h5.500l-2.750-5zM16.500 36H22l-2.750-5zM27.500 36H33l-2.750-5zM38.500 36H44l-2.750-5z" />
  </>),
  // Strings over the sound hole
  guitar: (<>
    <circle className="b" cx="24" cy="24" r="18" /><circle className="k" cx="24" cy="24" r="14.200" />
    <path className="bs" strokeWidth="1.900" d="M15-2v52M21-2v52M27-2v52M33-2v52" />
  </>),
  // The f-holes of a violin, strings between them
  strings: (<>
    <path className="ks" strokeWidth="4" d="M13 10C4 9 6 20 9 25s2 14-5 13M35 10c9-1 7 10 4 15s-2 14 5 13" />
    <circle className="k" cx="13" cy="12" r="3.600" /><circle className="k" cx="4.500" cy="36" r="3.600" /><circle className="k" cx="35" cy="12" r="3.600" /><circle className="k" cx="43.500" cy="36" r="3.600" />
    <path className="bs" strokeWidth="2.200" d="M19.500-2v52M24-2v52M28.500-2v52" />
  </>),
  bell: (<>
    <circle className="k" cx="24" cy="39" r="6.500" />
    <path className="b" d="M24 3c10 0 14 8 14 17 0 8 2 11 6 15v4H4v-4c4-4 6-7 6-15C10 11 14 3 24 3z" />
    <path className="k" d="M6.500 31.500h35l2 2.500h-39z" />
  </>),
  // Metal tongues over the hole
  kalimba: (<>
    <circle className="k" cx="24" cy="37" r="9" />
    <path className="bs" strokeWidth="5" d="M7-2v24M15.500-2v31M24-2v38M32.500-2v31M41-2v24" />
    <path className="k" d="M0 8h48v5H0z" />
  </>),
  mallet: (<>
    <path className="b" d="M2 22h9.500v28H2zM13.500 22H23v28h-9.500zM25 22h9.500v28H25zM36.500 22H46v28h-9.500z" /><path className="k" d="M0 29h48v2.600H0z" />
    <path className="ks" strokeWidth="4" d="M20 13L52 0" /><circle className="k" cx="18" cy="13.500" r="8.500" />
  </>),
  harp: (<>
    <path className="ks" strokeWidth="2.200" d="M15 9v27M21 11v18M27 11v12" />
    <path className="bs" strokeWidth="6" d="M8 43V8c8-3 12 4 19 4 6 0 8-4 14-4L8 43" />
  </>),
  // The flare of a horn
  // A piece of the tube: the mouth plate and two keys
  flute: (<g transform="rotate(-28 24 24)">
    <path className="b" d="M-8 17h64v14H-8z" /><path className="k" d="M13 17h2.600v14H13z" />
    <ellipse className="k" cx="4" cy="24" rx="5" ry="3.200" />
    <circle className="k" cx="26" cy="24" r="5" /><circle className="t" cx="26" cy="24" r="2.200" /><circle className="k" cx="40" cy="24" r="5" /><circle className="t" cx="40" cy="24" r="2.200" />
  </g>),
  brass: (<>
    <path className="b" d="M-2 18h11c14 0 21-5 26-19v50c-5-14-12-19-26-19H-2z" />
    <ellipse className="k" cx="36" cy="24" rx="9.500" ry="24" /><ellipse className="t" cx="37.500" cy="24" rx="5" ry="17" />
    <path className="k" d="M4 18h3.500v12H4zM11 18h3.500v12H11z" />
  </>),
  voice: (<>
    <path className="k" d="M14 31h20l-3 20H17z" />
    <circle className="b" cx="24" cy="17" r="15.500" />
    <path className="ks" strokeWidth="1.900" d="M14 7l20 20M9.500 13.500L27.500 31.500M20.500 2.500l18 18M34 7L14 27M27.500 2.500l-18 18M38.500 13.500L20.500 31.500" />
    <path className="b" d="M10 28h28v6H10z" />
  </>),
  // A knob, pointer up
  synth: (<>
    <path className="bs" strokeWidth="4" d="M7.500 38.500l2.800-2.500M2.500 24h3.700M9 9l2.600 2.600M39 9l-2.600 2.600M45.500 24h-3.700M40.500 38.500L37.700 36" />
    <circle className="k" cx="24" cy="26" r="15" /><path className="bs" strokeWidth="5" d="M24 25V15" />
  </>),
  // Saw wave
  lead: (<>
    <path className="k" d="M-4 41L14 17v24zM14 41l18-24v24zM32 41l18-24v24z" />
    <path className="bj" strokeWidth="5.500" d="M-4 35L14 11v24l18-24v24l18-24" />
  </>),
  pluck: (<>
    <path className="ks" strokeWidth="3" d="M9-2v52M19-2v52M29-2v52M39-2v52" />
    <path className="b" transform="rotate(14 24 24)" d="M9 8.500c8-3.800 22-3.800 30 0 3.800 1.800 4.800 5 3.300 8.800C38.500 27 33.500 35.500 27.500 41.500c-2.300 2.300-4.700 2.300-7 0C14.500 35.500 9.500 27 5.700 17.300 4.200 13.500 5.200 10.300 9 8.500z" />
  </>),
  // Slow waves under a low sun
  pad: (<>
    <circle className="b" cx="24" cy="21" r="14" />
    <path className="k" d="M-2 27c9-6 17-6 26 0s17 6 26 0v23H-2z" /><path className="b" d="M-2 36c9-6 17-6 26 0s17 6 26 0v5c-9 6-17 6-26 0s-17-6-26 0z" />
  </>),
  fx: (<>
    <path className="k" transform="translate(3 2.500)" d="M28-2L8 27h12l-5 23 24-31H26z" />
    <path className="b" d="M28-2L8 27h12l-5 23 24-31H26z" />
  </>),
  // Pads, one of them pressed
  sampler: (<>
    <path className="b" d="M7 5h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM27 5h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H27a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM7 25h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V27a2 2 0 0 1 2-2z" transform="translate(-.500 -.500)" />
    <path className="k" d="M27 25h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H27a2 2 0 0 1-2-2V27a2 2 0 0 1 2-2z" />
  </>),
  wave: <path className="bs" strokeWidth="4.600" d="M7 21v6M15.500 14v20M24 7v34M32.500 16v16M41 20.500v7" />,
};

export const INSTRUMENT_ICONS = Object.keys(DRAWINGS);

/**
 * @param kind  a drawing by name; or
 * @param of    an instrument / preset / file: the drawing is chosen from its name and type
 * @param color the channel's colour; without one the tile is a quiet grey
 */
export function InstrumentIcon({ kind, of, color, size = 20, className = '' }) {
  const name = kind || instrumentKind(of);
  return (
    <svg className={`dawg-icon inst-icon ${className}`} width={size} height={size} viewBox="0 0 48 48"
      style={color ? { '--tone': color } : undefined} aria-hidden="true">
      <path className="t" d="M0 0h48v48H0z" />
      {DRAWINGS[name] || DRAWINGS.synth}
    </svg>
  );
}
