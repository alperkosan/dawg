/**
 * Media Panel - Main container for feed, interactions, and notifications
 */

import React, { useState } from 'react';
import { LayoutGrid, Heart, Bell } from 'lucide-react';
import { useLocale } from '@/store/useLocaleStore';
import { BRAND_ASSETS } from '@/config/brandAssets';
import DawgLogo from '@/components/common/DawgLogo';
import FeedView from './components/Feed/FeedView';
import InteractionsView from './components/Interactions/InteractionsView';
import NotificationsView from './components/Notifications/NotificationsView';
import './MediaPanel.css';

const TABS = {
  FEED: 'feed',
  INTERACTIONS: 'interactions',
  NOTIFICATIONS: 'notifications',
};

export default function MediaPanel() {
  const { t } = useLocale();
  const [activeTab, setActiveTab] = useState(TABS.FEED);

  return (
    <div className="media-panel">
      {/* Branded Atmospheric Hero Strip */}
      <div
        className="media-panel__hero"
        style={{ backgroundImage: `url(${BRAND_ASSETS.socialHero})` }}
      >
        <div className="media-panel__hero-overlay" />
        <div className="media-panel__hero-inner">
          <div className="media-panel__hero-brand">
            <DawgLogo size={34} variant="icon" />
            <div>
              <div className="media-panel__hero-badge">{t('media.badge')}</div>
              <h1 className="media-panel__hero-title">{t('media.headline')}</h1>
              <p className="media-panel__hero-sub">{t('media.subline')}</p>
            </div>
          </div>

          {/* Tab Navigation */}
          <div className="media-panel__tabs">
            <button
              className={`media-panel__tab ${activeTab === TABS.FEED ? 'active' : ''}`}
              onClick={() => setActiveTab(TABS.FEED)}
            >
              <LayoutGrid size={16} />
              <span>{t('media.feed')}</span>
            </button>
            <button
              className={`media-panel__tab ${activeTab === TABS.INTERACTIONS ? 'active' : ''}`}
              onClick={() => setActiveTab(TABS.INTERACTIONS)}
            >
              <Heart size={16} />
              <span>{t('media.interactions')}</span>
            </button>
            <button
              className={`media-panel__tab ${activeTab === TABS.NOTIFICATIONS ? 'active' : ''}`}
              onClick={() => setActiveTab(TABS.NOTIFICATIONS)}
            >
              <Bell size={16} />
              <span>{t('media.notifications')}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Tab Content */}
      <div className="media-panel__content">
        {activeTab === TABS.FEED && <FeedView />}
        {activeTab === TABS.INTERACTIONS && <InteractionsView />}
        {activeTab === TABS.NOTIFICATIONS && <NotificationsView />}
      </div>
    </div>
  );
}

