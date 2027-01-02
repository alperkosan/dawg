/**
 * PlaylistSelector - The member's playlists: which of them hold this song, and making, renaming and deleting them
 */

import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Plus, Search, Check, Edit2, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import ConfirmationModal from '@/components/common/ConfirmationModal';
import { apiClient, failureReason } from '@/services/api.js';
import { useLocale } from '@/store/useLocaleStore';
import './PlaylistSelector.css';

const LONGEST = 120; // in server/src/routes/playlists.ts

export default function PlaylistSelector({ projectId, isOpen, onClose }) {
  return isOpen ? createPortal(<Selector projectId={projectId} onClose={onClose} />, document.body) : null;
}

function Selector({ projectId, onClose }) {
  const { t } = useLocale();
  const [playlists, setPlaylists] = useState(null);
  const [error, setError] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [newName, setNewName] = useState('');
  const [working, setWorking] = useState(() => new Set()); // ids, and 'new'
  const [renaming, setRenaming] = useState(null); // { id, name }
  const [deleting, setDeleting] = useState(null); // { id, name, busy, error }

  const load = useCallback(async () => {
    setError(null);
    setPlaylists(null);
    try {
      setPlaylists((await apiClient.getPlaylists(projectId)).playlists);
    } catch (reason) {
      setError(failureReason(reason));
    }
  }, [projectId]);
  useEffect(() => { load(); }, [load]);

  const change = (id, patch) => setPlaylists((all) => all.map((p) => (p.id === id ? { ...p, ...patch(p) } : p)));

  const work = async (id, job, failed) => {
    if (working.has(id)) return;
    const mark = (on) => setWorking((prev) => { const next = new Set(prev); next[on ? 'add' : 'delete'](id); return next; });
    mark(true);
    try {
      await job();
    } catch (reason) {
      console.error('Playlist not changed:', reason);
      apiClient.showToast(t(failed), 'error');
    } finally {
      mark(false);
    }
  };

  // The tick beside the list says how it went
  const putIn = async (id, included) => {
    await apiClient.setInPlaylist(id, projectId, included);
    change(id, (p) => ({ hasProject: included, projectCount: p.projectCount + (included ? 1 : -1) }));
  };

  const handleCreate = (e) => {
    e.preventDefault();
    const name = newName.trim();
    if (!name) return;
    work('new', async () => {
      const { playlist } = await apiClient.createPlaylist(name);
      setPlaylists((all) => [playlist, ...(all || [])]);
      setNewName('');
      setSearchQuery('');
      // The list is there even when the song does not get into it
      if (projectId) work(playlist.id, () => putIn(playlist.id, true), 'media.playlistFailed');
    }, 'media.playlistCreateFailed');
  };

  const handleRename = (e) => {
    e.preventDefault();
    const { id } = renaming, name = renaming.name.trim();
    if (!name) return;
    work(id, async () => {
      if (name !== playlists.find((p) => p.id === id)?.name) await apiClient.renamePlaylist(id, name);
      change(id, () => ({ name }));
      setRenaming(null);
    }, 'media.playlistRenameFailed');
  };

  const handleDelete = async () => {
    const { id } = deleting;
    setDeleting((now) => ({ ...now, busy: true, error: null }));
    try {
      await apiClient.deletePlaylist(id);
    } catch (reason) {
      if (reason.status !== 404) { // gone already is as good as deleted
        setDeleting((now) => ({ ...now, busy: false, error: failureReason(reason) }));
        return;
      }
    }
    setPlaylists((all) => all.filter((p) => p.id !== id));
    setDeleting(null);
  };

  const words = searchQuery.trim().toLowerCase();
  const shown = playlists?.filter((playlist) => playlist.name.toLowerCase().includes(words));
  const spin = <Loader2 size={15} className="animate-spin" />;

  return (
    <>
      <div className="playlist-selector-overlay" onClick={onClose}>
        <div className="playlist-selector" role="dialog" aria-modal="true" aria-label={t('media.playlistTitle')} onClick={(e) => e.stopPropagation()}>
          <div className="playlist-selector__header">
            <h3>{t('media.playlistTitle')}</h3>
            <button type="button" className="playlist-selector__close" aria-label={t('auth.close')} onClick={onClose}>
              <X size={18} />
            </button>
          </div>

          <form className="playlist-selector__create" onSubmit={handleCreate}>
            <input
              type="text"
              placeholder={t('media.playlistCreate')}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              maxLength={LONGEST}
              disabled={working.has('new') || !playlists}
              className="playlist-selector__create-input"
            />
            <button type="submit" className="playlist-selector__create-btn" aria-label={t('media.playlistCreate')}
              disabled={!newName.trim() || working.has('new') || !playlists}>
              {working.has('new') ? spin : <Plus size={15} />}
            </button>
          </form>

          <div className="playlist-selector__search">
            <Search size={14} />
            <input
              type="text"
              placeholder={t('media.playlistSearch')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="playlist-selector__search-input"
            />
          </div>

          <div className="playlist-selector__list">
            {error ? (
              <div className="playlist-selector__empty playlist-selector__empty--failed" role="alert">
                <span>{t('media.playlistsFailed')}: {error}</span>
                <button type="button" onClick={load}><RefreshCw size={14} />{t('media.retry')}</button>
              </div>
            ) : !playlists ? (
              <div className="playlist-selector__empty" role="status">{spin}<span>{t('media.playlistLoading')}</span></div>
            ) : shown.length === 0 ? (
              <div className="playlist-selector__empty">{t(words ? 'media.playlistNoMatch' : 'media.playlistEmpty')}</div>
            ) : shown.map((playlist) => {
              const { id, name, hasProject } = playlist;
              const busy = working.has(id);
              if (renaming?.id === id) {
                return (
                  <form key={id} className="playlist-selector__row playlist-selector__create" onSubmit={handleRename}
                    onKeyDown={(e) => { if (e.key === 'Escape') setRenaming(null); }}>
                    <input type="text" autoFocus aria-label={t('media.playlistRename')} className="playlist-selector__create-input"
                      value={renaming.name} maxLength={LONGEST} disabled={busy} onChange={(e) => setRenaming({ id, name: e.target.value })} />
                    <button type="submit" className="playlist-selector__create-btn" aria-label={t('media.save')} disabled={busy || !renaming.name.trim()}>
                      {busy ? spin : <Check size={15} />}
                    </button>
                  </form>
                );
              }
              return (
                <div key={id} className={`playlist-selector__row ${hasProject ? 'active' : ''}`}>
                  <button type="button" className="playlist-selector__item" aria-pressed={hasProject} disabled={busy}
                    onClick={() => work(id, () => putIn(id, !hasProject), 'media.playlistFailed')}>
                    <span className="playlist-selector__item-info">
                      <span className="playlist-selector__item-name">{name}</span>
                      <span className="playlist-selector__item-count">{playlist.projectCount || 0} {t('media.playlistCount')}</span>
                    </span>
                    <span className="playlist-selector__item-check">{busy ? spin : hasProject && <Check size={16} />}</span>
                  </button>
                  <button type="button" className="playlist-selector__close" disabled={busy} title={t('media.playlistRename')}
                    aria-label={`${t('media.playlistRename')}: ${name}`} onClick={() => setRenaming({ id, name })}><Edit2 size={14} /></button>
                  <button type="button" className="playlist-selector__close" disabled={busy} title={t('media.delete')}
                    aria-label={`${t('media.delete')}: ${name}`} onClick={() => setDeleting({ id, name })}><Trash2 size={14} /></button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <ConfirmationModal
        isOpen={Boolean(deleting)}
        variant="danger"
        title={t('media.playlistDeleteTitle')}
        message={t('media.playlistDeleteText', { name: deleting?.name })}
        confirmText={t('media.delete')}
        cancelText={t('media.cancel')}
        busy={deleting?.busy}
        busyText={t('media.deleting')}
        error={deleting?.error}
        onConfirm={handleDelete}
        onCancel={() => setDeleting(null)}
      />
    </>
  );
}
