/**
 * Feed View - Main nocturnal sound feed container
 * Features:
 * - Project feed with server filters + live client search
 * - Infinite scroll pagination
 * - Curated studio sidebar with real follow & studio actions
 */

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { apiClient } from '@/services/api.js';
import { matchesCollaborator } from '@/lib/project/collaborators';
import { useLocale } from '@/store/useLocaleStore';
import FeedHeader from './FeedHeader';
import FeedContent from './FeedContent';
import FeedSidebar from './FeedSidebar';
import TrendingSection from './TrendingSection';
import './FeedView.css';

export default function FeedView() {
  const { t } = useLocale();
  const [filters, setFilters] = useState({
    sort: 'recent', // 'recent' | 'popular' | 'trending'
    filter: 'all', // 'all' | 'following' | 'trending'
    genre: null,
  });
  const [searchQuery, setSearchQuery] = useState('');

  const [projects, setProjects] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [isFetchingNextPage, setIsFetchingNextPage] = useState(false);

  const loadFeed = useCallback(async (page = 1, append = false) => {
    try {
      if (page === 1) {
        setIsLoading(true);
        setError(null);
      } else {
        setIsFetchingNextPage(true);
      }

      const response = await apiClient.getFeed({
        page,
        limit: 20,
        ...filters,
      });

      const incoming = response.projects || [];
      if (append) {
        setProjects((prev) => [...prev, ...incoming]);
      } else {
        setProjects(incoming);
      }

      setHasNextPage(Boolean(response.pagination?.hasMore));
      setCurrentPage(page);
    } catch (err) {
      setError(err);
      setTimeout(() => {
        apiClient.showToast(t('media.feedError'), 'error');
      }, 0);
    } finally {
      setIsLoading(false);
      setIsFetchingNextPage(false);
    }
  }, [filters, t]);

  useEffect(() => {
    if (filters.filter === 'trending') return;
    loadFeed(1, false);
  }, [filters, loadFeed]);

  const handleFilterChange = useCallback((newFilters) => {
    setFilters((prev) => ({ ...prev, ...newFilters }));
    setCurrentPage(1);
    setProjects([]);
  }, []);

  const handleLoadMore = useCallback(() => {
    if (!isFetchingNextPage && hasNextPage) {
      loadFeed(currentPage + 1, true);
    }
  }, [currentPage, hasNextPage, isFetchingNextPage, loadFeed]);

  const handleRefresh = useCallback(() => {
    loadFeed(1, false);
  }, [loadFeed]);

  const visibleProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter((p) => {
      const hay = [
        p.title,
        p.description,
        p.genre,
        p.keySignature,
        p.bpm ? `${p.bpm} bpm` : '',
        p.author?.username && '@' + p.author.username,
        p.author?.displayName,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q) || matchesCollaborator(p, q) || (q === 'collab' && p.collaborators?.length);
    });
  }, [projects, searchQuery]);

  const showTrending = filters.filter === 'trending';

  return (
    <div className="feed-view">
      <FeedHeader
        filters={filters}
        onFilterChange={handleFilterChange}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onRefresh={handleRefresh}
        isLoading={isLoading}
      />
      <div className="feed-view__scroll">
        <div className="feed-view__body">
          <div className="feed-view__content">
            {showTrending ? (
              <TrendingSection />
            ) : (
              <FeedContent
                projects={visibleProjects}
                isLoading={isLoading}
                error={error}
                hasNextPage={hasNextPage && !searchQuery.trim()}
                isFetchingNextPage={isFetchingNextPage}
                onLoadMore={handleLoadMore}
                onRefresh={handleRefresh}
                searchQuery={searchQuery}
                onClearSearch={() => setSearchQuery('')}
              />
            )}
          </div>
          {!showTrending && (
            <FeedSidebar
              projects={projects}
              onRefresh={handleRefresh}
              onResetFilters={() => {
                setSearchQuery('');
                handleFilterChange({ filter: 'all', sort: 'recent' });
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
