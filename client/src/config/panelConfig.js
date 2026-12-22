import ChannelRack from '@/features/channel_rack/ChannelRack';
import Mixer from '@/features/mixer/Mixer'; // FL Studio style mixer with cable routing
import SampleEditorV2 from '@/features/sample_editor_v3/SampleEditorV3';
import PianoRoll from '@/features/piano_roll_v7/PianoRoll';
import { ArrangementPanelV2 } from '@/features/arrangement_v2';
import KeybindingsPanel from '@/features/key_bindings/KeybindingsPanel';
import { ThemeEditor } from '@/features/theme_editor/ThemeEditor';
import { InstrumentWindow } from '@/features/instrument_editor/panel/InstrumentWindow';
import { ForgeSynthUI } from '@/features/instrument_editor/ForgeSynthUI';
import AudioQualitySettings from '@/components/AudioQualitySettings';
import AudioQualitySettings_v2 from '@/components/AudioQualitySettings_v2';
import FileBrowserPanel from '@/features/file_browser/FileBrowserPanel';
import { AIInstrumentPanel } from '@/features/ai_instrument/AIInstrumentPanel';
import MediaPanel from '@/features/media_panel/MediaPanel';

export const panelRegistry = {
  'channel-rack': ChannelRack,
  'mixer': Mixer, // ✅ Now uses Mixer_2 (FL Studio style)
  'sample-editor': SampleEditorV2,
  'piano-roll': PianoRoll,
  'file-browser': FileBrowserPanel,
  'keybindings': KeybindingsPanel,
  'arrangement-v2': ArrangementPanelV2,
  'theme-editor': ThemeEditor,
  'instrument-editor': InstrumentWindow,
  'instrument-editor-forgesynth': ForgeSynthUI,
  'audio-quality-settings': AudioQualitySettings_v2, // ✅ V2 with modern design
  'audio-quality-settings-v1': AudioQualitySettings, // Legacy version
  'ai-instrument': AIInstrumentPanel, // ✨ AI Instrument Generator
  'media-panel': MediaPanel, // 📱 Media Panel (Feed, Interactions, Notifications)
};

export { panelDefinitions } from './panelDefinitions';
