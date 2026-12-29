/**
 * Notifications View - Nocturnal Studio Activity Stream
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Bell,
  Heart,
  MessageCircle,
  GitBranch,
  UserPlus,
  Radio,
  X,
  Check,
  Filter,
  Loader2,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';
import { apiClient } from '@/services/api.js';
import { CreditNotice } from '@/features/sessions/SessionsUI';
import { useSessions } from '@/features/sessions/useSessions';
import { useLocale } from '@/store/useLocaleStore';
import { useOpenStudio } from '@/hooks/useOpenStudio';
import './NotificationsView.css';

const NOTIFICATION_TYPES = {
  PROJECT_LIKED: 'project_liked',
  PROJECT_COMMENTED: 'project_commented',
  COMMENT_REPLIED: 'comment_replied',
  PROJECT_REMIXED: 'project_remixed',
  USER_FOLLOWED: 'user_followed',
  STUDIO_INVITE: 'studio_invite',
};

const TYPE_ICONS = {
  [NOTIFICATION_TYPES.PROJECT_LIKED]: Heart,
  [NOTIFICATION_TYPES.PROJECT_COMMENTED]: MessageCircle,
  [NOTIFICATION_TYPES.COMMENT_REPLIED]: MessageCircle,
  [NOTIFICATION_TYPES.PROJECT_REMIXED]: GitBranch,
  [NOTIFICATION_TYPES.USER_FOLLOWED]: UserPlus,
  new_follower: UserPlus,
  [NOTIFICATION_TYPES.STUDIO_INVITE]: Radio,
};

function InviteActions({ inviteId, locale }) {
  const active = useSessions(s => s.incoming.find(invite => invite.id === inviteId));
  const disabled = useSessions(s => s.busy || !s.connected);
  const tr = locale === 'tr';
  if (!active) return <span>{tr ? 'Davet kapandı' : 'Invite closed'}</span>;
  return <>
    <CreditNotice role={active.role} />
    <span className="session-actions" data-session-ui onClick={e => e.stopPropagation()}>
      <button type="button" className="session-button" disabled={disabled}
        onClick={() => useSessions.getState().decline(inviteId)}>{tr ? 'Reddet' : 'Decline'}</button>
      <button type="button" className="session-button session-button--primary" disabled={disabled}
        onClick={() => useSessions.getState().accept(inviteId)}>{tr ? 'Katıl' : 'Join'}</button>
    </span>
  </>;
}

function NotificationItem({ notification, onMarkRead, onDelete, onNavigate, locale, t }) {
  const Icon = TYPE_ICONS[notification.type] || Bell;
  const isRead = notification.isRead || false;

  const handleClick = () => {
    if (!isRead) {
      onMarkRead(notification.id);
    }
    if (notification.type !== NOTIFICATION_TYPES.STUDIO_INVITE && onNavigate && notification.data?.projectId) {
      onNavigate(notification.data.projectId);
    }
  };

  const formatTime = (dateString) => {
    const date = new Date(dateString);
    const now = new Date();
    const diffMs = now - date;
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    if (locale === 'tr') {
      if (diffMins < 1) return 'Az önce';
      if (diffMins < 60) return `${diffMins} dk önce`;
      if (diffHours < 24) return `${diffHours} sa önce`;
      if (diffDays < 7) return `${diffDays} g önce`;
      return date.toLocaleDateString('tr-TR');
    }

    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays < 7) return `${diffDays}d ago`;
    return date.toLocaleDateString('en-US');
  };

  const getNotificationMessage = () => {
    const data = notification.data || {};
    const fallbackUser = locale === 'tr' ? 'Biri' : 'Someone';
    const fallbackTitle = locale === 'tr' ? 'İsimsiz' : 'Untitled';

    switch (notification.type) {
      case NOTIFICATION_TYPES.STUDIO_INVITE:
        return <>
          <strong>{data.fromUsername || fallbackUser}</strong>
          {data.role === 'listener'
            ? (locale === 'tr' ? ' seni dinleyici olarak davet etti · ' : ' invited you as a listener · ')
            : (locale === 'tr' ? ' seni stüdyoya davet etti · ' : ' invited you to the studio · ')}
          <strong>{data.projectTitle || fallbackTitle}</strong>
        </>;
      case NOTIFICATION_TYPES.PROJECT_LIKED:
        return (
          <>
            <strong>{data.likedByUsername || fallbackUser}</strong> {t('media.notifLiked')}:{' '}
            <strong>{data.projectTitle || fallbackTitle}</strong>
          </>
        );
      case NOTIFICATION_TYPES.PROJECT_COMMENTED:
        return (
          <>
            <strong>{data.commentedByUsername || fallbackUser}</strong> {t('media.notifCommented')}:{' '}
            <strong>{data.projectTitle || fallbackTitle}</strong>
          </>
        );
      case NOTIFICATION_TYPES.COMMENT_REPLIED:
        return (
          <>
            <strong>{data.repliedByUsername || fallbackUser}</strong> {t('media.notifReplied')}
          </>
        );
      case NOTIFICATION_TYPES.PROJECT_REMIXED:
        return (
          <>
            <strong>{data.remixedByUsername || fallbackUser}</strong> {t('media.notifRemixed')}:{' '}
            <strong>{data.originalProjectTitle || fallbackTitle}</strong>
          </>
        );
      case NOTIFICATION_TYPES.USER_FOLLOWED:
      case 'new_follower':
        return (
          <>
            <strong>{data.followerUsername || fallbackUser}</strong> {t('media.notifFollowed')}
          </>
        );
      default:
        return t('media.notifTitle');
    }
  };

  return (
    <div
      className={`notification-item ${isRead ? 'read' : 'unread'}`}
      onClick={handleClick}
    >
      <div className="notification-item__icon">
        <Icon size={16} />
      </div>
      <div className="notification-item__content">
        <p className="notification-item__message">{getNotificationMessage()}</p>
        <span className="notification-item__time">{formatTime(notification.createdAt)}</span>
        {notification.type === NOTIFICATION_TYPES.STUDIO_INVITE &&
          <InviteActions inviteId={notification.data?.inviteId} locale={locale} />}
      </div>
      <div className="notification-item__actions">
        {!isRead && (
          <button
            type="button"
            className="notification-item__action-btn"
            onClick={(e) => {
              e.stopPropagation();
              onMarkRead(notification.id);
            }}
            title={t('media.notifMarkAll')}
          >
            <Check size={14} />
          </button>
        )}
        <button
          type="button"
          className="notification-item__action-btn"
          onClick={(e) => {
            e.stopPropagation();
            onDelete(notification.id);
          }}
          title={locale === 'tr' ? 'Sil' : 'Delete'}
        >
          <X size={14} />
        </button>
      </div>
    </div>
  );
}

export default function NotificationsView() {
  const { locale, t } = useLocale();
  const openStudio = useOpenStudio();
  const pending = useSessions(s => s.incoming.map(invite => invite.id).join(','));
  const [notifications, setNotifications] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [filters, setFilters] = useState({
    unreadOnly: false,
    type: null,
  });
  const [currentPage, setCurrentPage] = useState(1);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [isFetchingNextPage, setIsFetchingNextPage] = useState(false);
  const scrollContainerRef = useRef(null);
  const observerRef = useRef(null);

  const typeOptions = [
    { value: NOTIFICATION_TYPES.PROJECT_LIKED, label: t('media.tabLikes') },
    { value: NOTIFICATION_TYPES.PROJECT_COMMENTED, label: t('media.tabComments') },
    { value: NOTIFICATION_TYPES.COMMENT_REPLIED, label: t('media.reply') },
    { value: NOTIFICATION_TYPES.PROJECT_REMIXED, label: t('media.tabRemixes') },
    { value: NOTIFICATION_TYPES.USER_FOLLOWED, label: t('media.follow') },
    { value: NOTIFICATION_TYPES.STUDIO_INVITE, label: 'DAWG Sessions' },
  ];

  const loadNotifications = useCallback(async (page = 1, append = false) => {
    try {
      if (page === 1) {
        setIsLoading(true);
        setError(null);
      } else {
        setIsFetchingNextPage(true);
      }

      const response = await apiClient.getNotifications({
        page,
        limit: 20,
        unreadOnly: filters.unreadOnly || undefined,
        type: filters.type || undefined,
      });

      const list = response.notifications || [];
      if (append) {
        setNotifications((prev) => [...prev, ...list]);
      } else {
        setNotifications(list);
      }

      setUnreadCount(response.unreadCount || 0);
      setHasNextPage(Boolean(response.pagination?.hasMore));
      setCurrentPage(page);
    } catch (err) {
      setError(err);
      setTimeout(() => {
        apiClient.showToast(t('media.notifError'), 'error');
      }, 0);
    } finally {
      setIsLoading(false);
      setIsFetchingNextPage(false);
    }
  }, [filters, t]);

  useEffect(() => {
    setCurrentPage(1);
    setNotifications([]);
    loadNotifications(1, false);
  }, [filters, loadNotifications, pending]);

  const handleMarkRead = async (notificationId) => {
    try {
      await apiClient.markNotificationAsRead(notificationId);
      setNotifications((prev) =>
        prev.map((n) => (n.id === notificationId ? { ...n, isRead: true } : n))
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));
    } catch (err) {
      console.error('Failed to mark notification as read:', err);
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await apiClient.markAllNotificationsAsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadCount(0);
    } catch (err) {
      console.error('Failed to mark all notifications as read:', err);
    }
  };

  const handleDelete = async (notificationId) => {
    try {
      await apiClient.deleteNotification(notificationId);
      const deleted = notifications.find((n) => n.id === notificationId);
      setNotifications((prev) => prev.filter((n) => n.id !== notificationId));
      if (deleted && !deleted.isRead) {
        setUnreadCount((prev) => Math.max(0, prev - 1));
      }
    } catch (err) {
      console.error('Failed to delete notification:', err);
    }
  };

  const handleNavigate = (projectId) => {
    openStudio(projectId);
  };

  const handleLoadMore = useCallback(() => {
    if (!isFetchingNextPage && hasNextPage) {
      loadNotifications(currentPage + 1, true);
    }
  }, [currentPage, hasNextPage, isFetchingNextPage, loadNotifications]);

  useEffect(() => {
    if (!hasNextPage || isFetchingNextPage) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) {
          handleLoadMore();
        }
      },
      { threshold: 0.1 }
    );

    observerRef.current = observer;

    const lastItem = scrollContainerRef.current?.lastElementChild;
    if (lastItem) {
      observer.observe(lastItem);
    }

    return () => {
      if (observerRef.current) {
        observerRef.current.disconnect();
      }
    };
  }, [hasNextPage, isFetchingNextPage, handleLoadMore, notifications.length]);

  return (
    <div className="notifications-view">
      {/* Filter & Action Toolbar */}
      <div className="notifications-view__bar">
        <div className="notifications-view__bar-inner">
          <div className="notifications-view__bar-left">
            <div className="notifications-view__title-wrap">
              <Bell size={15} />
              <h2>{t('media.notifTitle')}</h2>
              {unreadCount > 0 && (
                <span className="notifications-view__badge">{unreadCount}</span>
              )}
            </div>

            <button
              type="button"
              className={`notifications-view__filter-btn ${filters.unreadOnly ? 'active' : ''}`}
              onClick={() => setFilters((prev) => ({ ...prev, unreadOnly: !prev.unreadOnly }))}
            >
              <Filter size={13} />
              <span>{t('media.notifUnreadOnly')}</span>
            </button>

            <select
              className="notifications-view__type-filter"
              value={filters.type || ''}
              onChange={(e) => setFilters((prev) => ({ ...prev, type: e.target.value || null }))}
            >
              <option value="">{t('media.notifAllTypes')}</option>
              {typeOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {unreadCount > 0 && (
            <button
              type="button"
              className="notifications-view__action-btn"
              onClick={handleMarkAllRead}
            >
              <Check size={14} />
              <span>{t('media.notifMarkAll')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Stream */}
      <div className="notifications-view__scroll">
        <div className="notifications-view__content" ref={scrollContainerRef}>
          {error ? (
            <div className="notifications-view__state">
              <AlertCircle size={26} className="notifications-view__icon--error" />
              <p>{t('media.notifError')}</p>
              <button
                type="button"
                onClick={() => loadNotifications(1, false)}
                className="notifications-view__retry-btn"
              >
                <RefreshCw size={14} />
                <span>{t('media.retry')}</span>
              </button>
            </div>
          ) : isLoading && notifications.length === 0 ? (
            <div className="notifications-view__state">
              <Loader2 size={22} className="animate-spin" />
              <span>{t('media.notifLoading')}</span>
            </div>
          ) : notifications.length === 0 ? (
            <div className="notifications-view__state">
              <Bell size={28} />
              <p>{t('media.notifEmpty')}</p>
              {filters.unreadOnly && (
                <button
                  type="button"
                  className="notifications-view__retry-btn"
                  onClick={() => setFilters((prev) => ({ ...prev, unreadOnly: false }))}
                >
                  {t('media.notifShowAll')}
                </button>
              )}
            </div>
          ) : (
            <div className="notifications-view__list">
              {notifications.map((notification) => (
                <NotificationItem
                  key={notification.id}
                  notification={notification}
                  onMarkRead={handleMarkRead}
                  onDelete={handleDelete}
                  onNavigate={handleNavigate}
                  locale={locale}
                  t={t}
                />
              ))}
              {isFetchingNextPage && (
                <div className="notifications-view__loading-more">
                  <Loader2 size={16} className="animate-spin" />
                  <span>{t('media.loadingMore')}</span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
