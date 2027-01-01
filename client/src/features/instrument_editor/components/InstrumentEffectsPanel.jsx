/**
 * Instrument Effects Panel
 * Connects directly to the real live DSP insert chain of the instrument's routed Mixer Channel,
 * with 1-click "Create Dedicated Channel" isolation when routed to Master.
 */

import React from 'react';
import { SlidersHorizontal, Sparkles } from 'lucide-react';
import { useMixerStore } from '@/store/useMixerStore';
import { mixerStep } from '@/store/mixerHistory';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import useInstrumentEditorStore from '@/store/useInstrumentEditorStore';
import { useLocale } from '@/store/useLocaleStore';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { EffectsRack } from '@/features/mixer/components/EffectsRack';
import './InstrumentEffectsPanel.css';

const InstrumentEffectsPanel = ({ instrumentData }) => {
  const { t } = useLocale();
  const mixerTracks = useMixerStore((state) => state.mixerTracks);
  const addTrack = useMixerStore((state) => state.addTrack);
  const updateInstrument = useInstrumentsStore((state) => state.updateInstrument);
  const { updateParameter } = useInstrumentEditorStore();

  const mixerTrack =
    mixerTracks.find((track) => track.id === instrumentData?.mixerTrackId) ||
    mixerTracks.find((track) => track.type === 'master');

  const isRoutedToMaster = !mixerTrack || mixerTrack.type === 'master';

  const handleCreateDedicatedChannel = () => mixerStep({ what: 'add' }, () => {
    if (!instrumentData?.id) return;
    const beforeIds = new Set(useMixerStore.getState().mixerTracks.map((tr) => tr.id));
    addTrack('track');
    const afterTracks = useMixerStore.getState().mixerTracks;
    const created = afterTracks.find((tr) => !beforeIds.has(tr.id));
    if (created) {
      updateInstrument(instrumentData.id, { mixerTrackId: created.id });
      updateParameter('mixerTrackId', created.id);
      const engine = AudioEngineGlobal.get();
      engine?.routeInstrumentToInsert?.(instrumentData.id, created.id);
    }
  });

  return (
    <div className="instrument-effects-panel">
      <div className="instrument-effects-panel__banner">
        <div className="instrument-effects-panel__banner-info">
          <div className="instrument-effects-panel__banner-title">
            <SlidersHorizontal size={15} />
            <span>{t('instEd.fxTitle')}</span>
          </div>
          <p className="instrument-effects-panel__hint">{t('instEd.fxHint')}</p>
        </div>

        <div className="instrument-effects-panel__routing-pill">
          <span>{t('instEd.fxRoutedTo')}:</span>
          <strong>{mixerTrack?.name || 'Master'}</strong>
        </div>

        {isRoutedToMaster && (
          <button
            type="button"
            className="instrument-effects-panel__isolate-btn"
            onClick={handleCreateDedicatedChannel}
            title={t('instEd.fxIsolateHint')}
          >
            <Sparkles size={13} />
            <span>{t('instEd.fxIsolate')}</span>
          </button>
        )}
      </div>

      {/* Live Working AI-Badged Effects Rack */}
      <div className="instrument-effects-panel__rack-host">
        <EffectsRack track={mixerTrack} />
      </div>
    </div>
  );
};

export default InstrumentEffectsPanel;
