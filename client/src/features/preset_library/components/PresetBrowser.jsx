/**
 * Preset Browser Component
 * The presets of a tab: loading, putting one on the open instrument, rating and deleting
 */

import { useMemo, useState } from 'react';
import { Loader, RefreshCw } from 'lucide-react';
import ConfirmationModal from '@/components/common/ConfirmationModal';
import { usePagedList } from '@/hooks/usePagedList';
import { apiClient, failureReason } from '@/services/api.js';
import { usePanelsStore } from '@/store/usePanelsStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { cleanPatch, isSynth, savedPatch } from '@/lib/audio/synth/synthPatch';
import { applyPatch } from '@/features/instrument_editor/panel/instrumentSound';
import MembersOnly from '@/features/media_panel/components/MembersOnly';
import { askMember, useAuthStore } from '@/store/useAuthStore';
import { useLocale } from '@/store/useLocaleStore';
import PresetCard from './PresetCard';
import './PresetBrowser.css';

/** Where services/instrumentPresets.js finds them for the preset list of an instrument */
function keepDownloaded(preset) {
    let kept;
    try { kept = JSON.parse(localStorage.getItem('downloaded_presets')); } catch { /* unreadable: begin anew */ }
    const others = (Array.isArray(kept) ? kept : []).filter((p) => p.id !== preset.id);
    localStorage.setItem('downloaded_presets', JSON.stringify([...others, {
        id: preset.id,
        userId: preset.userId,
        name: preset.name,
        presetType: preset.presetType,
        engineType: preset.engineType,
        author: preset.userName,
        presetData: preset.presetData,
        downloadedAt: new Date().toISOString(),
    }]));
}

/** Puts it on the instrument whose window is open, if it is the same engine. */
function putOnOpenInstrument(preset) {
    const { panels, instrumentEditorId } = usePanelsStore.getState();
    const open = panels['instrument-editor']?.isOpen && useInstrumentsStore.getState().instruments.find((i) => i.id === instrumentEditorId);
    const engine = preset.engineType.toLowerCase();
    if (!open || open.type !== engine || !isSynth(engine) || !preset.presetData) return false;
    applyPatch(open, savedPatch(engine, cleanPatch(engine, preset.presetData)), { presetId: preset.id });
    return true;
}

/** @param {'browse'|'mine'|'downloads'} tab */
export default function PresetBrowser({ tab, filters }) {
    const { t } = useLocale();
    const userId = useAuthStore(state => state.user?.id);
    const [working, setWorking] = useState({}); // id: 'download' | 'rate'
    const [deleting, setDeleting] = useState(null); // { id, name, busy, error }

    const closed = tab !== 'browse' && !userId;
    const fetchPage = useMemo(() => {
        if (closed) return null;
        const { sortBy, search, presetType } = filters;
        const asked = { presetType, search: search || undefined };
        if (tab === 'downloads') return (page, limit) => apiClient.getMyDownloads({ ...asked, page, limit });
        return (page, limit) => apiClient.getPresets({ ...asked, page, limit, ...(tab === 'mine' ? { userId } : { public: true, sortBy }) });
    }, [tab, filters, userId, closed]);
    const list = usePagedList(fetchPage, 'presets');

    const work = async (id, name, job, failed) => {
        if (working[id] || !askMember()) return;
        setWorking((now) => ({ ...now, [id]: name }));
        try {
            await job();
        } catch (error) {
            console.error(`Preset ${name} failed:`, error);
            const full = error.name === 'QuotaExceededError';
            apiClient.showToast(full ? `${t(failed)}: ${t('presetLib.noRoom')}` : t(failed), 'error');
        } finally {
            setWorking((now) => ({ ...now, [id]: undefined }));
        }
    };

    const handleDownload = (id) => work(id, 'download', async () => {
        const { preset } = await apiClient.downloadPreset(id);
        const applied = preset.presetType === 'instrument' && putOnOpenInstrument(preset);
        list.change(id, { downloadsCount: preset.downloadsCount });
        keepDownloaded(preset);
        const told = applied ? 'presetLib.applied' : preset.presetType === 'instrument' ? 'presetLib.downloaded' : 'presetLib.downloadedEffect';
        apiClient.showToast(t(told, { name: preset.name }), 'success');
    }, 'presetLib.downloadFailed');

    const handleRate = (id, rating) => work(id, 'rate', async () => {
        const { ratingAvg, ratingCount } = await apiClient.ratePreset(id, rating);
        list.change(id, { ratingAvg, ratingCount });
        apiClient.showToast(t('presetLib.rated'), 'success', 2500);
    }, 'presetLib.rateFailed');

    const handleDelete = async () => {
        const { id, name } = deleting;
        setDeleting((now) => ({ ...now, busy: true, error: null }));
        try {
            await apiClient.deletePreset(id);
        } catch (error) {
            if (error.status !== 404) { // gone already is as good as deleted
                setDeleting((now) => ({ ...now, busy: false, error: failureReason(error) }));
                return;
            }
        }
        list.remove(id);
        setDeleting(null);
        apiClient.showToast(t('presetLib.deleted', { name }), 'success');
    };

    if (closed) return <MembersOnly />;
    if (list.error) {
        return (
            <div className="preset-browser-empty" role="alert">
                <p>{t('presetLib.loadFailed')}: {list.error}</p>
                <button type="button" className="preset-browser-load-more" onClick={list.reload}><RefreshCw size={14} /> {t('presetLib.retry')}</button>
            </div>
        );
    }
    if (list.items.length === 0 && list.loading) {
        return (
            <div className="preset-browser-loading" role="status">
                <Loader className="spinner" size={32} />
                <p>{t('presetLib.loading')}</p>
            </div>
        );
    }

    return (
        <div className="preset-browser">
            {list.items.length === 0 && !list.hasMore && (
                <div className="preset-browser-empty">
                    <p>{t(filters.search ? 'presetLib.noMatch' : 'presetLib.empty')}</p>
                    {!filters.search && tab !== 'browse' && <p className="preset-browser-empty-hint">{t(`presetLib.${tab}Empty`)}</p>}
                </div>
            )}
            <div className="preset-browser-grid">
                {list.items.map((preset) => (
                    <PresetCard
                        key={preset.id}
                        preset={preset}
                        working={working[preset.id]}
                        onDownload={handleDownload}
                        onRate={handleRate}
                        onDelete={tab === 'mine' ? () => setDeleting({ id: preset.id, name: preset.name }) : undefined}
                    />
                ))}
            </div>

            {list.moreError && <p className="preset-browser-more-failed" role="alert">{list.moreError}</p>}
            {list.hasMore && (
                <button type="button" className="preset-browser-load-more" onClick={list.loadMore} disabled={list.loadingMore}>
                    {t(list.loadingMore ? 'presetLib.loading' : list.moreError ? 'presetLib.retry' : 'presetLib.more')}
                </button>
            )}

            <ConfirmationModal
                isOpen={Boolean(deleting)}
                variant="danger"
                title={t('presetLib.deleteTitle')}
                message={t('presetLib.deleteText', { name: deleting?.name })}
                confirmText={t('presetLib.delete')}
                cancelText={t('presetLib.cancel')}
                busy={deleting?.busy}
                busyText={t('presetLib.deleting')}
                error={deleting?.error}
                onConfirm={handleDelete}
                onCancel={() => setDeleting(null)}
            />
        </div>
    );
}
