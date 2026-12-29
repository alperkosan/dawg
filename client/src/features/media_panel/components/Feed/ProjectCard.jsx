/**
 * Project Card - Nocturnal Underground Session Card
 */

import React, { useState, useEffect, useRef } from 'react';
import { Heart, MessageCircle, Share2, GitBranch, Headphones, ExternalLink } from 'lucide-react';
import { apiClient } from '@/services/api.js';
import { useLocale } from '@/store/useLocaleStore';
import { useOpenStudio } from '@/hooks/useOpenStudio';
import CommentModal from './CommentModal';
import QuickActions from './QuickActions';
import { SessionInvite } from '@/features/sessions/SessionsUI';
import CollabCredits from '../User/CollabCredits';
import FollowButton from '../User/FollowButton';
import { AudioPreview } from '@/components/audio/AudioPreview';
import './ProjectCard.css';

export default function ProjectCard({ project }) {
  const { locale, t } = useLocale();
  const openStudio = useOpenStudio();
  const [isLiked, setIsLiked] = useState(project.isLiked || false);
  const [likeCount, setLikeCount] = useState(project.stats?.likes || 0);
  const [commentCount, setCommentCount] = useState(project.stats?.comments || 0);
  const [listens, setListens] = useState(project.stats?.views || 0);
  const listenCountedRef = useRef(false);
  const [isCommentModalOpen, setIsCommentModalOpen] = useState(false);
  const previewUrlRaw = project.previewAudioUrl || project.preview_audio_url;

  useEffect(() => {
    setIsLiked(Boolean(project.isLiked));
    setLikeCount(project.stats?.likes || 0);
  }, [project.id, project.isLiked, project.stats?.likes]);

  const handleLike = async (e) => {
    e.stopPropagation();
    try {
      const response = await apiClient.toggleLike(project.id);
      setIsLiked(response.liked);
      setLikeCount(response.likeCount);
    } catch (error) {
      console.error('Failed to toggle like:', error);
      apiClient.showToast('Failed to like project', 'error');
    }
  };

  // Pausing and going on is still the same listen
  const handlePlay = async () => {
    if (listenCountedRef.current) return;
    listenCountedRef.current = true;
    try {
      setListens((await apiClient.countPlay(project.id)).plays);
    } catch {
      listenCountedRef.current = false;
    }
  };

  // Absolute CDN address or a path on this site; both work as they are
  const resolvedPreviewUrl = (previewUrlRaw || '').trim();

  const handleShare = async (e) => {
    e.stopPropagation();
    try {
      await apiClient.shareProject(project.id);
      apiClient.showToast(locale === 'tr' ? 'Proje paylaşıldı' : 'Project shared!', 'success');
    } catch (error) {
      console.error('Failed to share project:', error);
      apiClient.showToast(locale === 'tr' ? 'Paylaşılamadı' : 'Failed to share project', 'error');
    }
  };

  const handleOpenStudio = (e) => {
    e.stopPropagation();
    openStudio(project.id);
  };

  const hasPreview = Boolean(resolvedPreviewUrl);
  const authorName = project.author?.displayName || project.author?.username || 'Prodüktör';
  const formattedDate = project.updated_at
    ? new Date(project.updated_at).toLocaleDateString(locale === 'tr' ? 'tr-TR' : 'en-US', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      })
    : '';

  return (
    <article className="project-card">
      <div className="project-card__inner">
        {/* Top Row: Author + Technical Specs + Follow */}
        <div className="project-card__top">
          <div className="project-card__author">
            {project.author?.avatarUrl ? (
              <img
                src={project.author.avatarUrl}
                alt={authorName}
                className="project-card__author-avatar"
              />
            ) : (
              <div className="project-card__author-avatar-placeholder">
                {authorName.charAt(0).toUpperCase()}
              </div>
            )}
            <div className="project-card__author-meta">
              <p className="project-card__author-name">{authorName}</p>
              {formattedDate && <p className="project-card__timestamp">{formattedDate}</p>}
            </div>
            {project.author?.id && <SessionInvite person={project.author} />}
          </div>

          <div className="project-card__top-right">
            <div className="project-card__meta-chips">
              {project.bpm && <span className="project-card__chip project-card__chip--accent">{project.bpm} BPM</span>}
              {project.keySignature && <span className="project-card__chip project-card__chip--key">{project.keySignature}</span>}
              {project.genre && <span className="project-card__chip">{project.genre}</span>}
            </div>
            {project.author?.id && (
              <FollowButton
                userId={project.author.id}
                initialIsFollowing={project.author.isFollowing}
                variant="compact"
              />
            )}
          </div>
        </div>

        {/* Title & Description */}
        <div className="project-card__body">
          <div className="project-card__heading">
            <h3 className="project-card__title">{project.title}</h3>
            <CollabCredits collaborators={project.collaborators} />
            {project.description && (
              <p className="project-card__description">{project.description}</p>
            )}
          </div>

          {/* Embedded Audio Deck */}
          <div className="project-card__preview-area">
            {hasPreview ? (
              <AudioPreview
                url={resolvedPreviewUrl}
                className="project-card__audio-preview"
                onPlay={handlePlay}
                variant="compact"
              />
            ) : (
              <div className="project-card__preview-placeholder">
                <span>{t('media.noPreview')}</span>
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions & Telemetry */}
        <div className="project-card__footer">
          <div className="project-card__actions">
            <button
              type="button"
              className={`project-card__action-btn ${isLiked ? 'active' : ''}`}
              onClick={handleLike}
              title={t('media.like')}
            >
              <Heart size={15} fill={isLiked ? 'currentColor' : 'none'} />
              <span>{likeCount}</span>
            </button>

            <button
              type="button"
              className="project-card__action-btn"
              title={t('media.comment')}
              onClick={(e) => {
                e.stopPropagation();
                setIsCommentModalOpen(true);
              }}
            >
              <MessageCircle size={15} />
              <span>{commentCount}</span>
            </button>

            <button
              type="button"
              className="project-card__action-btn"
              onClick={handleShare}
              title={t('media.share')}
            >
              <Share2 size={15} />
            </button>

            <div className="project-card__stats">
              <span className="project-card__stat">
                <Headphones size={13} />
                <span data-testid="listens">{listens}</span>
              </span>
              <span className="project-card__stat">
                <GitBranch size={13} />
                <span>{project.stats?.remixes || 0}</span>
              </span>
            </div>
          </div>

          <div className="project-card__footer-right">
            <button
              type="button"
              className="project-card__studio-link"
              onClick={handleOpenStudio}
              title={t('media.openInDaw')}
            >
              <ExternalLink size={13} />
              <span>{t('media.openInDaw')}</span>
            </button>
            <QuickActions project={project} />
          </div>
        </div>
      </div>

      <CommentModal
        projectId={project.id}
        isOpen={isCommentModalOpen}
        onClose={() => setIsCommentModalOpen(false)}
        initialCommentCount={commentCount}
        onCommentCountChange={setCommentCount}
      />
    </article>
  );
}
