/**
 * Preset Card
 * Individual preset display with download, preview, and rating
 */

import { Download, Loader2, Star, Trash2, User, Calendar } from 'lucide-react';
import { useLocale } from '@/store/useLocaleStore';
import './PresetCard.css';

const ENGINES = { zenith: 'Nova', vasynth: 'Volt' }; // what the instruments are called on screen

/** "3 gün önce" */
function timeAgo(date, locale) {
    const days = Math.max(0, Math.floor((Date.now() - new Date(date)) / 86_400_000));
    const words = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    if (days < 7) return words.format(-days, 'day');
    if (days < 30) return words.format(-Math.floor(days / 7), 'week');
    return days < 365 ? words.format(-Math.floor(days / 30), 'month') : words.format(-Math.floor(days / 365), 'year');
}

/** @param {'download'|'rate'} [working] What is under way for this preset */
export default function PresetCard({ preset, working, onDownload, onRate, onDelete }) {
    const { locale, t } = useLocale();
    const {
        id,
        name,
        description,
        presetType,
        engineType,
        category,
        tags,
        downloadsCount,
        ratingAvg,
        ratingCount,
        userName,
        createdAt,
    } = preset;

    return (
        <div className="preset-card">
            {/* Header */}
            <div className="preset-card-header">
                <div className="preset-card-badges">
                    {category && <div className="preset-card-category">{category}</div>}
                    <div className={`preset-card-engine-badge ${presetType}`}>
                        {ENGINES[engineType] || engineType}
                    </div>
                </div>
                <div className="preset-card-badges">
                    {onDelete && (
                        <button type="button" className="preset-card-download-btn" onClick={onDelete} title={t('presetLib.delete')}
                            aria-label={`${t('presetLib.delete')}: ${name}`}>
                            <Trash2 size={16} />
                        </button>
                    )}
                    <button type="button" className="preset-card-download-btn" onClick={() => onDownload(id)} disabled={Boolean(working)}
                        title={t('presetLib.download')} aria-label={`${t('presetLib.download')}: ${name}`}>
                        {working === 'download' ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
                    </button>
                </div>
            </div>

            {/* Content */}
            <div className="preset-card-content">
                <h3 className="preset-card-name">{name}</h3>
                {description && (
                    <p className="preset-card-description">{description}</p>
                )}

                {/* Tags */}
                {tags && tags.length > 0 && (
                    <div className="preset-card-tags">
                        {tags.slice(0, 3).map(tag => (
                            <span key={tag} className="preset-card-tag">
                                #{tag}
                            </span>
                        ))}
                    </div>
                )}
            </div>

            {/* Footer */}
            <div className="preset-card-footer">
                {/* Stats */}
                <div className="preset-card-stats">
                    <div className="preset-card-stat">
                        <Star size={14} fill={ratingAvg ? 'currentColor' : 'none'} />
                        <span>{ratingCount ? Number(ratingAvg).toFixed(1) : t('presetLib.noRating')}</span>
                        {ratingCount > 0 && <span className="preset-card-stat-count">({ratingCount})</span>}
                    </div>
                    <div className="preset-card-stat">
                        <Download size={14} />
                        <span>{downloadsCount >= 1000 ? `${(downloadsCount / 1000).toFixed(1)}k` : (downloadsCount || 0)}</span>
                    </div>
                </div>

                {/* Meta */}
                <div className="preset-card-meta">
                    <div className="preset-card-author">
                        <User size={12} />
                        <span>{userName}</span>
                    </div>
                    <div className="preset-card-date">
                        <Calendar size={12} />
                        <span>{timeAgo(createdAt, locale)}</span>
                    </div>
                </div>
            </div>

            {/* Rating Stars (hover to rate) */}
            <div className="preset-card-rating">
                {[1, 2, 3, 4, 5].map(star => (
                    <button
                        key={star}
                        type="button"
                        disabled={Boolean(working)}
                        className={`preset-card-star ${star <= Math.round(ratingAvg || 0) ? 'filled' : ''}`}
                        onClick={() => onRate(id, star)}
                        title={t('presetLib.rate', { n: star })}
                        aria-label={t('presetLib.rate', { n: star })}
                    >
                        <Star size={14} fill={star <= Math.round(ratingAvg || 0) ? 'currentColor' : 'none'} />
                    </button>
                ))}
            </div>
        </div>
    );
}
