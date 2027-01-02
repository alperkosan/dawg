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
  Loader2,
  X,
} from 'lucide-react';
import { apiClient } from '@/services/api.js';
import { askMember } from '@/store/useAuthStore';
import { useLocale } from '@/store/useLocaleStore';
import { useOpenStudio } from '@/hooks/useOpenStudio';
import PlaylistSelector from '../Playlist/PlaylistSelector';
import { copyLink } from './copyLink';
import { menuPlace } from './menuPlace';
import './QuickActions.css';

export default function QuickActions({ project }) {
  const { t } = useLocale();
  const openStudio = useOpenStudio();
  const [isOpen, setIsOpen] = useState(false);
  const [isPlaylistSelectorOpen, setIsPlaylistSelectorOpen] = useState(false);
  const [working, setWorking] = useState(null); // 'fork' | 'download' | 'report'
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

  /** One at a time. The menu stays open to show it, and closes when it is done. */
  const work = async (name, job, failed) => {
    setWorking(name);
    try {
      await job();
    } catch (error) {
      console.error(`${name} failed:`, error);
      apiClient.showToast(t(failed), 'error');
    } finally {
      setWorking(null);
      setIsOpen(false);
    }
  };
  const icon = (name, still) => (working === name ? <Loader2 size={14} className="animate-spin" /> : still);

  const handleFork = (e) => {
    e.stopPropagation();
    if (!askMember()) return;
    work('fork', async () => {
      const { remixProject, isNew } = await apiClient.createRemix(project.id);
      apiClient.showToast(t(isNew ? 'media.remixCreated' : 'media.remixExists'), 'success');
      openStudio(remixProject.id);
    }, 'media.forkFailed');
  };

  const handleAddToPlaylist = (e) => {
    e.stopPropagation();
    setIsOpen(false);
    if (askMember()) setIsPlaylistSelectorOpen(true);
  };

  const audioUrl = project.previewAudioUrl || project.preview_audio_url;
  const handleDownload = (e) => {
    e.stopPropagation();
    work('download', async () => {
      const response = await fetch(audioUrl);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await response.blob());
      const extension = /\.(wav|mp3|ogg|flac|m4a)(\?|$)/i.exec(audioUrl)?.[1] || 'wav';
      link.download = `${project.title || 'project'}.${extension}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }, 'media.downloadFailed');
  };

  const handleCopyLink = (e) => {
    e.stopPropagation();
    copyLink(project.id, t);
    setIsOpen(false);
  };

  const handleReport = (e) => {
    e.stopPropagation();
    if (!askMember()) return;
    work('report', async () => {
      await apiClient.reportProject(project.id);
      apiClient.showToast(t('media.reported'), 'success');
    }, 'media.reportFailed');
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
              disabled={Boolean(working)}
            >
              {icon('fork', <GitBranch size={14} />)}
              <span>{t(working === 'fork' ? 'media.forking' : 'media.forkProject')}</span>
            </button>

            <button type="button" className="quick-actions__item" onClick={handleAddToPlaylist}>
              <ListPlus size={14} />
              <span>{t('media.addToPlaylist')}</span>
            </button>

            <div className="quick-actions__divider" />

            <button type="button" className="quick-actions__item" onClick={handleDownload} disabled={Boolean(working) || !audioUrl}
              title={audioUrl ? undefined : t('media.noPreview')}>
              {icon('download', <Download size={14} />)}
              <span>{t(working === 'download' ? 'media.downloading' : 'media.downloadAudio')}</span>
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
              disabled={Boolean(working)}
            >
              {icon('report', <Flag size={14} />)}
              <span>{t(working === 'report' ? 'media.reporting' : 'media.report')}</span>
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
