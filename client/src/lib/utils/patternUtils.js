// client/src/lib/utils/patternUtils.js - FIXED VERSION WITH NATIVE SUPPORT
// DAWG - Pattern Utilities - Native AudioWorklet Engine Compatible

import { NativeTimeUtils } from './NativeTimeUtils.js';

/** Display numbers are independent of IDs and of the next ID after a deletion. */
export function nextPatternName(patterns) {
  const used = new Set(Object.values(patterns).map(pattern => {
    const match = /^pattern[ -](\d+)$/i.exec(String(pattern?.name).trim());
    return match && Number(match[1]);
  }));
  let number = 1;
  while (used.has(number)) number++;
  return 'Pattern ' + number;
}

/** A note may hang over the bar line by this much (in steps) without opening a new bar: too short to hear, easy to leave behind when cutting by hand. */
const BAR_OVERHANG = 0.125;

/** Where a note stops counting towards the length of its pattern, in steps. */
const countedEnd = (start, length) => {
  const end = start + length;
  const bar = Math.floor(end / 16) * 16;
  return start < bar && end - bar <= BAR_OVERHANG ? bar : end;
};

const numberOr = (...values) => values.find((value) => typeof value === 'number' && !Number.isNaN(value)) ?? 0;

const lengthOf = (note, bpm) => {
  if (note?.visualLength > 0) return note.visualLength;
  if (note?.length > 0) return note.length;
  if (!note?.duration) return 1;
  try {
    return NativeTimeUtils.parseTime(note.duration, bpm) / NativeTimeUtils.parseTime('16n', bpm);
  } catch {
    return 1;
  }
};

/** A hit of the step sequencer sounds as long as it likes and counts as its step, also when the groove has it late. */
const isHit = (note) => note.visualLength === 1 && note.length !== undefined && note.length !== 1;

const known = new WeakMap();

/** Where the last note of a pattern ends, in whole bars (steps); 0 without any note. */
function notesEnd(data, bpm) {
  if (!data) return 0;
  if (known.has(data)) return known.get(data);
  let last = 0;
  for (const notes of Object.values(data)) {
    if (!Array.isArray(notes)) continue;
    for (const note of notes) {
      if (!note) continue;
      const start = numberOr(note.startTime, note.time);
      last = Math.max(last, isHit(note) ? Math.floor(start) + 1 : countedEnd(start, lengthOf(note, bpm)));
    }
  }
  const end = Math.min(8192, Math.ceil(last / 16) * 16);
  known.set(data, end);
  return end;
}

/**
 * How long a pattern is, in steps: up to the bar in which its last note ends, one bar when there is none. Nobody
 * sets it. The rack shows this, the pattern repeats after it, and `settings.length` follows it for the song.
 */
export const calculatePatternLoopLength = (pattern, defaultBPM = 120) =>
  Math.max(16, notesEnd(pattern?.data, defaultBPM), pattern?.settings?.keepSilence ? pattern.settings.length : 0);

/**
 * The pattern with other notes. Its length follows them. One that the song uses keeps the length it was saved with
 * for as long as its end stays where it is: older patterns were longer or shorter by hand, and the song counts on it.
 */
export function withNotes(pattern, data, usedInSong = false, span = 0) {
  const next = { ...pattern, data };
  const [before, after] = [notesEnd(pattern.data), notesEnd(data)];
  if (usedInSong && before && before === after) return next;
  delete next.length;
  // A joined clip may end with empty bars. Save that initial song period just as for a loaded pattern.
  const length = Math.max(16, after, Math.ceil(span / 16) * 16);
  next.settings = { ...pattern.settings, length };
  if (length > Math.max(16, after)) next.settings.keepSilence = true;
  else delete next.settings.keepSilence;
  return next;
}

/**
 * The clips of a pattern whose length has changed. A clip that showed the whole pattern still does; one that was
 * cut stays as it is, and so does one that would grow over its neighbour.
 */
export function clipsAfterLength(clips, patternId, before, after) {
  if (before === after) return clips;
  const [was, is] = [before / 4, after / 4];
  let changed = false;
  const next = clips.map((clip) => {
    const whole = clip.type === 'pattern' && clip.patternId === patternId && !clip.patternOffset && Math.abs(clip.duration - was) < 1e-6;
    if (!whole) return clip;
    const end = clip.startTime + is;
    const blocked = is > was && clips.some((other) => other !== clip && other.trackId === clip.trackId
      && other.startTime >= clip.startTime + was - 1e-6 && other.startTime < end - 1e-6);
    if (blocked) return clip;
    changed = true;
    return { ...clip, duration: is };
  });
  return changed ? next : clips;
}

