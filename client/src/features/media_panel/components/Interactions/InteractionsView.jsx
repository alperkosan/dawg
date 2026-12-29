/**
 * Interactions View - User's likes, comments, shares, and remixes
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Heart, Users, MessageCircle, Share2, GitBranch, ListMusic, Loader2, AlertCircle, RefreshCw } from 'lucide-react';
import { apiClient } from '@/services/api.js';
import { useLocale } from '@/store/useLocaleStore';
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
  const [projects, setProjects] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [isFetchingNextPage, setIsFetchingNextPage] = useState(false);

  const latestRequest = useRef(0);

  const loadInteractions = useCallback(async (tab, page = 1, append = false) => {
    const request = ++latestRequest.current;
    try {
      if (page === 1) {
        setIsLoading(true);
        setError(null);
      } else {
        setIsFetchingNextPage(true);
      }

      const response = await apiClient.getInteractions(API_KIND[tab], { page, limit: 20 });
      if (request !== latestRequest.current) return; // another tab was opened meanwhile
      const list = response.projects || [];

      if (append) {
        setProjects((prev) => [...prev, ...list]);
      } else {
        setProjects(list);
      }

      setHasNextPage(Boolean(response.pagination?.hasMore));
      setCurrentPage(page);
    } catch (err) {
      if (request !== latestRequest.current) return;
      setError(err);
      setTimeout(() => {
        apiClient.showToast(t('media.interactionsError'), 'error');
      }, 0);
    } finally {
      if (request === latestRequest.current) {
        setIsLoading(false);
        setIsFetchingNextPage(false);
      }
    }
  }, [t]);

  useEffect(() => {
    setCurrentPage(1);
    setProjects([]);
    loadInteractions(activeTab, 1, false);
  }, [activeTab, loadInteractions]);

  const handleLoadMore = useCallback(() => {
    if (!isFetchingNextPage && hasNextPage) {
      loadInteractions(activeTab, currentPage + 1, true);
    }
  }, [activeTab, currentPage, hasNextPage, isFetchingNextPage, loadInteractions]);

  const scrollContainerRef = useRef(null);
  const observerRef = useRef(null);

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

    const lastCard = scrollContainerRef.current?.lastElementChild;
    if (lastCard) {
      observer.observe(lastCard);
    }

    return () => {
      if (observerRef.current) {
        observerRef.current.disconnect();
      }
    };
  }, [hasNextPage, isFetchingNextPage, handleLoadMore, projects.length]);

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
        <div className="interactions-view__content" ref={scrollContainerRef}>
          {error ? (
            <div className="interactions-view__state">
              <AlertCircle size={26} className="interactions-view__icon--error" />
              <p>{t('media.interactionsError')}</p>
              <button
                type="button"
                onClick={() => loadInteractions(activeTab, 1, false)}
                className="interactions-view__retry-btn"
              >
                <RefreshCw size={14} />
                <span>{t('media.retry')}</span>
              </button>
            </div>
          ) : isLoading && projects.length === 0 ? (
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
              {isFetchingNextPage && (
                <div className="interactions-view__loading-more">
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
