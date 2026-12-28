/** The automation of the open channel in this pattern, one lane at a time. */
import React, { useState } from 'react';
import { AutomationLaneEditor } from '@/components/automation/AutomationLaneEditor';
import { useAutomationLane, useDrawnLanes } from '@/hooks/useAutomationLane';
import { getAutomationManager } from '@/lib/automation/AutomationManager';
import { WORKING_LANES } from '@/lib/automation/automationValues';
import { useLocale } from '@/store/useLocaleStore';
import './CCLanes.css';

const KEYBOARD_WIDTH = 80;

function CCLanes({ patternId, instrumentId, dimensions, viewport, activeTool, snapValue, onScroll }) {
  const { t } = useLocale();
  const drawn = useDrawnLanes(patternId, instrumentId);
  const [chosen, setChosen] = useState(null);
  const lane = chosen ?? drawn[0] ?? 7;
  const { points, setPoints, commit } = useAutomationLane(patternId, instrumentId, lane);
  // Lanes that do nothing are only listed when an older project has something in them
  const lanes = [...WORKING_LANES, ...drawn.filter((id) => !WORKING_LANES.includes(id))];
  const nameOf = (id) => (WORKING_LANES.includes(id) || id === 'aftertouch'
    ? t(`auto.${id}`)
    : getAutomationManager().getPresetByCC(id)?.name || `CC${id}`);

  return (
    <div className="cc-lanes" onWheel={(e) => { if (!e.defaultPrevented) onScroll?.(e.deltaX, e.deltaY); }}>
      <div className="cc-lanes-header" role="group" aria-label={t('auto.title')}>
        <span className="cc-lanes-label">{t('auto.title')}</span>
        {lanes.map((id) => (
          <button key={id} type="button" className="cc-lane-tab" aria-pressed={id === lane} data-drawn={drawn.includes(id) || undefined} onClick={() => setChosen(id)}>
            {nameOf(id)}
          </button>
        ))}
        {points.length > 0 && (
          <button type="button" className="cc-lane-tab cc-lane-clear" onClick={() => commit(points, [])}>{t('auto.clear')}</button>
        )}
      </div>
      <div className="cc-lanes-editor">
        <AutomationLaneEditor
          ccNumber={lane}
          points={points}
          setPoints={setPoints}
          commit={commit}
          stepWidth={dimensions?.stepWidth || 1}
          scrollX={viewport.scrollX}
          offsetX={KEYBOARD_WIDTH}
          snapValue={snapValue}
          activeTool={activeTool}
        />
        <div className="cc-lanes-scale" aria-hidden="true" />
        {points.length === 0 && <span className="cc-lanes-empty">{t('auto.empty')}</span>}
      </div>
    </div>
  );
}

export default React.memo(CCLanes);
