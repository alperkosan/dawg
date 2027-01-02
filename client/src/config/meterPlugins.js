/** The plugins that only show something. They all share one processor, see public/worklets/effects/meter-processor.js. */
import LoudnessUI from '@/components/plugins/meters/LoudnessUI';
import ScopeUI from '@/components/plugins/meters/ScopeUI';
import SpectrogramUI from '@/components/plugins/meters/SpectrogramUI';
import SpectrumUI from '@/components/plugins/meters/SpectrumUI';
import StereoFieldUI from '@/components/plugins/meters/StereoFieldUI';

const plugin = (type, uiComponent, defaultSettings, presets = []) => ({
  type, uiComponent, defaultSettings, category: 'Meters', plate: true, toneNode: type,
  initialSize: { width: 900, height: 540 }, minSize: { width: 760, height: 430 },
  presets: presets.map(([id, name, description, settings]) => ({ id: `${type}-${id}`, name, description, category: 'Meters', settings: { ...defaultSettings, ...settings } })),
});

export const METERS = {
  Spectrum: plugin('Spectrum', SpectrumUI, { size: 8192, average: 0.3, slope: 4.5, range: 90, view: 'stereo', smooth: 0, hold: 0, freeze: 0 }, [
    ['balance', 'Tonal balance', 'Slow and calm: the shape of a whole mix', { average: 5, smooth: 1 / 3, size: 16384 }],
    ['ringing', 'Find a ringing tone', 'Quick and exact, and remembers the highest', { average: 0.08, size: 16384, slope: 3, hold: 1 }],
    ['sides', 'Middle and sides', 'What is left and right of the middle', { average: 1, view: 'ms', smooth: 1 / 6 }],
  ]),
  Spectrogram: plugin('Spectrogram', SpectrogramUI, { seconds: 8, top: -12, range: 60, zoom: 'all', freeze: 0 }, [
    ['bass', 'Bass notes', 'Kick and bass, note by note', { zoom: 'low', seconds: 6, top: -18 }],
    ['hit', 'One drum hit', 'How a hit rings and dies away', { seconds: 1.5, range: 72 }],
    ['form', 'Shape of a song', 'Half a minute at once', { seconds: 30 }],
  ]),
  Loudness: plugin('Loudness', LoudnessUI, { target: -14, range: 42 }, [
    ['broadcast', 'Broadcast (EBU R 128)', 'Target -23 LUFS', { target: -23, range: 54 }],
  ]),
  StereoField: plugin('StereoField', StereoFieldUI, { zoom: 6, window: 0.6, freeze: 0 }),
  Scope: plugin('Scope', ScopeUI, { span: 1, zoom: 0, sides: 'mix', over: '', freeze: 0 }, [
    ['kick', 'Kick against bass', 'One beat, large', { span: 1, zoom: 6 }],
    ['bar', 'A whole bar', 'Every hit of it', { span: 4 }],
  ]),
};
