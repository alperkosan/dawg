/**
 * Interactions View - User's likes, comments, shares, and remixes
 */

import React, { useMemo, useState } from 'react';
import { Heart, Users, MessageCircle, Share2, GitBranch, ListMusic, AlertCircle, RefreshCw } from 'lucide-react';
import { apiClient } from '@/services/api.js';
import { usePagedList } from '@/hooks/usePagedList';
import { useAuthStore } from '@/store/useAuthStore';
import { useLocale } from '@/store/useLocaleStore';
import ListEnd from '../ListEnd';
import MembersOnly from '../MembersOnly';
import ProjectCard from '../Feed/ProjectCard';
import ProjectCardSkeleton from '../Feed/ProjectCardSkeleton';
import './InteractionsView.css';

const TABS = {
  LIKES: 'likes',
  COLLABS: 'collabs',
  COMMENTS: 'comments',
  SHARES: 'shares',
  REMIXES: 'remixes',
  PLAYLISTS: 'playlists',
};

const API_KIND = {
  [TABS.LIKES]: 'liked',
  [TABS.COLLABS]: 'collabs',
  [TABS.COMMENTS]: 'commented',
  [TABS.SHARES]: 'shared',
  [TABS.REMIXES]: 'remixes',
  [TABS.PLAYLISTS]: 'playlisted',
};

export default function InteractionsView() {
  const { t } = useLocale();
  const [activeTab, setActiveTab] = useState(TABS.LIKES);
  const member = useAuthStore((s) => s.user?.id);
  const fetchPage = useMemo(() => (member ? (page, limit) => apiClient.getInteractions(API_KIND[activeTab], { page, limit }) : null), [activeTab, member]);
  const list = usePagedList(fetchPage, 'projects');
  const { items: projects, loading, error } = list;

  const getTabIcon = (tab) => {
    switch (tab) {
      case TABS.LIKES:
        return <Heart size={14} />;
      case TABS.COLLABS:
        return <Users size={14} />;
      case TABS.COMMENTS:
        return <MessageCircle size={14} />;
      case TABS.SHARES:
        return <Share2 size={14} />;
      case TABS.REMIXES:
        return <GitBranch size={14} />;
      case TABS.PLAYLISTS:
        return <ListMusic size={14} />;
      default:
        return null;
    }
  };

  const getTabLabel = (tab) => {
    switch (tab) {
      case TABS.LIKES:
        return t('media.tabLikes');
      case TABS.COLLABS:
        return 'Collab';
      case TABS.COMMENTS:
        return t('media.tabComments');
      case TABS.SHARES:
        return t('media.tabShares');
      case TABS.REMIXES:
        return t('media.tabRemixes');
      case TABS.PLAYLISTS:
        return t('media.tabPlaylists');
      default:
        return '';
    }
  };

  return (
    <div className="interactions-view">
      {/* Sub-tab Navigation */}
      <div className="interactions-view__tabs">
        <div className="interactions-view__tabs-inner">
          {Object.values(TABS).map((tab) => (
            <button
              type="button"
              key={tab}
              className={`interactions-view__tab ${activeTab === tab ? 'active' : ''}`}
              aria-pressed={activeTab === tab}
              onClick={() => setActiveTab(tab)}
            >
              {getTabIcon(tab)}
              <span>{getTabLabel(tab)}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Content */}
      <div className="interactions-view__scroll">
        <div className="interactions-view__content">
          {!member ? <MembersOnly /> : error ? (
            <div className="interactions-view__state" role="alert">
              <AlertCircle size={26} className="interactions-view__icon--error" />
              <p>{t('media.interactionsError')}: {error}</p>
              <button
                type="button"
                onClick={list.reload}
                className="interactions-view__retry-btn"
              >
                <RefreshCw size={14} />
                <span>{t('media.retry')}</span>
              </button>
            </div>
          ) : loading && projects.length === 0 ? (
            <div className="interactions-view__list">
              {Array.from({ length: 4 }).map((_, i) => (
                <ProjectCardSkeleton key={i} />
              ))}
            </div>
          ) : projects.length === 0 ? (
            <div className="interactions-view__state">
              {getTabIcon(activeTab)}
              <p>{t(activeTab === TABS.COLLABS ? 'media.collabsEmpty' : 'media.interactionsEmpty')}</p>
            </div>
          ) : (
            <div className="interactions-view__list">
              {projects.map((project) => (
                <ProjectCard key={project.id} project={project} />
              ))}
              <ListEnd list={list} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
