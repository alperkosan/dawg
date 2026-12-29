/**
 * Feed Sidebar - Nocturnal Studio Rail
 * Every control is functional: Enter Studio CTA, real FollowButton, Refresh, Open in Studio.
 */

import React, { useMemo, useRef } from 'react';
import { ArrowUpRight, RefreshCw, Disc3 } from 'lucide-react';
import { useLocale } from '@/store/useLocaleStore';
import { useOpenStudio } from '@/hooks/useOpenStudio';
import CollabCredits from '../User/CollabCredits';
import FollowButton from '../User/FollowButton';
import { useRailTop } from '../../hooks/useRailTop';
import './FeedSidebar.css';

export default function FeedSidebar({ projects = [], onRefresh, onResetFilters }) {
  const { t } = useLocale();
  const openStudio = useOpenStudio();
  const railRef = useRef(null);
  useRailTop(railRef, '.feed-view__scroll');

  const derivedArtists = useMemo(() => {
    const map = new Map();
    projects.forEach((project) => {
      if (!project?.author) return;
      const id = project.author.id || project.author.username || project.id;
      if (!map.has(id)) {
        map.set(id, {
          id: project.author.id,
          key: id,
          name: project.author.displayName || project.author.username || 'Prodüktör',
          avatar: project.author.avatarUrl,
          isFollowing: Boolean(project.author.isFollowing),
          trackCount: 1,
          bpm: project.bpm || null,
        });
      } else {
        const entry = map.get(id);
        entry.trackCount += 1;
      }
    });
    return Array.from(map.values()).slice(0, 4);
  }, [projects]);

  const latestProjects = useMemo(() => {
    return projects.slice(0, 5).map((project, idx) => ({
      id: project.id,
      index: String(idx + 1).padStart(2, '0'),
      title: project.title,
      collaborators: project.collaborators,
      artist: project.author?.displayName || project.author?.username || '—',
      plays: project.stats?.views || 0,
      bpm: project.bpm || null,
    }));
  }, [projects]);

  return (
    <aside className="feed-sidebar" ref={railRef}>
      {/* Studio Entry Card */}
      <section className="feed-sidebar__card feed-sidebar__card--cta">
        <div className="feed-sidebar__eyebrow">
          <span className="feed-sidebar__rec-dot" aria-hidden="true" />
          <span>{t('media.sidebarCtaEyebrow')}</span>
        </div>
        <h3 className="feed-sidebar__cta-title">{t('media.sidebarCtaTitle')}</h3>
        <p className="feed-sidebar__cta-text">{t('media.sidebarCtaDesc')}</p>
        <button
          type="button"
          className="feed-sidebar__cta-btn"
          onClick={() => openStudio()}
        >
          <span>{t('media.sidebarCtaBtn')}</span>
          <ArrowUpRight size={15} />
        </button>
      </section>

      {/* Active Producers */}
      <section className="feed-sidebar__card">
        <div className="feed-sidebar__card-header">
          <div>
            <p className="feed-sidebar__eyebrow">{t('media.sidebarArtistsEyebrow')}</p>
            <h4>{t('media.sidebarArtistsTitle')}</h4>
          </div>
          {onRefresh && (
            <button
              type="button"
              className="feed-sidebar__text-btn"
              onClick={onRefresh}
              title={t('media.refresh')}
            >
              <RefreshCw size={12} />
              <span>{t('media.refresh')}</span>
            </button>
          )}
        </div>

        {derivedArtists.length === 0 ? (
          <p className="feed-sidebar__empty">{t('media.sidebarArtistsEmpty')}</p>
        ) : (
          <div className="feed-sidebar__list">
            {derivedArtists.map((artist) => (
              <div key={artist.key} className="feed-sidebar__list-item">
                <div className="feed-sidebar__avatar">
                  {artist.avatar ? (
                    <img src={artist.avatar} alt={artist.name} />
                  ) : (
                    <span>{artist.name.charAt(0).toUpperCase()}</span>
                  )}
                </div>
                <div className="feed-sidebar__item-meta">
                  <strong>{artist.name}</strong>
                  <small>
                    {artist.trackCount} {t('media.playlistCount')}
                    {artist.bpm ? ` · ${artist.bpm} BPM` : ''}
                  </small>
                </div>
                {artist.id && (
                  <FollowButton
                    userId={artist.id}
                    initialIsFollowing={artist.isFollowing}
                    variant="compact"
                  />
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Fresh Drops Ledger */}
      <section className="feed-sidebar__card">
        <div className="feed-sidebar__card-header">
          <div>
            <p className="feed-sidebar__eyebrow">{t('media.sidebarTracksEyebrow')}</p>
            <h4>{t('media.sidebarTracksTitle')}</h4>
          </div>
          {onResetFilters && (
            <button
              type="button"
              className="feed-sidebar__text-btn"
              onClick={onResetFilters}
            >
              {t('media.sidebarViewAll')}
            </button>
          )}
        </div>

        {latestProjects.length === 0 ? (
          <p className="feed-sidebar__empty">{t('media.sidebarTracksEmpty')}</p>
        ) : (
          <div className="feed-sidebar__ledger">
            {latestProjects.map((item) => (
              <React.Fragment key={item.id}>
                <button
                  type="button"
                  className="feed-sidebar__ledger-row"
                  onClick={() => openStudio(item.id)}
                  title={t('media.openInDaw')}
                >
                  <span className="feed-sidebar__ledger-idx">{item.index}</span>
                  <div className="feed-sidebar__ledger-info">
                    <strong>{item.title}</strong>
                    <small>
                      {item.artist} · {item.plays} {t('media.plays')}
                    </small>
                  </div>
                  <Disc3 size={14} className="feed-sidebar__ledger-icon" />
                </button>
                <CollabCredits compact collaborators={item.collaborators} />
              </React.Fragment>
            ))}
          </div>
        )}
      </section>
    </aside>
  );
}
