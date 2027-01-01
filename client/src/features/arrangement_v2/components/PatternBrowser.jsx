/**
 * 🎹 PATTERN BROWSER
 *
 * Pattern and Audio library browser for ArrangementV2
 * - Lists all available patterns
 * - Lists project-generated audio (frozen patterns, stems, bounces)
 * - Drag & drop to arrangement
 * - Tabbed interface: Patterns | Audio
 */

import React, { useCallback, useMemo, useState } from 'react';
import { AudioWaveform, Plus, Search, Loader2 } from 'lucide-react';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useProjectAudioStore } from '@/store/useProjectAudioStore';
import { channelFromAsset } from '@/lib/audio/sampleChannel';
import { apiClient } from '@/services/api.js';
import ChannelContextMenu from '@/components/ChannelContextMenu';
import { NameField } from '@/components/common/NameField';
import { useArrangementTexts } from '../arrangementTexts';
import './PatternBrowser.css';

export function PatternBrowser({
  onQuickInsertPattern,
  onQuickInsertAudio,
  onRenderPattern,
  renderingPatternId = null,
  isConsolidating = false
}) {
  const { browser: t, span } = useArrangementTexts();
  const [activeTab, setActiveTab] = useState('patterns');
  const [searchQuery, setSearchQuery] = useState('');

  const patterns = useArrangementStore(state => state.patterns);
  const patternOrder = useArrangementStore(state => state.patternOrder);
  const activePatternId = useArrangementStore(state => state.activePatternId);
  const setActivePatternId = useArrangementStore(state => state.setActivePatternId);
  const createPattern = useArrangementStore(state => state.createPattern);
  const renamePattern = useArrangementStore(state => state.renamePattern);

  // Samples are now stored as array - stable reference
  const allSamples = useProjectAudioStore(state => state.samples);
  const audioSamples = useMemo(() => allSamples.filter(s => !s.metadata?.partOf), [allSamples]); // a part belongs to its clip

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const handleDragStart = (e, patternId) => {
    e.stopPropagation();
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData('application/x-dawg-pattern', patternId);
    // Expose dragging metadata on window so dragover preview can show real name & length!
    const p = patterns[patternId];
    if (typeof window !== 'undefined' && p) {
      window.__dawgDraggingClip = {
        type: 'pattern',
        patternId,
        name: p.name,
        durationBeats: (p.settings?.length || p.length || 64) / 4
      };
    }
  };

  const handleAudioDragStart = (e, sample) => {
    e.stopPropagation();
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData('application/x-dawg-audio', sample.assetId);
    if (typeof window !== 'undefined' && sample) {
      window.__dawgDraggingClip = {
        type: 'audio',
        assetId: sample.assetId,
        name: sample.name,
        durationBeats: sample.durationBeats || 4
      };
    }
  };

  const toSampler = async ({ assetId, name }) => {
    if (!await channelFromAsset(assetId, { name })) apiClient.showToast(t.soundMissing, 'info');
  };

  // As in the picker of FL
  const [menu, setMenu] = useState(null);
  const [naming, setNaming] = useState(null); // the pattern whose name is being written
  const closeMenu = useCallback(() => setMenu(null), []);
  const openMenu = (e, patternId, disabled) => {
    e.preventDefault();
    e.stopPropagation();
    const render = (how) => () => onRenderPattern(patternId, { ...how, onDone: () => setActiveTab('audio') });
    setMenu({ x: e.clientX, y: e.clientY, options: [
      { label: t.rename, action: () => setNaming(patternId) },
      ...(onRenderPattern ? [{ type: 'separator' },
      { label: t.quickRender, disabled, action: render({}) },
      { label: t.render, disabled, action: render({ ask: true }) },
      { label: t.renderReplace, disabled, action: render({ ask: true, replace: true }) }] : [])
    ] });
  };

  const handleDragEnd = () => {
    if (typeof window !== 'undefined') {
      window.__dawgDraggingClip = null;
    }
  };

  const filteredPatternIds = patternOrder.filter(id => {
    const p = patterns[id];
    if (!p) return false;
    if (!normalizedQuery) return true;
    return (p.name || id).toLowerCase().includes(normalizedQuery);
  });

  const filteredSamples = audioSamples.filter(sample => {
    if (!normalizedQuery) return true;
    return (sample.name || '').toLowerCase().includes(normalizedQuery);
  });

  return (
    <div
      className="pattern-browser"
      style={{ pointerEvents: 'auto' }}
    >
      <div className="pattern-browser-header">
        <div className="pattern-browser-tabs">
          <button
            className={`pattern-browser-tab ${activeTab === 'patterns' ? 'active' : ''}`}
            onClick={() => setActiveTab('patterns')}
          >
            {t.patterns}
          </button>
          <button
            className={`pattern-browser-tab ${activeTab === 'audio' ? 'active' : ''}`}
            onClick={() => setActiveTab('audio')}
          >
            {t.audio}{audioSamples.length > 0 ? ` (${audioSamples.length})` : ''}
          </button>
        </div>

        <div className="pattern-browser-search-row">
          <div className="pattern-browser-search">
            <Search size={12} />
            <input
              type="text"
              placeholder={activeTab === 'patterns' ? t.findPattern : t.findAudio}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          {activeTab === 'patterns' && (
            <button
              type="button"
              className="pattern-browser-add-btn"
              onClick={() => createPattern?.()}
              title={t.create}
            >
              <Plus size={14} />
            </button>
          )}
        </div>
      </div>

      <div className="pattern-browser-list">
        {activeTab === 'patterns' ? (
          filteredPatternIds.map(patternId => {
            const pattern = patterns[patternId];
            if (!pattern) return null;

            const noteCount = Object.values(pattern.data || {})
              .reduce((sum, notes) => sum + (Array.isArray(notes) ? notes.length : 0), 0);
            const steps = pattern.settings?.length || pattern.length || 64;
            const isActive = patternId === activePatternId;

            return (
              <div
                key={patternId}
                className={`pattern-browser-item ${isActive ? 'active' : ''}`}
                draggable={naming !== patternId}
                onClick={() => setActivePatternId?.(patternId)}
                onDoubleClick={() => onQuickInsertPattern?.(patternId)}
                onDragStart={(e) => handleDragStart(e, patternId)}
                onDragEnd={handleDragEnd}
                onContextMenu={(e) => openMenu(e, patternId, isConsolidating || noteCount === 0)}
                title={`${t.insertHint}\n${t.menuHint}`}
              >
                <div className="pattern-icon">🎹</div>
                <div className="pattern-info">
                  {naming === patternId ? (
                    <NameField className="pattern-name-input" name={pattern.name || ''} label={t.rename} onDone={(name) => {
                      if (name) renamePattern(patternId, name, { step: true });
                      setNaming(null);
                    }} />
                  ) : <div className="pattern-name">{pattern.name}</div>}
                  <div className="pattern-details">
                    {t.patternInfo(noteCount, steps / 4)}
                  </div>
                </div>
                {renderingPatternId === patternId && <Loader2 size={12} className="pattern-browser-spin" />}
              </div>
            );
          })
        ) : (
          filteredSamples.length > 0 ? (
            filteredSamples.map(sample => (
              <div
                key={sample.id}
                className="pattern-browser-item"
                draggable
                onDoubleClick={() => onQuickInsertAudio?.(sample)}
                onDragStart={(e) => handleAudioDragStart(e, sample)}
                onDragEnd={handleDragEnd}
                title={t.insertHint}
              >
                <div className="pattern-icon">
                  {sample.type === 'stem' ? '🎚️' : '🔊'}
                </div>
                <div className="pattern-info">
                  <div className="pattern-name">{sample.name}</div>
                  <div className="pattern-details">
                    {[sample.durationBeats > 0 && span(sample.durationBeats), t.kinds[sample.type]].filter(Boolean).join(', ')}
                  </div>
                </div>
                <button
                  type="button"
                  className="pattern-browser-render-btn"
                  onClick={(e) => { e.stopPropagation(); toSampler(sample); }}
                  onDoubleClick={(e) => e.stopPropagation()}
                  title={t.toSampler}
                  aria-label={t.toSampler}
                >
                  <AudioWaveform size={12} />
                </button>
              </div>
            ))
          ) : (
            <div className="pattern-browser-empty">
              <p>{audioSamples.length > 0 ? t.noMatch : t.empty}</p>
              {audioSamples.length === 0 && <p className="pattern-browser-empty-hint">{t.emptyHint}</p>}
            </div>
          )
        )}
      </div>
      {menu && <ChannelContextMenu {...menu} onClose={closeMenu} />}
    </div>
  );
}
