/** How full something with a limit is, said before the limit is hit: quietly at first, then as a warning. */
import React from 'react';
import { formatBytes } from '../../lib/utils/formatBytes';
import { useLocale } from '../../store/useLocaleStore';
import './StorageMeter.css';

const NEARLY = 0.8;

export const fullness = (used, limit) => (used >= limit ? 'full' : used >= limit * NEARLY ? 'nearly' : 'roomy');

export default function StorageMeter({ label, used, limit, className = '' }) {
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
        <p>{t(state === 'full' ? 'storage.full' : 'storage.nearly', { left: size(Math.max(0, limit - used)) })}</p>
      )}
    </div>
  );
}
