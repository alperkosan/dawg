import React, { useEffect, useMemo, useState } from 'react';
import { Volume1, Volume2, VolumeX } from 'lucide-react';
import { BrandIcon } from '@/components/icons/BrandIcons';
import { nameFromFile } from '@/config/instrumentNames';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useLocale } from '@/store/useLocaleStore';
import { prepareSound, useSoundPreviewStore } from '@/store/useSoundPreviewStore';

const wholeAsked = (e) => e.ctrlKey || e.metaKey || e.altKey;

/** The outline of a sound as one shape, mirrored around the middle; 100 high */
const outline = (wave) => {
  const point = (peak, i, side) => `${i} ${50 + side * Math.max(1, peak * 47)}`;
  const top = wave.map((peak, i) => point(peak, i, -1));
  const bottom = wave.map((peak, i) => point(peak, i, 1)).reverse();
  return `M${[...top, ...bottom].join('L')}Z`;
};

/** @param heard drawn again once it plays: a load that failed may have worked on the next press */
function useWave(url, heard) {
  const [drawn, setDrawn] = useState({});
  useEffect(() => {
    if (!url) return undefined;
    let current = true;
    prepareSound(url).then((wave) => current && setDrawn({ url, wave }), () => {}); // a failure is told on the press
    return () => { current = false; };
  }, [url, heard]);
  return drawn.url === url ? drawn.wave : null;
}

function Volume() {
  const { t } = useLocale();
  const volume = useSoundPreviewStore((state) => state.volume);
  const setVolume = useSoundPreviewStore((state) => state.setVolume);
  const Icon = volume === 0 ? VolumeX : volume < 50 ? Volume1 : Volume2;
  return (
    <label className="sound-preview__volume" title={`${t('browser.listenVolume')}: ${volume}%`}>
      <Icon size={16} aria-hidden="true" />
      <input
        type="range"
        min="0"
        max="100"
        value={volume}
        aria-label={t('browser.listenVolume')}
        onChange={(e) => setVolume(Number(e.target.value))}
      />
    </label>
  );
}

export function FileBrowserPreview({ fileNode }) {
  const { t } = useLocale();
  const handleAddNewInstrument = useInstrumentsStore((state) => state.handleAddNewInstrument);
  const { url: heard, status, run, seconds, duration, play, stop } = useSoundPreviewStore();
  const file = fileNode?.type === 'file' && fileNode.url ? fileNode : null;
  const isThis = Boolean(file) && heard === file.url;
  const wave = useWave(file?.url, isThis && status === 'playing');
  const shape = useMemo(() => wave && outline(wave), [wave]);

  // The library closes, or the studio is left: a sound does not go on without it
  useEffect(() => stop, [stop]);

  const isActive = status === 'playing' || status === 'loading';
  const listen = (e) => play(file.url, { whole: wholeAsked(e) });

  return (
    <div className="sound-preview">
      {file ? (
        <>
          <div className="sound-preview__head">
            <span className="sound-preview__name" title={file.name}>{nameFromFile(file.name)}</span>
            <button type="button" className="sound-preview__add"
              onClick={() => handleAddNewInstrument({ name: file.name, url: file.url })}>
              + {t('browser.add')}
            </button>
          </div>
          <button type="button" className="sound-preview__wave" title={t('browser.listen')} aria-label={t('browser.listen')} onClick={listen}>
            {isThis && status === 'failed' ? t('browser.listenFailed')
              : shape && <svg viewBox={`0 0 ${wave.length - 1} 100`} preserveAspectRatio="none" aria-hidden="true"><path d={shape} /></svg>}
            {isThis && status === 'playing' && duration > 0 && (
              <i key={run} className="sound-preview__head-line"
                style={{ animationDuration: `${seconds}s`, '--end': `${(seconds / duration) * 100}%` }} />
            )}
          </button>
        </>
      ) : <p className="sound-preview__hint">{t('library.pickFile')}</p>}
      <div className="sound-preview__foot">
        <button type="button" className="sound-preview__toggle" disabled={!isActive && !file}
          title={t(isActive ? 'browser.stop' : 'browser.listen')} aria-label={t(isActive ? 'browser.stop' : 'browser.listen')}
          onClick={isActive ? stop : listen}>
          <BrandIcon name={isActive ? 'stop' : 'play'} size={14} />
        </button>
        <Volume />
      </div>
    </div>
  );
}
