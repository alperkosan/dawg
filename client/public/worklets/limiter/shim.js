/** Lets the processors of the studio run where there is no audio thread. Import before them. */
export const processors = {};
globalThis.AudioWorkletProcessor ??= class { constructor() { this.port = { postMessage() {}, onmessage: null }; } };
globalThis.registerProcessor ??= (name, processor) => { processors[name] = processor; };
globalThis.currentTime ??= 0;
