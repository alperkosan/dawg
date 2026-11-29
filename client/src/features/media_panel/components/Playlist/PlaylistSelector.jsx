/**
 * PlaylistSelector - Modal for selecting/creating playlists
 */

import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { X, Plus, Search, Check, Loader2 } from 'lucide-react';
import { playlistService } from '../../services/playlistService';
import { apiClient } from '@/services/api.js';
import { useLocale } from '@/store/useLocaleStore';
import './PlaylistSelector.css';

export default function PlaylistSelector({
  projectId,
  isOpen,
  onClose,
  onPlaylistChange,
}) {
  const { locale, t } = useLocale();
  const [playlists, setPlaylists] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [projectPlaylists, setProjectPlaylists] = useState(new Set());

  const loadPlaylists = useCallback(async () => {
    if (!isOpen) return;

    setIsLoading(true);
    try {
      const response = await playlistService.getUserPlaylists(1, 50);
      setPlaylists(response.playlists || []);

      if (projectId) {
        const projectPlaylistsResponse = await playlistService.getPlaylistsForProject(projectId);
        const playlistIds = (projectPlaylistsResponse.playlists || []).map((p) => p.id);
        setProjectPlaylists(new Set(playlistIds));
      }
    } catch (error) {
      console.error('Failed to load playlists:', error);
      apiClient.showToast(locale === 'tr' ? 'Listeler yüklenemedi' : 'Failed to load playlists', 'error');
    } finally {
      setIsLoading(false);
    }
  }, [isOpen, projectId, locale]);

  useEffect(() => {
    loadPlaylists();
  }, [loadPlaylists]);

  const filteredPlaylists = playlists.filter((playlist) =>
    playlist.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const handleTogglePlaylist = useCallback(async (playlistId) => {
    const isInPlaylist = projectPlaylists.has(playlistId);

    try {
      if (isInPlaylist) {
        await playlistService.removeProjectFromPlaylist(playlistId, projectId);
        setProjectPlaylists((prev) => {
          const next = new Set(prev);
          next.delete(playlistId);
          return next;
        });
        apiClient.showToast(locale === 'tr' ? 'Listeden çıkarıldı' : 'Removed from playlist', 'success');
      } else {
        await playlistService.addProjectToPlaylist(playlistId, projectId);
        setProjectPlaylists((prev) => new Set([...prev, playlistId]));
        apiClient.showToast(locale === 'tr' ? 'Listeye eklendi' : 'Added to playlist', 'success');
      }

      onPlaylistChange?.(playlistId, !isInPlaylist);
    } catch (error) {
      console.error('Failed to toggle playlist:', error);
      apiClient.showToast(locale === 'tr' ? 'Liste güncellenemedi' : 'Failed to update playlist', 'error');
    }
  }, [projectId, projectPlaylists, onPlaylistChange, locale]);

  const handleCreatePlaylist = useCallback(async (e) => {
    e.preventDefault();
    if (!newPlaylistName.trim()) return;

    setIsCreating(true);
    try {
      const response = await playlistService.createPlaylist(newPlaylistName.trim());
      const newPlaylist = response.playlist;

      setPlaylists((prev) => [newPlaylist, ...prev]);
      setNewPlaylistName('');

      if (projectId) {
        await playlistService.addProjectToPlaylist(newPlaylist.id, projectId);
        setProjectPlaylists((prev) => new Set([...prev, newPlaylist.id]));
      }
      apiClient.showToast(locale === 'tr' ? 'Liste oluşturuldu' : 'Playlist created', 'success');
      onPlaylistChange?.(newPlaylist.id, true);
    } catch (error) {
      console.error('Failed to create playlist:', error);
      apiClient.showToast(locale === 'tr' ? 'Liste oluşturulamadı' : 'Failed to create playlist', 'error');
    } finally {
      setIsCreating(false);
    }
  }, [newPlaylistName, projectId, onPlaylistChange, locale]);

  if (!isOpen) return null;

  const modal = (
    <div className="playlist-selector-overlay" onClick={onClose}>
      <div className="playlist-selector" onClick={(e) => e.stopPropagation()}>
        <div className="playlist-selector__header">
          <h3>{t('media.playlistTitle')}</h3>
          <button type="button" className="playlist-selector__close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <form className="playlist-selector__create" onSubmit={handleCreatePlaylist}>
          <input
            type="text"
            placeholder={t('media.playlistCreate')}
            value={newPlaylistName}
            onChange={(e) => setNewPlaylistName(e.target.value)}
            disabled={isCreating}
            className="playlist-selector__create-input"
          />
          <button
            type="submit"
            className="playlist-selector__create-btn"
            disabled={!newPlaylistName.trim() || isCreating}
          >
            {isCreating ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />}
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
          {isLoading ? (
            <div className="playlist-selector__empty">
              <Loader2 size={16} className="animate-spin" />
              <span>{t('media.playlistLoading')}</span>
            </div>
          ) : filteredPlaylists.length === 0 ? (
            <div className="playlist-selector__empty">
              {searchQuery ? t('media.playlistNoMatch') : t('media.playlistEmpty')}
            </div>
          ) : (
            filteredPlaylists.map((playlist) => {
              const isInPlaylist = projectPlaylists.has(playlist.id);
              return (
                <button
                  type="button"
                  key={playlist.id}
                  className={`playlist-selector__item ${isInPlaylist ? 'active' : ''}`}
                  onClick={() => handleTogglePlaylist(playlist.id)}
                >
                  <div className="playlist-selector__item-info">
                    <span className="playlist-selector__item-name">{playlist.name}</span>
                    <span className="playlist-selector__item-count">
                      {playlist.projectCount || 0} {t('media.playlistCount')}
                    </span>
                  </div>
                  {isInPlaylist && <Check size={16} className="playlist-selector__item-check" />}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
}
