import React from 'react';
import { X } from 'lucide-react';
import { useFileBrowserStore } from '@/store/useFileBrowserStore';
import { skippedText } from '@/store/soundUploads';
import { formatBytes } from '@/lib/utils/formatBytes';
import { useLocale } from '@/store/useLocaleStore';

const NAMES_SHOWN = 50; // of each reason; more than that nobody reads one by one

/** Failed sounds under the reason they share */
function byReason(failed) {
    const groups = new Map();
    for (const { name, why } of failed) groups.set(why, [...(groups.get(why) ?? []), name]);
    return [...groups];
}

function Upload({ upload }) {
    const { t, locale } = useLocale();
    const { stopUpload, retryUpload, uploadFitting } = useFileBrowserStore.getState();
    const { id, stage, total, done, bytes, sent } = upload;
    const size = (n) => formatBytes(n, locale);
    const stop = () => stopUpload(id);

    if (stage === 'room') {
        return (
            <section className="upload-card upload-card--problem" role="alert">
                <p>{t('browser.noRoom', { needed: size(upload.needed), free: size(upload.free) })}</p>
                <div className="upload-card__actions">
                    <button type="button" onClick={stop}>{t('browser.cancel')}</button>
                    {upload.fitting > 0 && (
                        <button type="button" className="upload-card__main" onClick={() => uploadFitting(id)}>{t('browser.sendFitting', { n: upload.fitting })}</button>
                    )}
                </div>
            </section>
        );
    }

    if (stage === 'failed') {
        return (
            <section className="upload-card upload-card--problem" role="alert">
                <header>
                    <strong>{t('browser.notUploaded', { n: upload.failed.length })}</strong>
                    <button type="button" className="upload-card__close" aria-label={t('browser.close')} title={t('browser.close')} onClick={stop}><X size={14} /></button>
                </header>
                {upload.uploaded > 0 && <p>{t('browser.arrived', { n: upload.uploaded })}</p>}
                <ul className="upload-card__failed">
                    {byReason(upload.failed).map(([why, names]) => (
                        <li key={why}>
                            <b>{names.length > 1 ? `${names.length}: ` : ''}{why}</b>
                            {names.slice(0, NAMES_SHOWN).map((name, i) => <span key={i} title={name}>{name}</span>)}
                            {names.length > NAMES_SHOWN && <span>{t('browser.more', { n: names.length - NAMES_SHOWN })}</span>}
                        </li>
                    ))}
                </ul>
                {Object.keys(upload.skipped).length > 0 && <p>{t('browser.skipped', { list: skippedText(upload.skipped) })}</p>}
                {upload.canRetry && (
                    <div className="upload-card__actions">
                        <button type="button" className="upload-card__main" onClick={() => retryUpload(id)}>{t('browser.retry')}</button>
                    </div>
                )}
            </section>
        );
    }

    const sending = stage === 'sending';
    return (
        <section className="upload-card">
            <header>
                <span role="status">{t(sending ? 'browser.sending' : stage === 'stopping' ? 'browser.stopping' : 'browser.reading', { done, total })}</span>
                <button type="button" className="upload-card__close" disabled={stage === 'stopping'} aria-label={t('browser.stopUpload')} title={t('browser.stopUpload')} onClick={stop}><X size={14} /></button>
            </header>
            <div className={`upload-card__bar ${sending ? '' : 'upload-card__bar--waiting'}`} role="progressbar" aria-label={t('browser.upload')}
                aria-valuemin={0} aria-valuemax={100} aria-valuenow={sending && bytes ? Math.round((sent / bytes) * 100) : undefined}>
                <span style={sending ? { width: `${bytes ? (sent / bytes) * 100 : 0}%` } : undefined} />
            </div>
            {sending && <p className="upload-card__numbers">{size(sent)} / {size(bytes)}</p>}
        </section>
    );
}

/** The uploads under way, and those that have something to say. Apart from the panel, so the tree is not drawn for every piece. */
export function UploadCards() {
    const uploads = useFileBrowserStore((state) => state.uploads);
    return uploads.length > 0 && (
        <div className="file-browser__uploads">{uploads.map((upload) => <Upload key={upload.id} upload={upload} />)}</div>
    );
}
