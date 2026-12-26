import React, { useContext, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronLeft, ChevronRight, Copy, Maximize2, Minimize2, Minus, Power, Redo2, RotateCcw, Trash2, Undo2, X } from 'lucide-react';
import '@fontsource-variable/archivo/wdth.css';
import './kit.css';
import { WindowFrameContext } from '@/components/layout/WindowFrameContext';
import ShortcutManager, { SHORTCUT_PRIORITY } from '@/lib/core/ShortcutManager';
import { useMixerStore } from '@/store/useMixerStore';
import { useLocale } from '@/store/useLocaleStore';
import { BONE, INK } from './plates';

const Mark = () => (
  <svg className="fp-mark" viewBox="2 4 29 23" aria-label="DAWG">
    <rect x="2" y="13.5" width="2.3" height="5" />
    <rect x="5.8" y="9.8" width="2.3" height="12.4" />
    <rect x="9.6" y="6.2" width="2.3" height="19.6" />
    <path d="M13.5 26.2V4.5L18.6 10L21.4 6.4V11.4L30.2 15.8L28 19.2H21.4L17.2 26.2H13.5Z" />
    <polygon className="fp-mark__eye" points="19.2,13 23.2,14.3 20.4,15.5" />
  </svg>
);

/** The name on the plate. Instruments can be renamed in place. */
function Name({ p }) {
  const [text, setText] = useState(null);
  const { t } = useLocale();
  if (!p.rename) return <h2>{p.plate.name}</h2>;
  const commit = () => {
    if (text.trim() && text.trim() !== p.plate.name) p.rename(text.trim());
    setText(null);
  };
  if (text === null) return <h2><button type="button" className="fp-name fp-nodrag" title={t('plate.rename')} onClick={() => setText(p.plate.name)}>{p.plate.name}</button></h2>;
  return (
    <input className="fp-name fp-nodrag" autoFocus value={text} aria-label={t('plate.rename')} size={Math.max(6, text.length)}
      onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') setText(null);
      }} />
  );
}

function PresetMenu({ p, anchor, onClose }) {
  const { t } = useLocale();
  const ref = useRef(null);
  const [query, setQuery] = useState('');
  const [name, setName] = useState('');
  const rect = anchor.getBoundingClientRect();
  const below = window.innerHeight - rect.bottom - 16;
  const up = below < 260 && rect.top > below;
  const width = 300;

  useEffect(() => {
    const close = (e) => {
      if (e.type === 'keydown' ? e.key === 'Escape' : !ref.current?.contains(e.target) && !anchor.contains(e.target)) onClose();
    };
    document.addEventListener('pointerdown', close, true);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close, true);
      document.removeEventListener('keydown', close);
    };
  }, [anchor, onClose]);

  const match = (x) => `${x.name} ${x.category || ''} ${(x.tags || []).join(' ')}`.toLowerCase().includes(query.toLowerCase());
  const groups = {};
  p.presets.user.filter(match).forEach((x) => { (groups[t('plate.yours')] ||= []).push({ ...x, mine: true }); });
  p.presets.factory.filter(match).forEach((x) => { (groups[x.category || 'Factory'] ||= []).push(x); });

  return createPortal(
    <div
      ref={ref} className="fp-menu" role="dialog" aria-label={t('plate.presets')}
      style={{
        width,
        left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
        maxHeight: Math.min(440, up ? rect.top - 16 : below),
        ...(up ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }),
      }}
      onKeyDown={(e) => e.key !== 'Escape' && e.stopPropagation()}
    >
      <input className="fp-menu__search" autoFocus placeholder={t('plate.find')} aria-label={t('plate.find')}
        value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="fp-menu__list">
        {Object.entries(groups).map(([group, items]) => (
          <section key={group}>
            <h4>{group}</h4>
            {items.map((x) => (
              <div key={x.id} className="fp-menu__item" data-current={x.id === p.presetId || undefined}>
                <button type="button" title={x.description} onClick={() => { p.loadPreset(x); onClose(); }}>{x.name}</button>
                {x.mine && (
                  <button type="button" className="fp-icon" title={`${t('plate.delete')}: ${x.name}`} onClick={() => p.deletePreset(x.id)}>
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            ))}
          </section>
        ))}
        {!Object.keys(groups).length && <p>{query ? `${t('plate.noMatch')} “${query}”` : t('plate.empty')}</p>}
      </div>
      <form className="fp-menu__save" onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim()) return;
        await p.savePreset(name.trim());
        onClose();
      }}>
        <input placeholder={t('plate.saveAs')} aria-label={t('plate.presetName')} value={name} onChange={(e) => setName(e.target.value)} />
        <button type="submit" disabled={!name.trim()}>{t('plate.save')}</button>
      </form>
      {p.packs && (
        <div className="fp-menu__packs">
          <label>{t('plate.openPack')}<input type="file" accept=".dawgpack,.json" onChange={async (e) => {
            const [file] = e.target.files;
            if (!file) return;
            await p.packs.open(file);
            onClose();
          }} /></label>
          <button type="button" disabled={!(p.packs.count ?? p.presets.user.length)} title={t('plate.packHint')} onClick={() => { p.packs.save(); onClose(); }}>{t('plate.savePack')}</button>
          {p.packs.share && <button type="button" onClick={() => { p.packs.share(); onClose(); }}>{t('plate.share')}</button>}
        </div>
      )}
    </div>,
    document.body
  );
}

