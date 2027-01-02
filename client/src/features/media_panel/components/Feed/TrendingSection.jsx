/**
 * Trending Section - Nocturnal Charts & Rising Sessions
 */

import React, { useMemo, useState } from 'react';
import { TrendingUp, RefreshCw } from 'lucide-react';
import { apiClient } from '@/services/api.js';
import { usePagedList } from '@/hooks/usePagedList';
import { useAuthStore } from '@/store/useAuthStore';
import { useLocale } from '@/store/useLocaleStore';
import ProjectCard from './ProjectCard';
import ProjectCardSkeleton from './ProjectCardSkeleton';
import './TrendingSection.css';

export default function TrendingSection() {
  const { t } = useLocale();
  const [timeframe, setTimeframe] = useState('24h');
  const member = useAuthStore((s) => s.user?.id);
  const fetchPage = useMemo(() => (_page, limit) => apiClient.getTrending({ timeframe, limit }), [timeframe, member]); // eslint-disable-line react-hooks/exhaustive-deps
  const { items: projects, loading, error, reload } = usePagedList(fetchPage, 'projects');

  const timeframes = [
    { label: t('media.trending24h'), value: '24h' },
    { label: t('media.trending7d'), value: '7d' },
    { label: t('media.trending30d'), value: '30d' },
    { label: t('media.trendingAll'), value: 'all' },
  ];

  return (
    <div className="trending-section">
      <div className="trending-section__header">
        <div className="trending-section__heading">
          <div className="trending-section__eyebrow">
            <TrendingUp size={12} />
            <span>{t('media.trendingEyebrow')}</span>
          </div>
          <h2>{t('media.trendingTitle')}</h2>
        </div>

        <div className="trending-section__timeframes" role="group">
          {timeframes.map((tf) => (
            <button
              type="button"
              key={tf.value}
              className={`trending-section__timeframe-btn ${timeframe === tf.value ? 'active' : ''}`}
              onClick={() => setTimeframe(tf.value)}
            >
              {tf.label}
            </button>
          ))}
        </div>
      </div>

      {loading && projects.length === 0 ? (
        <div className="trending-section__list">
          {Array.from({ length: 4 }).map((_, i) => (
            <ProjectCardSkeleton key={i} />
          ))}
        </div>
      ) : error ? (
        <div className="trending-section__state" role="alert">
          <p>{t('media.trendingError')}: {error}</p>
          <button type="button" onClick={reload}>
            <RefreshCw size={14} />
            <span>{t('media.retry')}</span>
          </button>
        </div>
      ) : projects.length === 0 ? (
        <div className="trending-section__state">
          <TrendingUp size={28} />
          <p>{t('media.trendingEmpty')}</p>
        </div>
      ) : (
        <div className="trending-section__list">
          {projects.map((project, index) => (
            <div key={project.id} className="trending-section__item">
              <div
                className={`trending-section__rank ${
                  index === 0
                    ? 'trending-section__rank--1'
                    : index === 1
                    ? 'trending-section__rank--2'
                    : index === 2
                    ? 'trending-section__rank--3'
                    : ''
                }`}
              >
                <span>{String(index + 1).padStart(2, '0')}</span>
              </div>
              <div className="trending-section__card-wrap">
                <ProjectCard project={project} />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
