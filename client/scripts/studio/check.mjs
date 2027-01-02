/**
 * Settings of a project that do nothing, or something else than was meant: a number outside of what the effect takes, a name it does not
 * know, and a share from 0 to 1 where it counts to 100. Whoever writes projects by hand finds out here and not after five versions.
 */
const TINY = 0.015; // of the whole dial

/** @param {object} project @param {Map<string, { name, minValue, maxValue, defaultValue }[]>} effects what every effect takes, and its own settings */
export function checkProject(project, effects) {
  const tracks = [...(project.mixer?.tracks || []), ...(project.mixer?.master ? [{ ...project.mixer.master, name: 'Master' }] : [])], found = [];
  for (const track of tracks) for (const fx of track.insertEffects || []) {
    const known = effects.get(fx.type), say = (what) => found.push(`${track.name} · ${fx.type}: ${what}`);
    if (!known) { say('no such effect'); continue; }
    for (const [key, value] of Object.entries(fx.settings || {})) {
      const param = known.find((p) => p.name === key);
      if (!param || typeof value !== 'number' || param.minValue === undefined) continue;
      if (value < param.minValue || value > param.maxValue) say(`${key} ${value} is outside of ${param.minValue} to ${param.maxValue}`);
      else if (param.maxValue === 100 && param.minValue >= -100 && value !== 0 && value !== param.defaultValue && Math.abs(value) <= 1 && Math.abs(value) < TINY * 100) say(`${key} ${value} is ${value} of 100, as good as nothing. Was ${Math.round(value * 100)} meant?`);
    }
  }
  return found;
}