/**
 * Arrangement'taki kliplere göre song uzunluğunu hesaplar
 * @param {Array} clips - Klip dizisi
 * @param {'beats'|'bars'} [unit='beats'] - Klip startTime/duration birimi
 * @returns {number} - Song uzunluğu (step cinsinden)
 */
export const calculateArrangementLoopLength = (clips, unit = 'beats') => {
  if (!Array.isArray(clips) || clips.length === 0) {
    return 256; // Varsayılan song uzunluğu
  }

  let maxEndTime = 0;

  clips.forEach(clip => {
    const startTime = clip.startTime || 0;
    const duration = clip.duration || 4;
    const endTime = startTime + duration;

    maxEndTime = Math.max(maxEndTime, endTime);
  });

  // Arrangement V2 stores clips in beats (1 beat = 4 steps); legacy uses bars (1 bar = 16 steps)
  const stepsPerUnit = unit === 'bars' ? 16 : 4;
  const totalSteps = maxEndTime * stepsPerUnit;

  // En yakın 16'nın katına yuvarla (bar sınırı)
  const roundedSteps = Math.ceil(totalSteps / 16) * 16;

  return Math.max(64, Math.min(16384, roundedSteps));
};

/**
 * Audio loop uzunluğunu mode'a göre hesaplar
 * @param {string} mode - 'pattern' veya 'song'
 * @param {Object} data - Pattern veya arrangement verisi
 * @param {number} defaultBPM - Varsayılan BPM
 * @returns {number} - Loop uzunluğu (step cinsinden)
 */
export const calculateAudioLoopLength = (mode, data = {}, defaultBPM = 120) => {
  switch (mode) {
    case 'pattern':
      if (data.pattern) {
        return calculatePatternLoopLength(data.pattern, defaultBPM);
      }
      return 64;
      
    case 'song':
      if (data.clips) {
        return calculateArrangementLoopLength(data.clips);
      }
      return 256;
      
    default:
      console.warn(`Unknown mode: ${mode}, using default length`);
      return 64;
  }
};

/**
 * UI için channel rack uzunluğunu hesaplar
 * @param {Object} instrumentsData - Enstrüman verisi
 * @param {Object} activePattern - Aktif pattern
 * @returns {number} - UI uzunluğu (step cinsinden)
 */
export const calculateUIRackLength = (instrumentsData, activePattern) => {
  if (!activePattern) {
    return 64;
  }
  
  const patternLength = calculatePatternLoopLength(activePattern);
  
  // UI için biraz ekstra alan ekle
  return Math.max(64, patternLength + 16);
};

/**
 * Pattern'ın yoğunluğunu analiz eder
 * @param {Object} pattern - Pattern objesi
 * @returns {Object} - Analiz sonucu
 */
export const analyzePatternDensity = (pattern) => {
  if (!pattern || !pattern.data) {
    return {
      totalNotes: 0,
      averageNotesPerBar: 0,
      density: 'empty',
      hasNotes: false
    };
  }

  let totalNotes = 0;
  let instrumentCount = 0;
  
  Object.values(pattern.data).forEach(notes => {
    if (Array.isArray(notes) && notes.length > 0) {
      totalNotes += notes.length;
      instrumentCount++;
    }
  });

  const patternLength = calculatePatternLoopLength(pattern);
  const barsInPattern = patternLength / 16;
  const averageNotesPerBar = totalNotes / Math.max(1, barsInPattern);

  let density;
  if (totalNotes === 0) {
    density = 'empty';
  } else if (averageNotesPerBar < 2) {
    density = 'sparse';
  } else if (averageNotesPerBar < 8) {
    density = 'medium';
  } else if (averageNotesPerBar < 16) {
    density = 'dense';
  } else {
    density = 'very-dense';
  }

  return {
    totalNotes,
    averageNotesPerBar: parseFloat(averageNotesPerBar.toFixed(2)),
    density,
    hasNotes: totalNotes > 0,
    instrumentCount,
    patternLength
  };
};

/**
 * Pattern'ı optimize eder (boş alanları temizler)
 * @param {Object} pattern - Pattern objesi
 * @returns {Object} - Optimize edilmiş pattern
 */