/**
 * The plugin window: painted plate, header, screen, deck.
 *
 *   <Faceplate plugin={p} screen={<Screen .../>}> ...Groups of controls... </Faceplate>
 *   pages: [{ id, label, content }] instead of children when secondary controls need their own page;
 *     a page with a `screen` shows that instead of the common one.
 *   footer: a strip under the deck, such as a keyboard.
 */
export function Faceplate({ plugin: p, screen, children, pages, footer, tools }) {
  const { t } = useLocale();
  const frame = useContext(WindowFrameContext);
  const presetButton = useRef(null);
  const track = useMixerStore((s) => s.mixerTracks.find((t) => t.id === p.trackId)?.name);
  const [menu, setMenu] = useState(false);
  const [page, setPage] = useState(pages?.[0]?.id);
  const current = pages?.find((x) => x.id === page) || pages?.[0];
  const ink = p.plate.dark ? BONE : INK;

  // The arrangement takes undo and Delete before any window sees them, so claim them for keys pressed in here.
  // Below SYSTEM, so a plugin can still give Delete its own meaning.
  const plate = useRef(null);
  const latest = useRef(p);
  latest.current = p;
  const open = useRef(menu);
  open.current = menu;
  const close = useRef(null);
  close.current = frame?.onClose;
  const id = useId();
  useEffect(() => {
    ShortcutManager.registerContext(`Plugin_${id}`, SHORTCUT_PRIORITY.SYSTEM - 1, {
      onKeyDown: (e) => {
        if (!plate.current?.contains(e.target) || e.target.tagName === 'SELECT') return false;
        if (e.key === 'Delete' || e.key === 'Backspace') return true;
        if (e.key === 'Escape' && latest.current.cancel?.()) return true;
        if (e.key === 'Escape' && !open.current) {
          close.current?.();
          return true;
        }
        if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z') return false;
        e.preventDefault();
        latest.current[e.shiftKey ? 'redo' : 'undo']();
        return true;
      }
    });
    return () => ShortcutManager.unregisterContext(`Plugin_${id}`);
  }, [id]);

  return (
    <div
      className="fp" data-bypass={p.bypass || undefined} data-dark={p.plate.dark || undefined} tabIndex={-1} ref={plate}
      style={{ '--plate': p.plate.paint, '--ink': ink }}
      onKeyDown={(e) => {
        if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z' || /INPUT|SELECT/.test(e.target.tagName)) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey) p.redo(); else p.undo();
      }}
    >
      <header className="fp-head fp-drag" onDoubleClick={(e) => !e.target.closest('.fp-nodrag') && frame?.onMaximize()}>
        <button type="button" className="fp-power fp-nodrag" aria-pressed={!p.bypass} onClick={p.toggleBypass}
          title={t(p.rename ? (p.bypass ? 'plate.unmute' : 'plate.mute') : (p.bypass ? 'plate.on' : 'plate.bypass'))}>
          <Power size={15} strokeWidth={2.5} />
        </button>
        {p.icon || <Mark />}
        <Name p={p} />
        {p.engine && <span className="fp-track">{p.engine}</span>}
        {track && track !== p.plate.name && <span className="fp-track">{track}</span>}

        <div className="fp-preset fp-nodrag">
          <button type="button" className="fp-icon" title={t('plate.prev')} onClick={() => p.stepPreset(-1)}><ChevronLeft size={16} /></button>
          <button type="button" className="fp-preset__name" ref={presetButton} aria-expanded={menu} title={t('plate.presets')} onClick={() => setMenu(!menu)}>
            <span>{p.presetName}{p.edited && ' *'}</span><ChevronDown size={14} aria-hidden="true" />
          </button>
          <button type="button" className="fp-icon" title={t('plate.next')} onClick={() => p.stepPreset(1)}><ChevronRight size={16} /></button>
        </div>
        {menu && presetButton.current && <PresetMenu p={p} anchor={presetButton.current} onClose={() => setMenu(false)} />}

        <div className="fp-tools fp-nodrag">
          {p.actions}
          <button type="button" className="fp-icon" title={t('plate.undo')} disabled={!p.canUndo} onClick={p.undo}><Undo2 size={15} /></button>
          <button type="button" className="fp-icon" title={t('plate.redo')} disabled={!p.canRedo} onClick={p.redo}><Redo2 size={15} /></button>
          <button type="button" className="fp-icon" title={t('plate.reset')} onClick={p.reset}><RotateCcw size={14} /></button>
          <div className="fp-ab" role="radiogroup" aria-label={t('plate.compare')}>
            {['A', 'B'].map((s) => (
              <button key={s} type="button" role="radio" aria-checked={p.slot === s} title={`${t('plate.compare')} ${s}`} onClick={() => p.compare(s)}>{s}</button>
            ))}
          </div>
          <button type="button" className="fp-icon" title={`${t('plate.copy')}: ${p.slot} → ${p.slot === 'A' ? 'B' : 'A'}`} onClick={p.copySlot}><Copy size={14} /></button>
        </div>

        {frame && (
          <div className="fp-window fp-nodrag">
            <button type="button" className="fp-icon" title={t('plate.minimize')} onClick={frame.onMinimize}><Minus size={16} /></button>
            <button type="button" className="fp-icon" title={t(frame.isMaximized ? 'plate.restore' : 'plate.maximize')} onClick={frame.onMaximize}>
              {frame.isMaximized ? <Minimize2 size={14} /> : <Maximize2 size={13} />}
            </button>
            <button type="button" className="fp-icon" title={t('plate.close')} onClick={frame.onClose}><X size={17} /></button>
          </div>
        )}
      </header>

      {current?.screen || screen}

      <div className="fp-deck">
        {pages && (
          <div className="fp-pages">
            <nav className="fp-pages" role="tablist">
              {pages.map((x) => (
                <button key={x.id} type="button" role="tab" aria-selected={x === current} onClick={() => setPage(x.id)}>
                  {x.label}{x.on && <i aria-label="on" />}
                </button>
              ))}
            </nav>
            {tools}
          </div>
        )}
        <div className="fp-deck__row">{pages ? current?.content : children}</div>
      </div>
      {footer}
    </div>
  );
}
