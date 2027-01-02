/**
 * Project Card - Nocturnal Underground Session Card
 */

import React, { useState, useEffect, useRef } from 'react';
import { Heart, MessageCircle, Share2, GitBranch, Headphones, ExternalLink } from 'lucide-react';
import { apiClient } from '@/services/api.js';
import { askMember, useAuthStore } from '@/store/useAuthStore';
import { useLocale } from '@/store/useLocaleStore';
import { useOpenStudio } from '@/hooks/useOpenStudio';
import { copyLink } from './copyLink';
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
  const [like, setLike] = useState({ liked: Boolean(project.isLiked), count: project.stats?.likes || 0 });
  const liking = useRef(false);
  const [commentCount, setCommentCount] = useState(project.stats?.comments || 0);
  const [listens, setListens] = useState(project.stats?.views || 0);
  const listenCountedRef = useRef(false);
  const [isCommentModalOpen, setIsCommentModalOpen] = useState(false);
  const previewUrlRaw = project.previewAudioUrl || project.preview_audio_url;

  useEffect(() => {
    setLike({ liked: Boolean(project.isLiked), count: project.stats?.likes || 0 });
  }, [project.id, project.isLiked, project.stats?.likes]);
  useEffect(() => setCommentCount(project.stats?.comments || 0), [project.id, project.stats?.comments]);

  const handleLike = async (e) => {
    e.stopPropagation();
    if (liking.current || !askMember()) return;
    liking.current = true;
    const liked = !like.liked;
    setLike({ liked, count: Math.max(0, like.count + (liked ? 1 : -1)) });
    try {
      const answer = await apiClient.setLiked(project.id, liked);
      setLike({ liked: answer.liked, count: answer.likeCount });
    } catch {
      setLike(like);
      apiClient.showToast(t(liked ? 'media.likeFailed' : 'media.unlikeFailed'), 'error');
    } finally {
      liking.current = false;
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
    if (!(await copyLink(project.id, t))) return;
    // Only for the member's own list of what they shared; the link works without it
    if (useAuthStore.getState().user) apiClient.shareProject(project.id, 'copy_link').catch(() => {});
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
              className={`project-card__action-btn ${like.liked ? 'active' : ''}`}
              onClick={handleLike}
              title={t('media.like')}
              aria-pressed={like.liked}
            >
              <Heart size={15} fill={like.liked ? 'currentColor' : 'none'} />
              <span>{like.count}</span>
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
        ownerId={project.author?.id}
        isOpen={isCommentModalOpen}
        onClose={() => setIsCommentModalOpen(false)}
        initialCommentCount={commentCount}
        onCommentCountChange={setCommentCount}
      />
    </article>
  );
}
