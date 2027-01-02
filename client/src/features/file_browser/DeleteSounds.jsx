import React, { useEffect, useState } from 'react';
import ConfirmationModal from '@/components/common/ConfirmationModal';
import { findNode, useFileBrowserStore } from '@/store/useFileBrowserStore';
import { whyNot } from '@/store/soundUploads';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useProjectAudioStore } from '@/store/useProjectAudioStore';
import { useSoundPreviewStore } from '@/store/useSoundPreviewStore';
import { useLocale } from '@/store/useLocaleStore';
import { apiClient } from '@/services/api';
import { formatBytes } from '@/lib/utils/formatBytes';

const TITLES_SHOWN = 5;

/** Is one of these, or something in them, part of what is open in the studio? Perhaps not saved yet */
function inOpenProject(ids) {
    const { fileTree } = useFileBrowserStore.getState();
    const sounds = new Set();
    const collect = (node) => (node.children ? node.children.forEach(collect) : sounds.add(node.id));
    ids.map((id) => findNode(fileTree, id)).filter(Boolean).forEach(collect);
    const { instruments } = useInstrumentsStore.getState();
    const urls = [...instruments, ...instruments.flatMap((i) => i.multiSamples || []), ...useProjectAudioStore.getState().samples].map((item) => item.url);
    return urls.some((url) => typeof url === 'string' && url.split('/').some((part) => sounds.has(part)));
}

/** Asks before sounds and folders are deleted for good, says what goes with them, and stays until it is done. */
export function DeleteSounds({ nodes, onClose }) {
    const { t, locale } = useLocale();
    const [usage, setUsage] = useState(null); // null: still looking; { failed: true }: could not be found out
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const ids = nodes.map((node) => node.id);

    useEffect(() => {
        let here = true;
        const look = async () => {
            const found = await useFileBrowserStore.getState().usageOf(ids).catch(() => ({ failed: true }));
            if (here) setUsage(found);
        };
        look();
        return () => { here = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- the window is opened anew for other sounds
    }, []);

    const remove = async () => {
        setBusy(true);
        setError(null);
        try {
            await useFileBrowserStore.getState().deleteNodes(ids);
            useSoundPreviewStore.getState().stop();
            const message = nodes.length === 1 ? t('browser.deletedOne', { name: nodes[0].name }) : t('browser.deletedMany', { n: nodes.length });
            apiClient.showToast(message, 'success', 3000);
            onClose();
        } catch (failure) {
            setError(t('browser.deleteFailed', { reason: whyNot(failure) }));
            setBusy(false);
        }
    };

    const titles = (usage?.projects ?? []).map(({ title, inTrash }) => (inTrash ? t('browser.inTrash', { name: title }) : title));
    if (usage && !titles.length && inOpenProject(ids)) titles.push(t('browser.openProject'));
    const names = titles.slice(0, TITLES_SHOWN).join(', ') + (titles.length > TITLES_SHOWN ? ` ${t('browser.more', { n: titles.length - TITLES_SHOWN })}` : '');
    const isPlain = nodes.length === 1 && !nodes[0].children; // one sound: its size is no news

    return (
        <ConfirmationModal
            isOpen
            variant="danger"
            title={t('browser.deleteTitle')}
            message={(
                <>
                    <p>{nodes.length === 1 ? t('browser.deleteText', { name: nodes[0].name }) : t('browser.deleteManyText', { n: nodes.length })}</p>
                    {!usage && <p role="status">{t('browser.deleteChecking')}</p>}
                    {usage?.sounds > 0 && !isPlain && <p>{t('browser.deleteContents', { n: usage.sounds, size: formatBytes(usage.bytes, locale) })}</p>}
                    {names && <p>{t('browser.deleteUsed', { names })}</p>}
                    {usage?.failed && <p>{t('browser.deleteUnknown')}</p>}
                </>
            )}
            confirmText={t('browser.delete')}
            cancelText={t('browser.cancel')}
            canConfirm={Boolean(usage)}
            busy={busy}
            busyText={t('browser.deleting')}
            error={error}
            onConfirm={remove}
            onCancel={onClose}
        />
    );
}
