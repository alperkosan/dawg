/**
 * Feed Content - Nocturnal sound feed stream
 */

import React, { useEffect, useRef } from 'react';
import { Loader2, RefreshCw, AlertCircle, Disc3, SearchX } from 'lucide-react';
import { useLocale } from '@/store/useLocaleStore';
import ProjectCard from './ProjectCard';
import ProjectCardSkeleton from './ProjectCardSkeleton';
import './FeedContent.css';

export default function FeedContent({
  projects,
  isLoading,
  error,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
  onRefresh,
  searchQuery = '',
  onClearSearch,
}) {
  const { t } = useLocale();
  const scrollContainerRef = useRef(null);
  const observerRef = useRef(null);

  // Infinite scroll: Observe last element
  useEffect(() => {
    if (!hasNextPage || isFetchingNextPage) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) {
          onLoadMore();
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
  }, [hasNextPage, isFetchingNextPage, onLoadMore, projects.length]);

  if (error) {
    return (
      <div className="feed-content__state">
        <AlertCircle size={26} className="feed-content__state-icon feed-content__state-icon--error" />
        <h3>{t('media.feedError')}</h3>
        <button type="button" onClick={onRefresh} className="feed-content__retry-btn">
          <RefreshCw size={14} />
          <span>{t('media.retry')}</span>
        </button>
      </div>
    );
  }

  if (isLoading && projects.length === 0) {
    return (
      <div className="feed-content" ref={scrollContainerRef}>
        {Array.from({ length: 4 }).map((_, i) => (
          <ProjectCardSkeleton key={i} />
        ))}
      </div>
    );
  }

  if (projects.length === 0) {
    const isSearching = Boolean(searchQuery.trim());
    return (
      <div className="feed-content__state">
        {isSearching ? (
          <SearchX size={28} className="feed-content__state-icon" />
        ) : (
          <Disc3 size={28} className="feed-content__state-icon" />
        )}
        <h3>{isSearching ? t('media.searchEmpty') : t('media.feedEmpty')}</h3>
        {!isSearching && <p>{t('media.feedEmptySub')}</p>}
        <button
          type="button"
          onClick={isSearching ? onClearSearch : onRefresh}
          className="feed-content__retry-btn"
        >
          <RefreshCw size={14} />
          <span>{isSearching ? t('media.clearSearch') : t('media.refresh')}</span>
        </button>
      </div>
    );
  }

  return (
    <div className="feed-content" ref={scrollContainerRef}>
      {projects.map((project) => (
        <ProjectCard key={project.id} project={project} />
      ))}
      {isFetchingNextPage && (
        <div className="feed-content__loading">
          <Loader2 size={16} className="animate-spin" />
          <span>{t('media.loadingMore')}</span>
        </div>
      )}
    </div>
  );
}
