/**
 * One AudioWorkletNode can hold only one AudioWorkletProcessor. Buğu runs DAWG's own effect engines inside a single
 * node, so between capture-start and capture-end the engine modules register plain classes here instead.
 * They are imported as `...js?bugu`: their own copy, whatever else has loaded the same file.
 */
const scope = globalThis;
export const before = { AudioWorkletProcessor: scope.AudioWorkletProcessor, registerProcessor: scope.registerProcessor };
export const ENGINES = {};

scope.AudioWorkletProcessor = class { port = { postMessage() {}, onmessage: null }; };
scope.registerProcessor = (name, Engine) => { ENGINES[name.replace('-processor', '')] = Engine; };
