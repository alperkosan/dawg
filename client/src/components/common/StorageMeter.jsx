/** How full something with a limit is, said before the limit is hit: quietly at first, then as a warning. */
import React from 'react';
import { formatBytes, fullness } from '../../lib/utils/formatBytes';
import { useLocale } from '../../store/useLocaleStore';
import './StorageMeter.css';

/** @param {string} [note] What to do about it, when that is not to delete sounds */
export default function StorageMeter({ label, used, limit, note, className = '' }) {
  const { t, locale } = useLocale();
  const state = fullness(used, limit);
  const size = (bytes) => formatBytes(bytes, locale);
  return (
    <div className={`storage-meter storage-meter--${state} ${className}`} role="meter" aria-label={label}
      aria-valuemin={0} aria-valuemax={limit} aria-valuenow={Math.min(used, limit)} aria-valuetext={`${size(used)} / ${size(limit)}`}>
      <div className="storage-meter__line">
        <span>{label}</span>
        <span className="storage-meter__numbers">{size(used)} / {size(limit)}</span>
      </div>
      <div className="storage-meter__bar"><span style={{ width: `${Math.min(100, (used / limit) * 100)}%` }} /></div>
      {state !== 'roomy' && (
        <p>{note || t(state === 'full' ? 'storage.full' : 'storage.nearly', { left: size(Math.max(0, limit - used)) })}</p>
      )}
    </div>
  );
}
