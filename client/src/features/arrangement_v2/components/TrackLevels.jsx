/** Volume and pan of a track header: the fader its sound goes through, see trackSound.js. */
import React from 'react';
import { SlidersVertical } from 'lucide-react';
import { Slider } from '@/components/controls/base/Slider';
import { openAutomationMenu } from '@/components/automation/openMenu';
import { U } from '@/components/plugins/kit/units';
import { useHeard } from '@/lib/automation/heard';
import { targetOf } from '@/lib/automation/targets';
import { MixerService } from '@/lib/services/MixerService';
import { MIN_DB, MAX_DB, dbToPosition, positionToDb } from '@/lib/utils/levelScale';
import { useLocale } from '@/store/useLocaleStore';
import { useMixerStore } from '@/store/useMixerStore';
import { mixerStep } from '@/store/mixerHistory';
import { usePanelsStore } from '@/store/usePanelsStore';
import { useArrangementTexts } from '../arrangementTexts';

const TRACK_MAX = 20 * Math.log10(2); // dB: a track by itself goes up to twice as loud
const toDb = (gain) => (gain > 0 ? Math.max(MIN_DB, 20 * Math.log10(gain)) : MIN_DB);
const toGain = (db) => (db <= MIN_DB ? 0 : Math.min(2, 10 ** (db / 20)));
const dbText = (db) => (db <= MIN_DB + 0.5 ? '-∞' : `${db > 0.04 ? '+' : ''}${(Math.abs(db) < 0.05 ? 0 : db).toFixed(1)}`);
const panText = (pan) => { const n = Math.round(pan * 100); return n === 0 ? 'C' : `${n > 0 ? 'R' : 'L'}${Math.abs(n)}`; };

function Levels({ volume, pan, max, onVolume, onPan, title, onVolumeMenu, onPanMenu }) {
  const t = useArrangementTexts().track;
  return (
    <>
      <div className="arr-v2-track-control arr-v2-track-control--volume" title={title} onContextMenu={onVolumeMenu} onDoubleClick={(e) => e.stopPropagation()}>
        <label className="arr-v2-track-control-label">{t.volume}</label>
        <Slider
          value={dbToPosition(volume, MIN_DB, max)}
          min={0}
          max={1}
          defaultValue={dbToPosition(0, MIN_DB, max)}
          onChange={(at) => onVolume(Math.round(positionToDb(at, MIN_DB, max) * 10) / 10)}
          width={60}
          showValue={false}
          wheel={false}
          className="arr-v2-track-volume-slider"
        />
        <span className="arr-v2-track-control-value">{dbText(volume)}</span>
      </div>
      <div className="arr-v2-track-control arr-v2-track-control--pan" title={title} onContextMenu={onPanMenu} onDoubleClick={(e) => e.stopPropagation()}>
        <label className="arr-v2-track-control-label">{t.pan}</label>
        <Slider
          value={pan}
          min={-1}
          max={1}
          step={0.01}
          defaultValue={0}
          bipolar
          centerDetent
          onChange={onPan}
          width={60}
          showValue={false}
          wheel={false}
          className="arr-v2-track-pan-slider"
        />
        <span className="arr-v2-track-control-value">{panText(pan)}</span>
      </div>
    </>
  );
}

/** The fader of the mixer channel itself, moved and written the way the mixer does it. */
function ChannelLevels({ channelId }) {
  const t = useArrangementTexts().track;
  const { t: word } = useLocale();
  const channel = useMixerStore((state) => state.mixerTracks.find((track) => track.id === channelId));
  const place = { kind: 'channel', channelId, owner: channel?.name || channelId };
  const volumeTarget = targetOf({ ...place, key: 'volume' }, { label: word('auto.volume'), min: MIN_DB, max: MAX_DB, curve: 'fader', unit: U.db });
  const panTarget = targetOf({ ...place, key: 'pan' }, { label: word('auto.pan'), min: -1, max: 1, unit: U.pan });
  const volume = useHeard(volumeTarget, channel?.volume ?? 0), pan = useHeard(panTarget, channel?.pan ?? 0);
  if (!channel) return null;
  const { handleMixerParamChange } = useMixerStore.getState();
  const menu = (target, own) => (e) => { e.stopPropagation(); openAutomationMenu(e, target, own); };
  return (
    <Levels
      volume={volume}
      pan={pan}
      max={MAX_DB}
      title={t.channel(channel.name || channelId)}
      onVolume={(db) => { MixerService.setTrackVolume(channelId, db); mixerStep({ what: 'volume', id: channelId, held: true }, () => handleMixerParamChange(channelId, 'volume', db)); }}
      onPan={(value) => { MixerService.setTrackPan(channelId, value); mixerStep({ what: 'pan', id: channelId, held: true }, () => handleMixerParamChange(channelId, 'pan', value)); }}
      onVolumeMenu={menu(volumeTarget, channel.volume ?? 0)}
      onPanMenu={menu(panTarget, channel.pan ?? 0)}
    />
  );
}

/** Several channels have no one fader. The mixer has them all. */
function ManyChannels({ channels }) {
  const t = useArrangementTexts().track;
  const names = useMixerStore((state) => channels.map((id) => state.mixerTracks.find((track) => track.id === id)?.name || (id === 'master' ? 'Master' : id)).join(', '));
  const open = (e) => {
    e.stopPropagation();
    useMixerStore.getState().setActiveChannelId(channels[0]);
    usePanelsStore.getState().openPanel('mixer');
  };
  return (
    <div className="arr-v2-track-control arr-v2-track-control--volume">
      <button type="button" className="arr-v2-track-channels" onClick={open} onDoubleClick={(e) => e.stopPropagation()} title={t.openMixer(names)}>
        <SlidersVertical size={12} aria-hidden="true" />
        <span>{t.channels(channels.length)}</span>
      </button>
    </div>
  );
}

export function TrackLevels({ track, sound, onUpdate }) {
  const t = useArrangementTexts().track;
  if (!sound || sound.kind === 'none') return null;
  if (sound.kind === 'channel') return <ChannelLevels channelId={sound.channels[0]} />;
  if (sound.kind === 'several') return <ManyChannels channels={sound.channels} />;
  return (
    <Levels
      volume={toDb(track.volume ?? 1)}
      pan={track.pan ?? 0}
      max={TRACK_MAX}
      title={sound.channels.length ? t.ownPart : t.own}
      onVolume={(db) => onUpdate?.({ volume: toGain(db) })}
      onPan={(pan) => onUpdate?.({ pan })}
    />
  );
}
