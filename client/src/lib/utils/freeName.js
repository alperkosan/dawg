/** The name, with a number if one of `others` has it: saving under a name replaces the sound that has it, so it must be one. */
export function freeName(name, others) {
  const taken = new Set(others.map((p) => p.name));
  let free = name;
  for (let n = 2; taken.has(free); n++) free = `${name} ${n}`;
  return free;
}
