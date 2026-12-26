import React, { memo } from 'react';
import { dbToPosition } from '@/lib/utils/levelScale';

/** A few levels are enough to read by; only 0 dB is named. */
const FADER_MARKS = [0, -6, -12, -24];

/** dB marks between a fader and its meter. Both use levelScale over its full range, so one set reads for both. */
export const FaderScale = memo(() => (
  <div className="mixer-channel-2__scale" aria-hidden="true">
    {FADER_MARKS.map((db) => (
      <div
        key={db}
        className="mixer-channel-2__scale-mark"
        data-db={db}
        style={{ bottom: `${dbToPosition(db) * 100}%` }}
      >
        {db === 0 && <span>0</span>}
      </div>
    ))}
  </div>
));

FaderScale.displayName = 'FaderScale';
