// A window-only crossfade after processing. Let the tail continue underneath.
export function audition(state, message) {
  state.listen = message.on ? 1 : 0;
  if (message.on) {
    state.goalGain = message.gain ?? 1;
    if (!state.plain) state.match = state.goalGain;
  }
}

export function compare(state, inputs, outputs, rate) {
  if ((!state.listen && !state.plain) || !inputs[0]?.[0]) return;
  const output = outputs[0], step = 1 / (0.01 * rate);
  for (let i = 0; i < output[0].length; i++) {
    state.match += Math.max(-step, Math.min(step, state.goalGain - state.match));
    state.plain += Math.max(-step, Math.min(step, state.listen - state.plain));
    for (let c = 0; c < output.length; c++) {
      const dry = (inputs[0][c] || inputs[0][0])[i] * state.match;
      output[c][i] += state.plain * (dry - output[c][i]);
    }
  }
}
