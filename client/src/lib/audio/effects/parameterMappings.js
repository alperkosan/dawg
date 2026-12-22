const LOWERCASE_ALIAS = {
  saturator: {
    drive: 'distortion',
    saturation: 'distortion',
    mix: 'wet',
    lowmix: 'lowMix',
    midmix: 'midMix',
    highmix: 'highMix',
  },
  stardustchorus: {
    frequency: 'rate',
    freq: 'rate',
    delay: 'delayTime',
    delaytime: 'delayTime',
  },
};

function normalizeKey(effectType, key) {
  if (!key) {
    return key;
  }
  const normalizedType = (effectType || '').toString().trim().toLowerCase();
  const aliasMap = LOWERCASE_ALIAS[normalizedType];
  if (!aliasMap) {
    return key;
  }

  const canonical = aliasMap[key.toString().trim().toLowerCase()];
  return canonical || key;
}

export function normalizeEffectSettings(effectType, settings = {}) {
  if (!settings || typeof settings !== 'object') {
    return {};
  }

  const normalized = {};
  Object.entries(settings).forEach(([key, value]) => {
    const canonicalKey = normalizeKey(effectType, key);
    normalized[canonicalKey] = value;
  });

  // Imager used to ship with mid/side gain 0, which is silence. Projects saved with
  // that exact default get unity gain back.
  if ((effectType || '').toString().toLowerCase() === 'imager'
    && normalized.midGain === 0 && normalized.sideGain === 0 && normalized.crossover === 200) {
    normalized.midGain = 1;
    normalized.sideGain = 1;
    normalized.crossover = 160;
  }

  return normalized;
}

export function normalizeEffectParam(effectType, paramName) {
  return normalizeKey(effectType, paramName);
}

