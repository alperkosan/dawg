/**
 * DAWG buttons and panels: solid silhouettes on a 48 grid, one ink. Holes are see-through, so they sit on any
 * background. What only supports the shape is dim; one part turns red while the panel is open.
 * What is on a channel is drawn in InstrumentIcons.
 */
import './BrandIcons.css';

const LOW = 0.45;

const DRAWINGS = {
  // Clips on a timeline
  arrangement: (<>
    <path d="M6 7h13a2 2 0 0 1 2 2v5.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-5.5a2 2 0 0 1 2-2zM26 32h16a2 2 0 0 1 2 2v5.5a2 2 0 0 1-2 2h-16a2 2 0 0 1-2-2v-5.5a2 2 0 0 1 2-2z" />
    <path opacity={LOW} d="M26 7h16a2 2 0 0 1 2 2v5.5a2 2 0 0 1-2 2h-16a2 2 0 0 1-2-2v-5.5a2 2 0 0 1 2-2zM6 32h13a2 2 0 0 1 2 2v5.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-5.5a2 2 0 0 1 2-2z" />
    <path className="dawg-icon__eye" d="M13 19.5h22a2 2 0 0 1 2 2v5.5a2 2 0 0 1-2 2h-22a2 2 0 0 1-2-2v-5.5a2 2 0 0 1 2-2z" />
  </>),
  // Steps
  'channel-rack': (<>
    <path d="M6 6h4.5a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-4.5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2zM37.5 6h4.5a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-4.5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2zM16.5 19.5h4.5a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-4.5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2zM6 33h4.5a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-4.5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2zM16.5 33h4.5a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-4.5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2zM37.5 33h4.5a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-4.5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2z" />
    <path opacity={LOW} d="M16.5 6h4.5a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-4.5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2zM27 6h4.5a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-4.5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2zM6 19.5h4.5a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-4.5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2zM37.5 19.5h4.5a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-4.5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2zM27 33h4.5a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-4.5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2z" />
    <path className="dawg-icon__eye" d="M27 19.5h4.5a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-4.5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2z" />
  </>),
  // Three faders
  mixer: (<>
    <path opacity={LOW} d="M8.200 4h3.600v17H8.200zM8.200 35.500h3.600V44H8.200zM22.200 4h3.600v4.500h-3.600zM22.200 23h3.600v21h-3.600zM36.200 4h3.600v21h-3.600zM36.200 39.500h3.600V44h-3.600z" />
    <path fillRule="evenodd" d="M5.5 22.5h9a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-7.5a2 2 0 0 1 2-2zM3.500 27.400h13v1.700h-13zM33.5 26.5h9a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-7.5a2 2 0 0 1 2-2zM31.500 31.400h13v1.700h-13z" />
    <path fillRule="evenodd" className="dawg-icon__eye" d="M19.5 10h9a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-7.5a2 2 0 0 1 2-2zM17.500 14.900h13v1.700h-13z" />
  </>),
  // Keys
  'piano-roll': (<>
    <path d="M6 7h6v21h4.500v13H6a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2zM36 7h6a2 2 0 0 1 2 2v30a2 2 0 0 1-2 2H31.500V28H36z" />
    <path className="dawg-icon__eye" d="M20.500 7h7v21h1.500v13H19V28h1.500z" />
  </>),
  // Record half out of its sleeve
  library: (<>
    <path fillRule="evenodd" opacity={LOW} d="M29 8.500a15.500 15.500 0 0 1 0 31zM29 19v10a5 5 0 0 0 0-10z" />
    <path d="M6 6h18a2 2 0 0 1 2 2v32a2 2 0 0 1-2 2h-18a2 2 0 0 1-2-2v-32a2 2 0 0 1 2-2z" />
    <path className="dawg-icon__eye" d="M29 20.500a3.500 3.500 0 0 1 0 7z" />
  </>),
  // A crate of files
  crate: (<>
    <path opacity={LOW} d="M4 11a2.500 2.500 0 0 1 2.500-2.500h11L22 13h19.500A2.500 2.500 0 0 1 44 15.500V18H4z" />
    <path d="M6.5 20.5h35a2.5 2.5 0 0 1 2.5 2.5v15a2.5 2.5 0 0 1-2.5 2.5h-35a2.5 2.5 0 0 1-2.5-2.5v-15a2.5 2.5 0 0 1 2.5-2.5z" />
  </>),
  // Mixtape
  'media-panel': (<>
    <path fillRule="evenodd" d="M6 8h36a3 3 0 0 1 3 3v26a3 3 0 0 1-3 3h-36a3 3 0 0 1-3-3v-26a3 3 0 0 1 3-3zM10 21a5 5 0 1 0 10 0a5 5 0 1 0-10 0zM28 21a5 5 0 1 0 10 0a5 5 0 1 0-10 0zM14 40l2.500-7h15L34 40z" />
    <path className="dawg-icon__eye" d="M30.6 21a2.4 2.4 0 1 0 4.8 0a2.4 2.4 0 1 0-4.8 0z" />
    <path d="M12.6 21a2.4 2.4 0 1 0 4.8 0a2.4 2.4 0 1 0-4.8 0z" />
  </>),
  // Computer keyboard
  keybindings: (<>
    <path fillRule="evenodd" d="M6 10h36a3 3 0 0 1 3 3v22a3 3 0 0 1-3 3h-36a3 3 0 0 1-3-3v-22a3 3 0 0 1 3-3zM9.3 16h3.4a0.8 0.8 0 0 1 0.8 0.8v2.9a0.8 0.8 0 0 1-0.8 0.8h-3.4a0.8 0.8 0 0 1-0.8-0.8v-2.9a0.8 0.8 0 0 1 0.8-0.8zM17.8 16h3.4a0.8 0.8 0 0 1 0.8 0.8v2.9a0.8 0.8 0 0 1-0.8 0.8h-3.4a0.8 0.8 0 0 1-0.8-0.8v-2.9a0.8 0.8 0 0 1 0.8-0.8zM26.3 16h3.4a0.8 0.8 0 0 1 0.8 0.8v2.9a0.8 0.8 0 0 1-0.8 0.8h-3.4a0.8 0.8 0 0 1-0.8-0.8v-2.9a0.8 0.8 0 0 1 0.8-0.8zM35.3 16h3.4a0.8 0.8 0 0 1 0.8 0.8v2.9a0.8 0.8 0 0 1-0.8 0.8h-3.4a0.8 0.8 0 0 1-0.8-0.8v-2.9a0.8 0.8 0 0 1 0.8-0.8zM9.3 24h3.4a0.8 0.8 0 0 1 0.8 0.8v2.9a0.8 0.8 0 0 1-0.8 0.8h-3.4a0.8 0.8 0 0 1-0.8-0.8v-2.9a0.8 0.8 0 0 1 0.8-0.8zM35.3 24h3.4a0.8 0.8 0 0 1 0.8 0.8v2.9a0.8 0.8 0 0 1-0.8 0.8h-3.4a0.8 0.8 0 0 1-0.8-0.8v-2.9a0.8 0.8 0 0 1 0.8-0.8zM17.8 24h12.4a0.8 0.8 0 0 1 0.8 0.8v2.9a0.8 0.8 0 0 1-0.8 0.8h-12.4a0.8 0.8 0 0 1-0.8-0.8v-2.9a0.8 0.8 0 0 1 0.8-0.8zM13.8 31.5h20.4a0.8 0.8 0 0 1 0.8 0.8v0.9a0.8 0.8 0 0 1-0.8 0.8h-20.4a0.8 0.8 0 0 1-0.8-0.8v-0.9a0.8 0.8 0 0 1 0.8-0.8z" />
    <path className="dawg-icon__eye is-cut" d="M17.8 24h12.4a0.8 0.8 0 0 1 0.8 0.8v2.9a0.8 0.8 0 0 1-0.8 0.8h-12.4a0.8 0.8 0 0 1-0.8-0.8v-2.9a0.8 0.8 0 0 1 0.8-0.8z" />
  </>),
  // A dial with its scale
  presets: (<>
    <path opacity={LOW} d="M5.500 35.500l4-2.300 1.700 3-4 2.300zM2.500 21.500h4.600V25H2.500zM8.500 8.500L12 12l-2.500 2.500L6 11zM22.200 2.500h3.600V7h-3.600zM39.500 8.500L42 11l-3.500 3.500L36 12zM40.900 21.500h4.600V25h-4.600zM42.500 35.500l-1.700 3-4-2.300 1.700-3z" />
    <path fillRule="evenodd" d="M9 27a15 15 0 1 0 30 0a15 15 0 1 0-30 0zM22.9 14.5h2.2a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-2.2a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1z" />
    <path className="dawg-icon__eye is-cut" d="M22.9 14.5h2.2a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-2.2a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1z" />
  </>),
  // Painter's palette
  'theme-editor': (<>
    <path fillRule="evenodd" d="M24 5c11.500 0 20 7.500 20 17 0 6-4.500 9.500-10 9.500h-4c-3 0-4 2.500-2.500 5 1.700 3 .5 6.500-3.500 6.500C12.500 43 4 34.500 4 24S12.500 5 24 5zM10.6 25a3.4 3.4 0 1 0 6.8 0a3.4 3.4 0 1 0-6.8 0zM15.1 15a3.4 3.4 0 1 0 6.8 0a3.4 3.4 0 1 0-6.8 0zM26.1 13.5a3.4 3.4 0 1 0 6.8 0a3.4 3.4 0 1 0-6.8 0zM33.1 21a3.4 3.4 0 1 0 6.8 0a3.4 3.4 0 1 0-6.8 0z" />
    <path className="dawg-icon__eye is-cut" d="M26.1 13.5a3.4 3.4 0 1 0 6.8 0a3.4 3.4 0 1 0-6.8 0z" />
  </>),
  // Gear
  settings: (<>
    <path fillRule="evenodd" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" d="M19.6 9.7L20.0 3.4L28.0 3.4L28.4 9.7L31.0 10.7L35.8 6.6L41.4 12.2L37.3 17.0L38.3 19.6L44.6 20.0L44.6 28.0L38.3 28.4L37.3 31.0L41.4 35.8L35.8 41.4L31.0 37.3L28.4 38.3L28.0 44.6L20.0 44.6L19.6 38.3L17.0 37.3L12.2 41.4L6.6 35.8L10.7 31.0L9.7 28.4L3.4 28.0L3.4 20.0L9.7 19.6L10.7 17.0L6.6 12.2L12.2 6.6L17.0 10.7zM17.5 24a6.5 6.5 0 1 0 13.0 0a6.5 6.5 0 1 0-13.0 0z" />
    <path className="dawg-icon__eye is-cut" d="M18.5 24a5.5 5.5 0 1 0 11.0 0a5.5 5.5 0 1 0-11.0 0z" />
  </>),
  // Waveform with the edit cursor
  'sample-editor': (<>
    <path d="M5.5 19h0a2.5 2.5 0 0 1 2.5 2.5v5a2.5 2.5 0 0 1-2.5 2.5h-0a2.5 2.5 0 0 1-2.5-2.5v-5a2.5 2.5 0 0 1 2.5-2.5zM13.5 12h0a2.5 2.5 0 0 1 2.5 2.5v19a2.5 2.5 0 0 1-2.5 2.5h-0a2.5 2.5 0 0 1-2.5-2.5v-19a2.5 2.5 0 0 1 2.5-2.5zM21.5 17h0a2.5 2.5 0 0 1 2.5 2.5v9a2.5 2.5 0 0 1-2.5 2.5h-0a2.5 2.5 0 0 1-2.5-2.5v-9a2.5 2.5 0 0 1 2.5-2.5z" />
    <path opacity={LOW} d="M37.5 14h0a2.5 2.5 0 0 1 2.5 2.5v15a2.5 2.5 0 0 1-2.5 2.5h-0a2.5 2.5 0 0 1-2.5-2.5v-15a2.5 2.5 0 0 1 2.5-2.5zM45 20h0a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-0a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2z" />
    <path className="dawg-icon__eye" d="M29.4 4h0.2a2 2 0 0 1 2 2v36a2 2 0 0 1-2 2h-0.2a2 2 0 0 1-2-2v-36a2 2 0 0 1 2-2z" />
  </>),
  // Synth: knobs above the keys
  instrument: (<>
    <path fillRule="evenodd" d="M6 6h36a2 2 0 0 1 2 2v12H4V8a2 2 0 0 1 2-2zM9.1 13a3.4 3.4 0 1 0 6.8 0a3.4 3.4 0 1 0-6.8 0zM23 11h14a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1h-14a1 1 0 0 1-1-1v-2a1 1 0 0 1 1-1z" />
    <path className="dawg-icon__eye is-cut" d="M9.1 13a3.4 3.4 0 1 0 6.8 0a3.4 3.4 0 1 0-6.8 0z" />
    <path d="M4 22.500h8V33h4v9H6a2 2 0 0 1-2-2zM18 33h2V22.500h8V33h2v9H18zM36 22.500h8V40a2 2 0 0 1-2 2H32v-9h4z" />
  </>),
  // The dog from the emblem
  'co-producer': (<g transform="scale(2.400)">
    <path d="M.4 9.2H2v3.4H.4zM3 6.7h1.6v8.4H3z" opacity={LOW} />
    <path fillRule="evenodd" d="M5.8 18.2V2.4l3.8 4.1 2.1-2.7v3.7l7.9 3.9-1.7 2.9h-5.1l-3.4 3.9zM10 8.6l1 2.5 3.4-1.1z" />
    <path className="dawg-icon__eye is-cut" d="M10 8.6l4.4 1.4-3.4 1.1z" />
  </g>),

  // Transport and actions: nothing turns red, they do something and are done
  play: (<>
    <path stroke="currentColor" strokeWidth="5" strokeLinejoin="round" d="M12 9.500v29L38 24z" />
  </>),
  pause: (<>
    <path d="M11 7h7a2 2 0 0 1 2 2v30a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-30a2 2 0 0 1 2-2zM30 7h7a2 2 0 0 1 2 2v30a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-30a2 2 0 0 1 2-2z" />
  </>),
  stop: (<>
    <path d="M11 8h26a3 3 0 0 1 3 3v26a3 3 0 0 1-3 3h-26a3 3 0 0 1-3-3v-26a3 3 0 0 1 3-3z" />
  </>),
  loop: (<>
    <path fill="none" stroke="currentColor" strokeWidth="5.500" strokeLinecap="round" d="M9 24v-3a7 7 0 0 1 7-7h17M39 24v3a7 7 0 0 1-7 7H15" />
    <path stroke="currentColor" strokeWidth="2.500" strokeLinejoin="round" d="M31 6.500v15L41 14zM17 26.500v15L7 34z" />
  </>),
  'follow-off': (<>
    <path d="M23 5h2a2 2 0 0 1 2 2v34a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2v-34a2 2 0 0 1 2-2z" />
  </>),
  'follow-page': (<>
    <path opacity={LOW} d="M6 5h2a2 2 0 0 1 2 2v34a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2v-34a2 2 0 0 1 2-2zM40 5h2a2 2 0 0 1 2 2v34a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2v-34a2 2 0 0 1 2-2z" />
    <path stroke="currentColor" strokeWidth="3" strokeLinejoin="round" d="M17 14.500v19L32 24z" />
  </>),
  'follow-continuous': (<>
    <path d="M23 5h2a2 2 0 0 1 2 2v34a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2v-34a2 2 0 0 1 2-2z" />
    <path opacity={LOW} d="M15 15v18L4.500 24zM33 15v18l10.500-9z" />
  </>),
  typing: (<>
    <path d="M6 8h6v18h4.500v14H6a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2zM19 26h1.500V8h7v18H29v14H19zM36 8h6a2 2 0 0 1 2 2v28a2 2 0 0 1-2 2H31.500V26H36z" />
  </>),
  save: (<>
    <path fillRule="evenodd" d="M9 6h25.500L42 13.500V39a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3zM15 10h14a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-14a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1zM18.5 30a5.5 5.5 0 1 0 11.0 0a5.5 5.5 0 1 0-11.0 0z" />
  </>),
  export: (<>
    <path fill="none" stroke="currentColor" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" d="M24 7v18M14.500 19L24 28l9.500-9" />
    <path d="M6 31h6v5h24v-5h6v8a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3z" />
  </>),
};

export const BRAND_ICONS = Object.keys(DRAWINGS);

export function BrandIcon({ name, size = 20, open = false, className = '' }) {
  return (
    <svg className={`dawg-icon ${open ? 'is-open' : ''} ${className}`} width={size} height={size}
      viewBox="0 0 48 48" fill="currentColor" aria-hidden="true">
      {DRAWINGS[name] || (name?.startsWith('instrument') ? DRAWINGS.instrument : DRAWINGS.presets)}
    </svg>
  );
}
