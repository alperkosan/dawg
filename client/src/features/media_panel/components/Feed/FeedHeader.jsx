/**
 * Feed Header - Sleek Studio Command & Filter Bar
 */

import React from 'react';
import {
  Layers,
  TrendingUp,
  Clock,
  Flame,
  Users,
  Search,
  X,
  RefreshCw,
} from 'lucide-react';
import { useLocale } from '@/store/useLocaleStore';
import './FeedHeader.css';

export default function FeedHeader({
  filters,
  onFilterChange,
  searchQuery = '',
  onSearchChange,
  onRefresh,
  isLoading = false,
}) {
  const { t } = useLocale();

  const handleSortChange = (sort) => {
    onFilterChange({ sort });
  };

  const handleFilterChange = (filter) => {
    onFilterChange({ filter });
  };

  return (
    <div className="feed-header">
      <div className="feed-header__inner">
        {/* Primary Scope Tabs */}
        <div className="feed-header__filters" role="group" aria-label={t('media.feed')}>
          <button
            type="button"
            className={`feed-header__filter-btn ${filters.filter === 'all' ? 'active' : ''}`}
            onClick={() => handleFilterChange('all')}
          >
            <Layers size={14} />
            <span>{t('media.filterAll')}</span>
          </button>
          <button
            type="button"
            className={`feed-header__filter-btn ${filters.filter === 'following' ? 'active' : ''}`}
            onClick={() => handleFilterChange('following')}
          >
            <Users size={14} />
            <span>{t('media.filterFollowing')}</span>
          </button>
          <button
            type="button"
            className={`feed-header__filter-btn ${filters.filter === 'trending' ? 'active' : ''}`}
            onClick={() => handleFilterChange('trending')}
          >
            <TrendingUp size={14} />
            <span>{t('media.filterTrending')}</span>
          </button>
        </div>

        {/* Live Search + Sort + Refresh */}
        <div className="feed-header__tools">
          {filters.filter !== 'trending' && (
            <>
              <div className="feed-header__search">
                <Search size={14} className="feed-header__search-icon" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => onSearchChange?.(e.target.value)}
                  placeholder={t('media.searchPlaceholder')}
                  aria-label={t('media.searchPlaceholder')}
                />
                {searchQuery && (
                  <button
                    type="button"
                    className="feed-header__search-clear"
                    onClick={() => onSearchChange?.('')}
                    aria-label={t('media.clearSearch')}
                  >
                    <X size={13} />
                  </button>
                )}
              </div>

              <div className="feed-header__sort" role="group">
                <button
                  type="button"
                  className={`feed-header__sort-btn ${filters.sort === 'recent' ? 'active' : ''}`}
                  onClick={() => handleSortChange('recent')}
                >
                  <Clock size={13} />
                  <span>{t('media.sortRecent')}</span>
                </button>
                <button
                  type="button"
                  className={`feed-header__sort-btn ${filters.sort === 'popular' ? 'active' : ''}`}
                  onClick={() => handleSortChange('popular')}
                >
                  <Flame size={13} />
                  <span>{t('media.sortPopular')}</span>
                </button>
                <button
                  type="button"
                  className={`feed-header__sort-btn ${filters.sort === 'trending' ? 'active' : ''}`}
                  onClick={() => handleSortChange('trending')}
                >
                  <TrendingUp size={13} />
                  <span>{t('media.sortTrending')}</span>
                </button>
              </div>

              <button
                type="button"
                className={`feed-header__refresh-btn ${isLoading ? 'is-spinning' : ''}`}
                onClick={onRefresh}
                title={t('media.refresh')}
                aria-label={t('media.refresh')}
              >
                <RefreshCw size={14} />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
