/**
 * FollowButton - Follow/Unfollow user button
 */

import React, { useState } from 'react';
import { UserPlus, UserCheck, Loader2 } from 'lucide-react';
import { apiClient } from '@/services/api.js';
import { askMember, useAuthStore } from '@/store/useAuthStore';
import { useLocale } from '@/store/useLocaleStore';
import { useFollows } from '../../hooks/useFollows';
import './FollowButton.css';

export default function FollowButton({
  userId,
  initialIsFollowing = false,
  variant = 'default', // 'default' | 'compact' | 'icon'
}) {
  const { t } = useLocale();
  const ownId = useAuthStore((state) => state.user?.id);
  const [isFollowing, setIsFollowing] = useFollows(userId, initialIsFollowing);
  const [isLoading, setIsLoading] = useState(false);

  const handleToggleFollow = async (e) => {
    e.stopPropagation();
    if (isLoading || !askMember()) return;
    setIsFollowing(!isFollowing);
    setIsLoading(true);
    try {
      setIsFollowing((await apiClient.setFollowing(userId, !isFollowing)).isFollowing);
    } catch {
      setIsFollowing(isFollowing);
      apiClient.showToast(t('media.followFailed'), 'error');
    } finally {
      setIsLoading(false);
    }
  };

  const buttonClass = `follow-button follow-button--${variant} ${isFollowing ? 'following' : ''} ${isLoading ? 'loading' : ''}`;

  if (userId === ownId) return null;

  if (variant === 'icon') {
    return (
      <button
        type="button"
        className={buttonClass}
        onClick={handleToggleFollow}
        title={isFollowing ? t('media.unfollow') : t('media.follow')}
        disabled={isLoading}
      >
        {isLoading ? (
          <Loader2 size={14} className="animate-spin" />
        ) : isFollowing ? (
          <UserCheck size={14} />
        ) : (
          <UserPlus size={14} />
        )}
      </button>
    );
  }

  if (variant === 'compact') {
    return (
      <button
        type="button"
        className={buttonClass}
        onClick={handleToggleFollow}
        disabled={isLoading}
      >
        {isLoading ? (
          <Loader2 size={12} className="animate-spin" />
        ) : isFollowing ? (
          <UserCheck size={12} />
        ) : (
          <UserPlus size={12} />
        )}
        <span>{isFollowing ? t('media.following') : t('media.follow')}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      className={buttonClass}
      onClick={handleToggleFollow}
      disabled={isLoading}
    >
      {isLoading ? (
        <Loader2 size={14} className="animate-spin" />
      ) : isFollowing ? (
        <UserCheck size={14} />
      ) : (
        <UserPlus size={14} />
      )}
      <span>{isFollowing ? t('media.following') : t('media.follow')}</span>
    </button>
  );
}
