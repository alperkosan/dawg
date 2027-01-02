/**
 * A drum of a kit can play through a mixer channel of its own: `channel` of its pad. The kit stays one instrument with one
 * set of notes, and a pad without one goes where the kit goes.
 *
 * Live the instrument has one way out per channel (MultiSampleInstrument.wayTo). Everything that works on the song as a
 * whole, a render or an effect that studies it, gets the kit in parts: the same kit once per channel, each with the notes
 * that go there. Both carry the same name there, `kit~channel`, so an effect finds live what it found in the song.
 */
import { padAt } from './instruments/sample/pads.js';
import { toMidi } from './noteExpression.js';

export const partId = (instrumentId, channel) => `${instrumentId}~${channel}`;

/** The channel a pad has for itself, or null. Pads that end each other go together: on two ways one could not end the other. */
export function channelOfPad(pads, pad, has = () => true) {
  const channel = (pad?.choke ? pads.find((other) => other.choke === pad.choke) : pad)?.channel;
  return channel && has(channel) ? channel : null;
}

/** Every channel beside its own that an instrument plays into. */
export function padChannels({ pads, mixerTrackId } = {}, has) {
  if (!pads?.some((pad) => pad.channel)) return [];
  return [...new Set(pads.map((pad) => channelOfPad(pads, pad, has)))].filter((channel) => channel && channel !== mixerTrackId);
}

/** The pads with this one, and those that go with it, on another channel. None: where the kit goes. */
export const withChannel = (pads, note, channel) => {
  const { choke } = pads.find((pad) => pad.note === note) || {};
  return pads.map((pad) => {
    if (pad.note !== note && !(choke && pad.choke === choke)) return pad;
    const { channel: _before, ...rest } = pad; // eslint-disable-line no-unused-vars
    return channel ? { ...rest, channel } : rest;
  });
};

/** Does this instrument, or one of its pads, play into the channel? */
export const playsInto = (instrument, trackId) => instrument?.mixerTrackId === trackId || padChannels(instrument).includes(trackId);

const split = new WeakMap(); // pattern -> { word, pattern }: effects tell patterns apart by their object

/**
 * The song with every such kit in parts. The very same objects where there is none.
 * @param {{ instruments: object, patterns: object }} song both by id
 * @param {(trackId: string) => boolean} has is this channel in the mixer?
 */
export function inParts({ instruments, patterns }, has) {
  const kits = Object.entries(instruments || {}).map(([id, kit]) => [id, kit, kit ? padChannels(kit, has) : []]).filter(([, , channels]) => channels.length);
  if (!kits.length) return { instruments, patterns };
  const parts = { ...instruments };
  for (const [id, kit, channels] of kits) {
    // All of its pads stay on every part: what moves a dial of a pad need not know where that one plays
    const pads = kit.pads.map(({ channel, ...pad }) => pad); // eslint-disable-line no-unused-vars
    parts[id] = { ...kit, pads };
    for (const channel of channels) parts[partId(id, channel)] = { ...kit, pads, id: partId(id, channel), mixerTrackId: channel };
  }
  const word = JSON.stringify(kits.map(([id, { pads, mixerTrackId }, channels]) => [id, mixerTrackId, channels, pads.map(({ note, channel, choke, keys }) => [note, channel, choke, keys])]));
  const apart = (pattern) => {
    if (!kits.some(([id]) => pattern?.data?.[id]?.length)) return pattern;
    const known = split.get(pattern);
    if (known?.word === word) return known.pattern;
    const data = { ...pattern.data };
    for (const [id, kit] of kits) {
      if (!data[id]?.length) continue;
      const own = [];
      for (const note of data[id]) {
        const pad = note && padAt(kit.pads, toMidi(note.pitch ?? note.note ?? 60)), channel = pad && channelOfPad(kit.pads, pad, has);
        if (channel && channel !== kit.mixerTrackId) (data[partId(id, channel)] ||= []).push(note);
        else own.push(note);
      }
      data[id] = own;
    }
    const next = { ...pattern, data };
    split.set(pattern, { word, pattern: next });
    return next;
  };
  return { instruments: parts, patterns: Object.fromEntries(Object.entries(patterns || {}).map(([id, pattern]) => [id, apart(pattern)])) };
}

/** The same for a pattern that carries its instruments and mixer channels with it. */
export function patternInParts(pattern) {
  const { instruments = {}, mixerTracks = {} } = pattern, tracks = new Set(Array.isArray(mixerTracks) ? mixerTracks.map(({ id }) => id) : Object.keys(mixerTracks));
  const parts = inParts({ instruments, patterns: { mine: pattern } }, (id) => tracks.has(id));
  return parts.instruments === instruments ? pattern : { ...parts.patterns.mine, instruments: parts.instruments };
}
