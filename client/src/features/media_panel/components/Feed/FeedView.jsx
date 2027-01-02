/**
 * Feed View - Main nocturnal sound feed container
 * Published songs with filters and search, and the rail of the studio beside them
 */

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { apiClient } from '@/services/api.js';
import { usePagedList } from '@/hooks/usePagedList';
import { matchesCollaborator } from '@/lib/project/collaborators';
import { useAuthStore } from '@/store/useAuthStore';
import MembersOnly from '../MembersOnly';
import FeedHeader from './FeedHeader';
import FeedContent from './FeedContent';
import FeedSidebar from './FeedSidebar';
import TrendingSection from './TrendingSection';
import './FeedView.css';

/** What the server will find as well: for the songs that are here already, without waiting for it. */
function matches(song, text) {
  const q = text.toLowerCase();
  return [song.title, song.description, song.keySignature, song.bpm && `${song.bpm} bpm`, song.author?.username && `@${song.author.username}`, song.author?.displayName]
    .some((words) => words?.toLowerCase().includes(q)) || matchesCollaborator(song, q) || (q === 'collab' && song.collaborators?.length > 0);
}

export default function FeedView() {
  const member = useAuthStore((s) => s.user?.id);
  const [filters, setFilters] = useState({
    sort: 'recent', // 'recent' | 'popular' | 'trending'
    filter: 'all', // 'all' | 'following' | 'trending'
  });
  const [searchQuery, setSearchQuery] = useState('');
  const query = searchQuery.trim();
  const [asked, setAsked] = useState(''); // what the server was asked for

  useEffect(() => {
    const timer = setTimeout(() => setAsked(query), query ? 350 : 0);
    return () => clearTimeout(timer);
  }, [query]);

  const showTrending = filters.filter === 'trending';
  const closed = filters.filter === 'following' && !member;
  // Another member is another feed: what is liked and who is followed comes with it
  const fetchPage = useMemo(() => (showTrending || closed ? null
    : (page, limit) => apiClient.getFeed({ page, limit, ...filters, search: asked })), [filters, asked, showTrending, closed, member]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = usePagedList(fetchPage, 'projects');

  const handleFilterChange = useCallback((newFilters) => setFilters((prev) => ({ ...prev, ...newFilters })), []);
  const songs = useMemo(() => (query === asked ? list.items : list.items.filter((song) => matches(song, query))), [list.items, query, asked]);

  return (
    <div className="feed-view">
      <FeedHeader
        filters={filters}
        onFilterChange={handleFilterChange}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onRefresh={list.reload}
        isLoading={list.loading && !closed}
      />
      <div className="feed-view__scroll">
        <div className="feed-view__body">
          <div className="feed-view__content">
            {showTrending ? <TrendingSection /> : closed ? <MembersOnly /> : (
              <FeedContent
                projects={songs}
                list={list}
                searching={query !== asked}
                searchQuery={query}
                following={filters.filter === 'following'}
                onClearSearch={() => setSearchQuery('')}
              />
            )}
          </div>
          {!showTrending && (
            <FeedSidebar
              projects={list.items}
              onRefresh={closed ? undefined : list.reload}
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
