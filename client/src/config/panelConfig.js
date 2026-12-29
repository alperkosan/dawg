import { lazy } from 'react';
import ChannelRack from '@/features/channel_rack/ChannelRack';
import { ArrangementPanelV2 } from '@/features/arrangement_v2';
import FileBrowserPanel from '@/features/file_browser/FileBrowserPanel';

// The studio starts in either the channel rack or the arrangement. Keep the other
// editors out of the startup graph and load each inside its own window.
export const panelRegistry = {
  'channel-rack': ChannelRack,
  'arrangement-v2': ArrangementPanelV2,
  'file-browser': FileBrowserPanel,
  'mixer': lazy(() => import('@/features/mixer/Mixer')),
  'sample-editor': lazy(() => import('@/features/sample_editor_v3/SampleEditorV3')),
  'piano-roll': lazy(() => import('@/features/piano_roll_v7/PianoRoll')),
  'keybindings': lazy(() => import('@/features/key_bindings/KeybindingsPanel')),
  'theme-editor': lazy(() => import('@/features/theme_editor/ThemeEditor').then(m => ({ default: m.ThemeEditor }))),
  'instrument-editor': lazy(() => import('@/features/instrument_editor/panel/InstrumentWindow').then(m => ({ default: m.InstrumentWindow }))),
  'instrument-editor-forgesynth': lazy(() => import('@/features/instrument_editor/ForgeSynthUI').then(m => ({ default: m.ForgeSynthUI }))),
  'audio-quality-settings': lazy(() => import('@/components/AudioQualitySettings_v2')),
  'ai-instrument': lazy(() => import('@/features/ai_instrument/AIInstrumentPanel').then(m => ({ default: m.AIInstrumentPanel }))),
  'media-panel': lazy(() => import('@/features/media_panel/MediaPanel')),
};

export { panelDefinitions } from './panelDefinitions';
