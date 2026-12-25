import { analyse } from './mixMeasure.js';

self.onmessage = ({ data: { channels, rate } }) => {
  const mix = analyse(channels, rate);
  self.postMessage(mix, [mix.loudness, mix.peaks, mix.bands, mix.middle, mix.sides].map((list) => list.buffer));
};
