/**
 * FollowButton - Follow/Unfollow user button
 */

import React, { useState, useCallback, useEffect } from 'react';
import { UserPlus, UserCheck, Loader2 } from 'lucide-react';
import { interactionService } from '../../services/interactionService';
import { apiClient } from '@/services/api.js';
import { useAuthStore } from '@/store/useAuthStore';
import { useLocale } from '@/store/useLocaleStore';
import './FollowButton.css';

export default function FollowButton({
  userId,
  initialIsFollowing = false,
  onFollowChange,
  variant = 'default', // 'default' | 'compact' | 'icon'
  showCount = false,
  followerCount,
}) {
  const { locale, t } = useLocale();
  const ownId = useAuthStore((state) => state.user?.id);
  const [isFollowing, setIsFollowing] = useState(initialIsFollowing);
  const [isLoading, setIsLoading] = useState(false);
  const [count, setCount] = useState(followerCount || 0);

  const handleToggleFollow = useCallback(async (e) => {
    e.stopPropagation();

    if (isLoading) return;

    const previousState = isFollowing;
    const previousCount = count;

    setIsFollowing(!isFollowing);
    if (showCount) {
      setCount((prev) => (previousState ? prev - 1 : prev + 1));
    }
    setIsLoading(true);

    try {
      const response = await interactionService.toggleFollow(userId);
      setIsFollowing(response.isFollowing);
      if (showCount && response.followerCount !== undefined) {
        setCount(response.followerCount);
      }
      onFollowChange?.(response.isFollowing, response);
    } catch (error) {
      setIsFollowing(previousState);
      if (showCount) {
        setCount(previousCount);
      }
      console.error('Failed to toggle follow:', error);
      apiClient.showToast(
        locale === 'tr' ? 'Takip durumu güncellenemedi' : 'Failed to update follow status',
        'error'
      );
    } finally {
      setIsLoading(false);
    }
  }, [userId, isFollowing, isLoading, count, showCount, onFollowChange, locale]);

  useEffect(() => {
    setIsFollowing(initialIsFollowing);
  }, [initialIsFollowing]);

  useEffect(() => {
    if (followerCount !== undefined) {
      setCount(followerCount);
    }
  }, [followerCount]);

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
      {showCount && count > 0 && (
        <span className="follow-button__count">{count}</span>
      )}
    </button>
  );
}
