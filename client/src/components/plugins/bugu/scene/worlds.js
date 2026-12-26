/**
 * Twelve places. The photographs are in public/bugu; here is how they are lit and what the glass in front of them does.
 *
 * exposure  so that the lamps stay the brightest thing      horizon   where floor or water begins, from below
 * mirror    how wet it is                                   look      which part of the picture stays when the window is wide
 * life      what moves: 1 water, 2 smoke, 3 curtain, 4 under water, 5 northern lights, 6 mist and grass
 * shape     of a lamp out of focus: 0 disc, 1 window, 2 hexagon, 3 crystal, 4 drop, 5 double, 6 soft
 */
const light = (s) => [1, 3, 5].map((i) => (parseInt(s.slice(i, i + 2), 16) / 255) ** 2.2);
const place = (o) => ({ rain: 0, snow: 0, frost: 0, beads: 0.4, shake: 0, mist: 0.5, shape: 0, horizon: 0, mirror: 0, life: 0, look: 0, exposure: 1, ...o, a: light(o.a), b: light(o.b), c: light(o.c), mistTint: light(o.mistTint) });
export const WORLDS = {
  kitchen: place({ shape: 1, a: '#ffc36b', b: '#ffdf9f', c: '#ff9a4a', mistTint: '#8a7480', exposure: 0.62, mist: 0.45, beads: 0.4, look: 0.2 }),
  street: place({ a: '#ffa52e', b: '#ffcf62', c: '#ff5a1f', mistTint: '#7d5636', exposure: 0.8, horizon: 0.3, mirror: 1, rain: 1, mist: 0.42, beads: 1, look: -0.35 }),
  ferry: place({ a: '#ffe6b0', b: '#5ff0a8', c: '#ff4d4d', mistTint: '#4f7590', exposure: 0.62, horizon: 0.49, mirror: 1, life: 1, mist: 0.58, beads: 0.45 }),
  snow: place({ shape: 6, a: '#fff4ea', b: '#d6e2ff', c: '#ffc9a0', mistTint: '#a9b6cf', exposure: 0.42, horizon: 0.34, mirror: 0.18, snow: 1, mist: 0.68, beads: 0, frost: 0.28, look: 0.1 }),
  lake: place({ shape: 4, a: '#d6ffb0', b: '#7df0b4', c: '#f4ffd2', mistTint: '#3b7f5c', exposure: 0.55, life: 4, mist: 0.58, beads: 0 }),
  shore: place({ shape: 2, a: '#ffbe6a', b: '#ff7d92', c: '#ffe2b0', mistTint: '#96597a', exposure: 0.85, horizon: 0.46, mirror: 0.9, life: 1, mist: 0.45, beads: 0.3 }),
  pillow: place({ shape: 6, a: '#ffe3c6', b: '#ffc2ae', c: '#ffd3da', mistTint: '#bd968c', exposure: 0.36, mist: 0.62, beads: 0 }),
  smoke: place({ a: '#ff7a2e', b: '#ffb86a', c: '#ffe0a8', mistTint: '#80604c', exposure: 0.7, horizon: 0.2, mirror: 0.15, life: 2, mist: 0.45, beads: 0, look: -0.3 }),
  voile: place({ shape: 6, a: '#fff3d2', b: '#ffd9ae', c: '#fff8f0', mistTint: '#dcc4b8', exposure: 0.4, horizon: 0.2, mirror: 0.5, life: 3, mist: 0.5, beads: 0 }),
  sleep: place({ shape: 5, a: '#d3b8ff', b: '#ffb0dc', c: '#fff0e6', mistTint: '#6d5c96', exposure: 0.8, life: 6, mist: 0.55, beads: 0.22, look: 0.3 }),
  frost: place({ shape: 3, a: '#dcfff2', b: '#86f5c8', c: '#bfeaff', mistTint: '#7fb9bd', exposure: 0.45, horizon: 0.54, mirror: 0.65, life: 5, frost: 0.8, mist: 0.46, beads: 0 }),
  cellar: place({ a: '#ffdf8a', b: '#ffb347', c: '#d9ef8e', mistTint: '#7c7452', exposure: 0.85, horizon: 0.42, mirror: 0.7, shake: 0.7, mist: 0.44, beads: 0.6, rain: 0.2 }),
};
export const PHOTO_RATIO = 1.5;
