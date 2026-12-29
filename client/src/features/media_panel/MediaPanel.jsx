/**
 * Media Panel - Nocturnal Underground Sound Feed Container
 * Hosts Feed, Interactions, and Notifications inside /media or as a DAW panel.
 */

import React, { useEffect, useState } from 'react';
import { getMediaPlayer } from '@/lib/media/MediaPlayer';
import { LayoutGrid, Heart, Bell, ArrowUpRight, Radio } from 'lucide-react';
import { useAuthStore } from '@/store/useAuthStore';
import SessionDirectory from './components/User/SessionDirectory';
import { useLocale } from '@/store/useLocaleStore';
import { useOpenStudio } from '@/hooks/useOpenStudio';
import DawgLogo from '@/components/common/DawgLogo';
import FeedView from './components/Feed/FeedView';
import InteractionsView from './components/Interactions/InteractionsView';
import NotificationsView from './components/Notifications/NotificationsView';
import './MediaPanel.css';

const TABS = {
  FEED: 'feed',
  SESSIONS: 'sessions',
  INTERACTIONS: 'interactions',
  NOTIFICATIONS: 'notifications',
};

export default function MediaPanel() {
  const { t } = useLocale();
  const member = useAuthStore(s => !!s.user && !s.isGuest);
  const openStudio = useOpenStudio();
  const [activeTab, setActiveTab] = useState(TABS.FEED);

  // The player belongs to the whole site; its buttons are gone once this page is
  useEffect(() => () => getMediaPlayer().pause(), []);

  const isStandaloneMedia =
    typeof window !== 'undefined' && window.location.pathname.startsWith('/media');

  const handleOpenStudio = () => {
    openStudio();
  };

  return (
    <div className="media-panel">
      {/* Nocturnal Architectural Top Header */}
      <header className="media-panel__header">
        <div className="media-panel__header-inner">
          <div className="media-panel__brand">
            <div className="media-panel__logo-box">
              <DawgLogo size={28} variant="icon" />
            </div>
            <div className="media-panel__brand-copy">
              <div className="media-panel__eyebrow">
                <span className="media-panel__rec-dot" aria-hidden="true" />
                <span>{t('media.badge')}</span>
              </div>
              <div className="media-panel__title-row">
                <h1 className="media-panel__title">{t('media.headline')}</h1>
                <span className="media-panel__sub">{t('media.subline')}</span>
              </div>
            </div>
          </div>

          <div className="media-panel__nav-group">
            {/* Machined Tab Switcher */}
            <div className="media-panel__tabs" role="tablist" aria-label={t('media.headline')}>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === TABS.FEED}
                className={`media-panel__tab ${activeTab === TABS.FEED ? 'active' : ''}`}
                onClick={() => setActiveTab(TABS.FEED)}
              >
                <LayoutGrid size={14} />
                <span>{t('media.feed')}</span>
              </button>
              {member && <button type="button" role="tab" aria-selected={activeTab === TABS.SESSIONS}
                className={`media-panel__tab ${activeTab === TABS.SESSIONS ? 'active' : ''}`}
                onClick={() => setActiveTab(TABS.SESSIONS)}>
                <Radio size={14} />
                <span>Sessions</span>
              </button>}
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === TABS.INTERACTIONS}
                className={`media-panel__tab ${activeTab === TABS.INTERACTIONS ? 'active' : ''}`}
                onClick={() => setActiveTab(TABS.INTERACTIONS)}
              >
                <Heart size={14} />
                <span>{t('media.interactions')}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === TABS.NOTIFICATIONS}
                className={`media-panel__tab ${activeTab === TABS.NOTIFICATIONS ? 'active' : ''}`}
                onClick={() => setActiveTab(TABS.NOTIFICATIONS)}
              >
                <Bell size={14} />
                <span>{t('media.notifications')}</span>
              </button>
            </div>

            {isStandaloneMedia && (
              <button
                type="button"
                className="media-panel__studio-btn"
                onClick={handleOpenStudio}
              >
                <span>{t('media.openStudio')}</span>
                <ArrowUpRight size={14} />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Active View */}
      <div className="media-panel__content">
        {(activeTab === TABS.FEED || (!member && activeTab === TABS.SESSIONS)) && <FeedView />}
        {member && activeTab === TABS.SESSIONS && <SessionDirectory />}
        {activeTab === TABS.INTERACTIONS && <InteractionsView />}
        {activeTab === TABS.NOTIFICATIONS && <NotificationsView />}
      </div>
    </div>
  );
}
