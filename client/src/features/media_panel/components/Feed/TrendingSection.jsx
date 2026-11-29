/**
 * Trending Section - Nocturnal Charts & Rising Sessions
 */

import React, { useState, useEffect, useCallback } from 'react';
import { TrendingUp, RefreshCw } from 'lucide-react';
import { apiClient } from '@/services/api.js';
import { useLocale } from '@/store/useLocaleStore';
import ProjectCard from './ProjectCard';
import ProjectCardSkeleton from './ProjectCardSkeleton';
import './TrendingSection.css';

export default function TrendingSection({
  onProjectClick,
  limit = 20,
}) {
  const { t } = useLocale();
  const [timeframe, setTimeframe] = useState('24h');
  const [projects, setProjects] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);

  const timeframes = [
    { label: t('media.trending24h'), value: '24h' },
    { label: t('media.trending7d'), value: '7d' },
    { label: t('media.trending30d'), value: '30d' },
    { label: t('media.trendingAll'), value: 'all' },
  ];

  const loadTrending = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    try {
      if (apiClient.getTrending) {
        const response = await apiClient.getTrending({
          timeframe,
          limit,
        });
        setProjects(response.projects || []);
      } else {
        const response = await apiClient.getFeed({
          sort: 'trending',
          filter: 'all',
          limit,
        });
        setProjects(response.projects || []);
      }
    } catch (err) {
      setError(err);
      console.error('Failed to load trending:', err);
      apiClient.showToast(t('media.trendingError'), 'error');
    } finally {
      setIsLoading(false);
    }
  }, [timeframe, limit, t]);

  useEffect(() => {
    loadTrending();
  }, [loadTrending]);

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

      {isLoading ? (
        <div className="trending-section__list">
          {Array.from({ length: 4 }).map((_, i) => (
            <ProjectCardSkeleton key={i} />
          ))}
        </div>
      ) : error ? (
        <div className="trending-section__state">
          <p>{t('media.trendingError')}</p>
          <button type="button" onClick={loadTrending}>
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
                <ProjectCard
                  project={project}
                  onClick={() => onProjectClick?.(project)}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
