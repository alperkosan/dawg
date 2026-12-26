import { before } from './capture-start.js';

for (const [name, value] of Object.entries(before)) {
  if (value === undefined) delete globalThis[name];
  else globalThis[name] = value;
}
