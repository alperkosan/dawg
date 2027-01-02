/**
 * Feed Content - Nocturnal sound feed stream
 */

import React from 'react';
import { RefreshCw, AlertCircle, Disc3, SearchX } from 'lucide-react';
import { useLocale } from '@/store/useLocaleStore';
import ListEnd from '../ListEnd';
import ProjectCard from './ProjectCard';
import ProjectCardSkeleton from './ProjectCardSkeleton';
import './FeedContent.css';

/**
 * @param {object} list From usePagedList
 * @param {boolean} searching The server has not been asked for the words in the search box yet
 */
export default function FeedContent({ projects, list, searching, searchQuery = '', following, onClearSearch }) {
  const { t } = useLocale();

  if (list.error) {
    return (
      <div className="feed-content__state" role="alert">
        <AlertCircle size={26} className="feed-content__state-icon feed-content__state-icon--error" />
        <h3>{t('media.feedError')}</h3>
        <p>{list.error}</p>
        <button type="button" onClick={list.reload} className="feed-content__retry-btn">
          <RefreshCw size={14} />
          <span>{t('media.retry')}</span>
        </button>
      </div>
    );
  }

  if (projects.length === 0 && (list.loading || searching)) {
    return (
      <div className="feed-content">
        {Array.from({ length: 4 }).map((_, i) => (
          <ProjectCardSkeleton key={i} />
        ))}
      </div>
    );
  }

  if (projects.length === 0) {
    return (
      <div className="feed-content__state">
        {searchQuery
          ? <SearchX size={28} className="feed-content__state-icon" />
          : <Disc3 size={28} className="feed-content__state-icon" />}
        <h3>{t(searchQuery ? 'media.searchEmpty' : following ? 'media.followingEmpty' : 'media.feedEmpty')}</h3>
        {!searchQuery && <p>{t(following ? 'media.followingEmptySub' : 'media.feedEmptySub')}</p>}
        <button type="button" onClick={searchQuery ? onClearSearch : list.reload} className="feed-content__retry-btn">
          <RefreshCw size={14} />
          <span>{t(searchQuery ? 'media.clearSearch' : 'media.refresh')}</span>
        </button>
      </div>
    );
  }

  return (
    <div className="feed-content">
      {projects.map((project) => <ProjectCard key={project.id} project={project} />)}
      {!searching && <ListEnd list={list} />}
    </div>
  );
}
