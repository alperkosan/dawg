import React, { Suspense, lazy, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Faceplate, Keys } from '@/components/plugins/kit';
import { isSynth } from '@/lib/audio/synth/synthPatch';
import { getPreviewManager } from '@/lib/audio/preview';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { useTypedNotes } from '@/hooks/useTypedNotes';
import { useInstrument } from './useInstrument';
import { SynthScreen } from './SynthScreen';
import { Macros } from './Macros';
import { Amp, Effects, Filter, Movement, Oscillators } from './synthPages';
import { KeymapDeck, KeymapScreen, SampleDeck, SampleScreen } from './SamplerDeck';
import { DrumKit } from './DrumKit';
import './InstrumentWindow.css';

const PresetUploadModal = lazy(() => import('@/features/preset_library/components/PresetUploadModal'));

function Instrument({ instrument }) {
  const [shared, setShared] = useState(null);
  const p = useInstrument(instrument, { onShare: setShared });
  const { id, mixerTrackId } = instrument;
  const typed = useTypedNotes(id);
  // The last key played here, with the moments it went down and up: the sampler draws it
  const [played, setPlayed] = useState(null);
  const press = (note, velocity) => setPlayed({ note, velocity, on: performance.now() });
  const letGo = (note) => setPlayed((x) => (x?.note === note && !x.off ? { ...x, off: performance.now() } : x));
  const typedNote = typed.at(-1);
  useEffect(() => {
    if (typedNote === undefined) return undefined;
    press(typedNote, 100);
    return () => letGo(typedNote);
  }, [typedNote]);

  // The preview keys play a copy of the instrument through the same mixer channel
  useEffect(() => {
    const engine = AudioEngineGlobal.get();
    if (!engine?.audioContext) return undefined;
    getPreviewManager(engine.audioContext, engine).setInstrument(useInstrumentsStore.getState().instruments.find((i) => i.id === id));
    return () => getPreviewManager()?.stopPreview();
  }, [id, mixerTrackId]);

  const play = (note, velocity = 100) => { getPreviewManager()?.previewNote(note, velocity, null); press(note, velocity); };
  const stop = (note) => { getPreviewManager()?.stopNote(note); letGo(note); };
  const keys = <Keys lit={typed} onPlay={play} onStop={stop} />;

  if (p.v.pads) return <DrumKit p={p} played={played} onPlay={play} onStop={stop} />;
  if (!isSynth(instrument.type)) {
    const mapped = instrument.multiSamples?.length > 0;
    return (
      <Faceplate plugin={p} footer={keys} screen={mapped ? <KeymapScreen p={p} instrument={instrument} played={played} /> : <SampleScreen p={p} instrument={instrument} played={played} onPlay={play} onStop={stop} />}>
        {mapped ? <KeymapDeck p={p} /> : <SampleDeck p={p} />}
      </Faceplate>
    );
  }
  return (
    <>
      <Faceplate plugin={p} footer={keys} screen={<SynthScreen p={p} />} tools={p.macros && <Macros p={p} />} pages={[
        { id: 'osc', label: 'Oscillators', content: <Oscillators p={p} /> },
        { id: 'filter', label: 'Filter', content: <Filter p={p} /> },
        { id: 'amp', label: 'Amp', content: <Amp p={p} /> },
        { id: 'move', label: 'Movement', content: <Movement p={p} /> },
        { id: 'fx', label: 'Effects', content: <Effects p={p} /> },
      ]} />
      {shared && createPortal(
        <Suspense fallback={null}>
          <PresetUploadModal isOpen onClose={() => setShared(null)} initialData={{ presetType: 'instrument', engineType: instrument.type, presetData: shared }} />
        </Suspense>,
        document.body
      )}
    </>
  );
}

export function InstrumentWindow() {
  const id = usePanelsStore((s) => s.instrumentEditorId);
  const instrument = useInstrumentsStore((s) => s.instruments.find((i) => i.id === id));
  // Deleted while its window was open
  useEffect(() => {
    if (!instrument) usePanelsStore.getState().closePanel('instrument-editor');
  }, [instrument]);
  return instrument ? <div className="inst"><Instrument key={id} instrument={instrument} /></div> : null;
}