export const optimizePattern = (pattern) => {
  if (!pattern || !pattern.data) {
    return pattern;
  }

  const optimizedData = {};
  
  Object.entries(pattern.data).forEach(([instrumentId, notes]) => {
    if (Array.isArray(notes) && notes.length > 0) {
      // Geçerli notaları filtrele
      const validNotes = notes.filter(note => 
        note && 
        typeof note.time === 'number' && 
        note.time >= 0 &&
        note.pitch
      );
      
      if (validNotes.length > 0) {
        // Zamanına göre sırala
        validNotes.sort((a, b) => (a.time || 0) - (b.time || 0));
        optimizedData[instrumentId] = validNotes;
      }
    }
  });

  return {
    ...pattern,
    data: optimizedData
  };
};

/**
 * İki pattern'ı karşılaştırır
 * @param {Object} pattern1 - İlk pattern
 * @param {Object} pattern2 - İkinci pattern
 * @returns {Object} - Karşılaştırma sonucu
 */
export const comparePatterns = (pattern1, pattern2) => {
  const analysis1 = analyzePatternDensity(pattern1);
  const analysis2 = analyzePatternDensity(pattern2);

  return {
    pattern1: analysis1,
    pattern2: analysis2,
    similarity: calculatePatternSimilarity(pattern1, pattern2),
    lengthDifference: Math.abs(analysis1.patternLength - analysis2.patternLength),
    noteDifference: Math.abs(analysis1.totalNotes - analysis2.totalNotes)
  };
};

/**
 * Pattern benzerliğini hesaplar (0-1 arası)
 * @param {Object} pattern1 - İlk pattern
 * @param {Object} pattern2 - İkinci pattern
 * @returns {number} - Benzerlik skoru (0-1 arası)
 */
const calculatePatternSimilarity = (pattern1, pattern2) => {
  if (!pattern1?.data || !pattern2?.data) {
    return 0;
  }

  const instruments1 = new Set(Object.keys(pattern1.data));
  const instruments2 = new Set(Object.keys(pattern2.data));
  
  // Ortak enstrüman sayısı
  const commonInstruments = [...instruments1].filter(x => instruments2.has(x));
  const totalInstruments = new Set([...instruments1, ...instruments2]).size;
  
  if (totalInstruments === 0) {
    return 1; // İkisi de boş
  }

  const instrumentSimilarity = commonInstruments.length / totalInstruments;
  
  // Nota sayısı benzerliği
  const analysis1 = analyzePatternDensity(pattern1);
  const analysis2 = analyzePatternDensity(pattern2);
  
  const maxNotes = Math.max(analysis1.totalNotes, analysis2.totalNotes);
  const minNotes = Math.min(analysis1.totalNotes, analysis2.totalNotes);
  
  const noteSimilarity = maxNotes === 0 ? 1 : minNotes / maxNotes;
  
  // Ortalama benzerlik
  return (instrumentSimilarity + noteSimilarity) / 2;
};

/**
 * Pattern'dan istatistikler çıkarır
 * @param {Object} pattern - Pattern objesi
 * @returns {Object} - İstatistikler
 */
export const getPatternStats = (pattern) => {
  const analysis = analyzePatternDensity(pattern);
  const length = calculatePatternLoopLength(pattern);
  
  let pitchRange = { min: 127, max: 0 };
  let velocityRange = { min: 1, max: 0 };
  let rhythmPattern = [];
  
  if (pattern?.data) {
    Object.values(pattern.data).forEach(notes => {
      if (Array.isArray(notes)) {
        notes.forEach(note => {
          // Pitch analizi (MIDI formatında)
          if (typeof note.pitch === 'string') {
            const midiNote = pitchToMidi(note.pitch);
            pitchRange.min = Math.min(pitchRange.min, midiNote);
            pitchRange.max = Math.max(pitchRange.max, midiNote);
          }
          
          // Velocity analizi
          if (typeof note.velocity === 'number') {
            velocityRange.min = Math.min(velocityRange.min, note.velocity);
            velocityRange.max = Math.max(velocityRange.max, note.velocity);
          }
          
          // Ritim analizi
          if (typeof note.time === 'number') {
            rhythmPattern.push(note.time);
          }
        });
      }
    });
  }

  return {
    ...analysis,
    length,
    pitchRange: pitchRange.max > 0 ? pitchRange : { min: 60, max: 60 },
    velocityRange: velocityRange.max > 0 ? velocityRange : { min: 0.8, max: 0.8 },
    rhythmComplexity: calculateRhythmComplexity(rhythmPattern),
    barsCount: Math.ceil(length / 16),
    estimatedDuration: `${Math.ceil(length / 16)} bars`
  };
};

