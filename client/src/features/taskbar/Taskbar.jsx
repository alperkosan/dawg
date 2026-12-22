import React from 'react';
import { BrandIcon } from '@/components/icons/BrandIcons';
import { panelIcon, panelTitle } from '@/config/panelDefinitions';
import { useLocale } from '@/store/useLocaleStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { useMixerStore } from '@/store/useMixerStore';
import { getPlate } from '@/components/plugins/kit/plates';

function Taskbar() {
  const { t, locale } = useLocale();
  const minimizedPanels = usePanelsStore(state => state.minimizedPanels);
  const handleRestore = usePanelsStore(state => state.handleRestore);

  const tracks = useMixerStore(state => state.mixerTracks);
  const effectOf = (panel) => tracks.find(t => t.id === panel.trackId)?.insertEffects?.find(fx => fx.id === panel.effectId);

  if (!minimizedPanels || minimizedPanels.length === 0) {
    return null;
  }

  return (
    <div className="taskbar">
      {minimizedPanels.map((panel) => {
        const { id } = panel;
        const title = panelTitle(panel, t);
        const effect = panel.type === 'plugin' ? effectOf(panel) : null;
        if (panel.type === 'plugin' && !effect) return null; // plugin silinmiş
        return (
          <button
            key={id}
            onClick={() => handleRestore(id)}
            className="taskbar__item"
            title={locale === 'tr' ? `Geri aç: ${title}` : `Restore ${title}`}
          >
            {effect ? <span className="taskbar__paint" style={{ background: getPlate(effect.type).paint }} /> : <BrandIcon name={panelIcon(id)} size={16} />}
            <span className="truncate">{title}</span>
          </button>
        );
      })}
    </div>
  );
}

export default Taskbar;
