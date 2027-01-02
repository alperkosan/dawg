/**
 * The channels of a render, each as it sounds behind its fader, beside the mix they make together. They are heard, not touched:
 * the mix is the same with and without them.
 * @param {OfflineAudioContext} context
 * @param {Map<string, { output: AudioNode }>} buses
 * @param {AudioNode} end where the render ends
 * @returns {Promise<() => Promise<Map<string, Float32Array[] | null>>>} ask for them once it has been rendered; null: it was silent
 */
export async function tapChannels(context, buses, end) {
  const ids = [...buses].filter(([id, { output }]) => output && id !== 'master').map(([id]) => id);
  if (!ids.length) return async () => new Map();
  await context.audioWorklet.addModule('/worklets/channel-taps.js');
  const node = new AudioWorkletNode(context, 'channel-taps', { numberOfInputs: ids.length, numberOfOutputs: 1, channelCount: 2, channelCountMode: 'explicit', processorOptions: { length: context.length } });
  const sounds = new Promise((resolve, reject) => { node.port.onmessage = ({ data }) => resolve(data); node.onprocessorerror = () => reject(new Error('The channels could not be kept')); });
  ids.forEach((id, i) => buses.get(id).output.connect(node, 0, i));
  node.connect(end); // silent, but only what leads to the end is played
  return async () => { const all = await sounds; node.port.close(); return new Map(ids.map((id, i) => [id, all[i]])); };
}
