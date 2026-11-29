import React, { useMemo } from 'react';
import { ChannelMeter } from './ChannelMeter';

export const MixerPrimaryMeter = ({ activeTrack, masterTrack }) => {
  const displayTrack = useMemo(() => {
    return activeTrack || masterTrack;
  }, [activeTrack, masterTrack]);

  return (
    <div className="mixer-primary-meter">
      <div className="mixer-primary-meter__meter-shell">
        <div className="mixer-primary-meter__header">
          <span
            className="mixer-primary-meter__dot"
            style={{ backgroundColor: displayTrack?.color || 'var(--zenith-accent-warm)' }}
          />
          <span className="mixer-primary-meter__nameplate" title={displayTrack?.name || 'Master'}>
            {displayTrack?.name || 'Master'}
          </span>
        </div>
        {displayTrack ? (
          <div className="mixer-primary-meter__meter">
            <ChannelMeter
              trackId={displayTrack.id}
              isVisible
              className="channel-meter--inspector"
            />
          </div>
        ) : (
          <div className="mixer-primary-meter__empty" />
        )}
      </div>
    </div>
  );
};