/**
 * Ritim karmaşıklığını hesaplar
 * @param {Array} timings - Zaman dizisi
 * @returns {string} - Karmaşıklık seviyesi
 */
const calculateRhythmComplexity = (timings) => {
  if (timings.length === 0) return 'none';
  
  // Benzersiz zamanlamaların sayısı
  const uniqueTimings = new Set(timings).size;
  const ratio = uniqueTimings / timings.length;
  
  if (ratio < 0.3) return 'simple';
  if (ratio < 0.6) return 'moderate';
  return 'complex';
};

/**
 * Pitch string'ini MIDI numarasına çevirir
 * @param {string} pitch - "C4" formatında pitch
 * @returns {number} - MIDI numarası
 */
const pitchToMidi = (pitch) => {
  const noteNames = { 
    'C': 0, 'C#': 1, 'D': 2, 'D#': 3, 'E': 4, 'F': 5, 
    'F#': 6, 'G': 7, 'G#': 8, 'A': 9, 'A#': 10, 'B': 11 
  };
  
  const match = pitch.match(/([A-G]#?)(\d+)/);
  if (!match) return 60; // C4
  
  const noteName = match[1];
  const octave = parseInt(match[2]);
  
  return (octave + 1) * 12 + (noteNames[noteName] || 0);
};

// Enhanced Pattern Utils
export const EnhancedPatternUtils = {
  // Smart loop calculation based on content density
  calculateSmartLoopLength: (pattern, mode = 'auto') => {
    if (!pattern?.data) return 16;
    
    const analysis = analyzePatternDensity(pattern);
    const baseLength = calculatePatternLoopLength(pattern);
    
    switch (mode) {
      case 'tight':
        // Minimum loop that contains all content
        return baseLength;
        
      case 'extended':
        // Add extra space for breathing room
        return Math.max(32, baseLength + 16);
        
      case 'auto':
      default:
        // Smart calculation based on density
        if (analysis.density === 'very-dense' || analysis.density === 'dense') {
          return baseLength;
        } else if (analysis.density === 'medium') {
          return Math.max(32, baseLength + 8);
        } else {
          return Math.max(32, baseLength + 16);
        }
    }
  },

  // Calculate song sections
  calculateSongSections: (clips) => {
    if (!Array.isArray(clips) || clips.length === 0) {
      return [{ name: 'Empty', start: 0, end: 64, type: 'empty' }];
    }
    
    const sections = [];
    let currentPos = 0;
    
    // Sort clips by start time
    const sortedClips = [...clips].sort((a, b) => (a.startTime || 0) - (b.startTime || 0));
    
    sortedClips.forEach((clip, index) => {
      const clipStart = (clip.startTime || 0) * 16;
      const clipEnd = clipStart + ((clip.duration || 4) * 16);
      
      // Add gap if there's space before this clip
      if (clipStart > currentPos) {
        sections.push({
          name: 'Gap',
          start: currentPos,
          end: clipStart,
          type: 'gap'
        });
      }
      
      // Add the clip section
      sections.push({
        name: clip.name || `Clip ${index + 1}`,
        start: clipStart,
        end: clipEnd,
        type: 'clip',
        clipId: clip.id,
        patternId: clip.patternId
      });
      
      currentPos = Math.max(currentPos, clipEnd);
    });
    
    return sections;
  },

  // Find optimal loop points
  findOptimalLoopPoints: (content, contentType = 'pattern') => {
    if (contentType === 'pattern') {
      const length = calculatePatternLoopLength(content);
      return { start: 0, end: length };
    } else {
      // Song mode - find natural loop points
      const sections = EnhancedPatternUtils.calculateSongSections(content);
      const totalLength = Math.max(...sections.map(s => s.end));
      
      // Look for power-of-2 loop points that make musical sense
      const candidates = [16, 32, 64, 128, 256];
      const bestLength = candidates.find(len => len >= totalLength) || totalLength;
      
      return { start: 0, end: bestLength };
    }
  }
};

// Export individual functions for backward compatibility
export {
  calculateRhythmComplexity,
  pitchToMidi
};
