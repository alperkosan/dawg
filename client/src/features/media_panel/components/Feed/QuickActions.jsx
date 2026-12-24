/**
 * Quick Actions - Dropdown menu for project actions
 */

import React, { useState, useRef, useEffect, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  MoreHorizontal,
  ExternalLink,
  GitBranch,
  ListPlus,
  Download,
  Link2,
  Flag,
  X,
} from 'lucide-react';
import { apiClient } from '@/services/api.js';
import { useLocale } from '@/store/useLocaleStore';
import { useOpenStudio } from '@/hooks/useOpenStudio';
import PlaylistSelector from '../Playlist/PlaylistSelector';
import { menuPlace } from './menuPlace';
import './QuickActions.css';

export default function QuickActions({ project, onFork }) {
  const { locale, t } = useLocale();
  const openStudio = useOpenStudio();
  const [isOpen, setIsOpen] = useState(false);
  const [isPlaylistSelectorOpen, setIsPlaylistSelectorOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [menuPosition, setMenuPosition] = useState({ top: 0, right: 0 });
  const menuRef = useRef(null);
  const buttonRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (
        menuRef.current &&
        !menuRef.current.contains(event.target) &&
        !buttonRef.current?.contains(event.target)
      ) {
        setIsOpen(false);
      }
    };

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  useEffect(() => {
    const handleEscape = (event) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };

    if (isOpen) {
      document.addEventListener('keydown', handleEscape);
    }

    return () => {
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isOpen]);

  useLayoutEffect(() => {
    if (!isOpen || !buttonRef.current) return;

    const updatePosition = () => {
      if (buttonRef.current) {
        const buttonRect = buttonRef.current.getBoundingClientRect();
        setMenuPosition({
          top: menuPlace(buttonRect, menuRef.current?.offsetHeight || 0, window.innerHeight),
          right: window.innerWidth - buttonRect.right,
        });
      }
    };

    updatePosition();
    window.addEventListener('scroll', updatePosition, true);
    window.addEventListener('resize', updatePosition);

    return () => {
      window.removeEventListener('scroll', updatePosition, true);
      window.removeEventListener('resize', updatePosition);
    };
  }, [isOpen]);

  const handleOpenInDAW = (e) => {
    e.stopPropagation();
    setIsOpen(false);
    openStudio(project.id);
  };

  const handleFork = async (e) => {
    e.stopPropagation();
    setIsLoading(true);

    try {
      const { remixProject, isNew } = await apiClient.createRemix(project.id);
      apiClient.showToast(t(isNew ? 'media.remixCreated' : 'media.remixExists'), 'success');
      onFork?.(remixProject);
      openStudio(remixProject.id);
    } catch (error) {
      console.error('Failed to fork project:', error);
      apiClient.showToast(locale === 'tr' ? 'Kopyalanamadı' : 'Failed to fork project', 'error');
    } finally {
      setIsLoading(false);
      setIsOpen(false);
    }
  };

  const handleAddToPlaylist = (e) => {
    e.stopPropagation();
    setIsOpen(false);
    setIsPlaylistSelectorOpen(true);
  };

  const handleDownload = async (e) => {
    e.stopPropagation();

    if (!project.previewAudioUrl && !project.preview_audio_url) {
      apiClient.showToast(t('media.noPreview'), 'error');
      return;
    }

    try {
      const url = project.previewAudioUrl || project.preview_audio_url;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const blob = await response.blob();

      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      const extension = /\.(wav|mp3|ogg|flac|m4a)(\?|$)/i.exec(url)?.[1] || 'wav';
      link.download = `${project.title || 'project'}.${extension}`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(link.href);

      apiClient.showToast(locale === 'tr' ? 'İndirme başladı' : 'Download started', 'success');
    } catch (error) {
      console.error('Failed to download:', error);
      apiClient.showToast(locale === 'tr' ? 'İndirilemedi' : 'Failed to download', 'error');
    }

    setIsOpen(false);
  };

  const handleCopyLink = async (e) => {
    e.stopPropagation();

    try {
      const url = `${window.location.origin}/daw?project=${project.id}`;
      await navigator.clipboard.writeText(url);
      apiClient.showToast(locale === 'tr' ? 'Bağlantı kopyalandı' : 'Link copied!', 'success');
    } catch (error) {
      console.error('Failed to copy link:', error);
      apiClient.showToast(locale === 'tr' ? 'Bağlantı kopyalanamadı' : 'Failed to copy link', 'error');
    }

    setIsOpen(false);
  };

  const handleReport = async (e) => {
    e.stopPropagation();
    try {
      await apiClient.reportProject(project.id);
      apiClient.showToast(locale === 'tr' ? 'Bildirimin alındı' : 'Report received', 'info');
    } catch (error) {
      console.error('Failed to report project:', error); // the API client shows the message
    }
    setIsOpen(false);
  };

  return (
    <div className="quick-actions">
      <button
        type="button"
        ref={buttonRef}
        className={`quick-actions__trigger ${isOpen ? 'active' : ''}`}
        onClick={(e) => {
          e.stopPropagation();
          setIsOpen(!isOpen);
        }}
        title={t('media.moreActions')}
      >
        <MoreHorizontal size={16} />
      </button>

      {isOpen && typeof window !== 'undefined' && createPortal(
        <div
          ref={menuRef}
          className="quick-actions__menu"
          style={{
            position: 'fixed',
            top: `${menuPosition.top}px`,
            right: `${menuPosition.right}px`,
            zIndex: 10000,
          }}
        >
          <div className="quick-actions__menu-header">
            <span>{t('media.actionsTitle')}</span>
            <button
              type="button"
              className="quick-actions__close"
              onClick={(e) => {
                e.stopPropagation();
                setIsOpen(false);
              }}
            >
              <X size={13} />
            </button>
          </div>

          <div className="quick-actions__menu-items">
            <button type="button" className="quick-actions__item" onClick={handleOpenInDAW}>
              <ExternalLink size={14} />
              <span>{t('media.openInDaw')}</span>
            </button>

            <button
              type="button"
              className="quick-actions__item"
              onClick={handleFork}
              disabled={isLoading}
            >
              <GitBranch size={14} />
              <span>{isLoading ? t('media.forking') : t('media.forkProject')}</span>
            </button>

            <button type="button" className="quick-actions__item" onClick={handleAddToPlaylist}>
              <ListPlus size={14} />
              <span>{t('media.addToPlaylist')}</span>
            </button>

            <div className="quick-actions__divider" />

            <button type="button" className="quick-actions__item" onClick={handleDownload}>
              <Download size={14} />
              <span>{t('media.downloadAudio')}</span>
            </button>

            <button type="button" className="quick-actions__item" onClick={handleCopyLink}>
              <Link2 size={14} />
              <span>{t('media.copyLink')}</span>
            </button>

            <div className="quick-actions__divider" />

            <button
              type="button"
              className="quick-actions__item quick-actions__item--danger"
              onClick={handleReport}
            >
              <Flag size={14} />
              <span>{t('media.report')}</span>
            </button>
          </div>
        </div>,
        document.body
      )}

      <PlaylistSelector
        projectId={project.id}
        isOpen={isPlaylistSelectorOpen}
        onClose={() => setIsPlaylistSelectorOpen(false)}
      />
    </div>
  );
}
