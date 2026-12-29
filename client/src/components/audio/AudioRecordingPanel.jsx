import { useEffect, useState } from 'react';
import { workspaceSignal } from '@/lib/project/workspaceLifetime';
import { Mic, Pause, Play, Plus, RefreshCw, Square, X } from 'lucide-react';
import { useAudioRecording } from '@/hooks/useAudioRecording';
import { useArrangementStore } from '@/store/useArrangementStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { useLocale } from '@/store/useLocaleStore';
import './AudioRecordingPanel.css';

function download(blob) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'Recording.wav';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function Takes({ trackId, busy }) {
    const { t } = useLocale();
    const clips = useArrangementStore(s => s.arrangementClips);
    const groups = new Map();
    for (const clip of clips) {
        if (!clip.takeGroup || clip.trackId !== trackId) continue;
        if (!groups.has(clip.takeGroup)) groups.set(clip.takeGroup, []);
        groups.get(clip.takeGroup).push(clip);
    }
    return Array.from(groups, ([id, takes]) => takes.length > 1 && (
        <label key={id}>
            {t('recording.take')} · {takes[0].name}
            <select disabled={busy} value={takes.find(c => !c.muted)?.id || ''}
                onChange={e => useArrangementStore.getState().selectRecordingTake(e.target.value)}>
                <option disabled value="">{t('recording.muted')}</option>
                {takes.map((take, index) => (
                    <option key={take.id} disabled={take.locked} value={take.id}>
                        {index + 1} · {take.name} · {take.duration.toFixed(2)} {t('recording.beats')}
                    </option>
                ))}
            </select>
        </label>
    ));
}

export const AudioRecordingPanel = ({ isOpen, onClose }) => {
    const { t } = useLocale();
    const tracks = useArrangementStore(s => s.arrangementTracks);
    const pattern = usePlaybackStore(s => s.playbackMode !== 'song');
    const {
        audioRecorder, availableDevices, selectedDeviceId, currentState, isRecording, isPaused, isMonitoring,
        recordingDuration, inputLevel, error, pending, busy, initialize, saved, mimeType
    } = useAudioRecording();
    const [selected, setSelected] = useState('');
    const [armed, setArmed] = useState('');
    // Two different project snapshots may reuse the same track IDs.
    useEffect(() => {
        const reset = () => {
            setSelected('');
            setArmed('');
            workspaceSignal().addEventListener('abort', reset, { once: true });
        };
        workspaceSignal().addEventListener('abort', reset, { once: true });
        return () => workspaceSignal().removeEventListener('abort', reset);
    }, []);
    const [correctionMs, setCorrection] = useState(0);
    const [settings, setSettings] = useState({ echoCancellation: false, noiseSuppression: false, autoGainControl: false });
    const trackId = tracks.find(t => t.id === selected && !t.locked)?.id || tracks.find(t => !t.locked)?.id || '';
    const ready = Boolean(trackId && trackId === armed);
    const active = isRecording || isPaused;
    const time = Math.floor(recordingDuration / 60) + ':' + String(Math.floor(recordingDuration % 60)).padStart(2, '0');
    const known = ['initialization', 'cacheFailed', 'missingTrack', 'projectChanged', 'patternPlaying', 'emptyRecording'];
    const choose = (id) => { setSelected(id); setArmed(''); };
    if (!isOpen) return null;

    return (
        <section className="audio-recording-panel" aria-label={t('recording.title')}>
            <header>
                <strong><Mic size={16} />{t('recording.title')}</strong>
                <button type="button" aria-label={t('recording.close')} disabled={busy} onClick={onClose}><X size={16} /></button>
            </header>
            {!selectedDeviceId ? (
                <button type="button" onClick={initialize} disabled={pending}>{t(pending ? 'recording.wait' : 'recording.enable')}</button>
            ) : (
                <label>{t('recording.device')}
                    <span>
                        <select value={selectedDeviceId} disabled={busy} onChange={e => audioRecorder.selectDevice(e.target.value)}>
                            {availableDevices.map(device => <option key={device.deviceId} value={device.deviceId}>{device.label}</option>)}
                        </select>
                        <button type="button" aria-label={t('recording.refresh')} disabled={busy}
                            onClick={() => audioRecorder.updateDeviceList()}><RefreshCw size={14} /></button>
                    </span>
                </label>
            )}
            <label>{t('recording.target')}
                <span>
                    <select disabled={busy} value={trackId} onChange={e => choose(e.target.value)}>
                        {!trackId && <option value="">{t('recording.missingTrack')}</option>}
                        {tracks.map(track => <option key={track.id} value={track.id} disabled={track.locked}>{track.name}</option>)}
                    </select>
                    <button type="button" disabled={busy} onClick={async () => choose(await useArrangementStore.getState().addArrangementTrack())}>
                        <Plus size={14} />{t('recording.add')}
                    </button>
                </span>
            </label>
            <Takes trackId={trackId} busy={busy} />
            <details>
                <summary>{t('recording.options')}</summary>
                <label>{t('recording.offset')}
                    <input type="number" min="-1000" max="1000" step="1" value={correctionMs}
                        onChange={e => setCorrection(e.target.value)} disabled={busy} />
                </label>
                {Object.keys(settings).map(key => (
                    <label key={key}><input type="checkbox" checked={settings[key]} disabled={busy}
                        onChange={e => setSettings({ ...settings, [key]: e.target.checked })} />
                        {t('recording.' + key)}
                    </label>
                ))}
            </details>
            {active ? (
                <>
                    <div className="recording-time">
                        <span>{time} · {isPaused ? t('recording.paused') : mimeType === 'audio/pcm' ? 'PCM' : 'MediaRecorder'}</span>
                        <meter min="0" max="1" value={inputLevel} aria-label={t('recording.level')} />
                    </div>
                    <label><input type="checkbox" checked={isMonitoring}
                        onChange={e => audioRecorder.setMonitoring(e.target.checked)} />{t('recording.listen')}</label>
                </>
            ) : (
                <>
                    <small>{t(pattern ? 'recording.pattern' : 'recording.where')}</small>
                    <label><input type="checkbox" checked={ready} disabled={!trackId || busy}
                        onChange={e => setArmed(e.target.checked ? trackId : '')} />{t('recording.arm')}</label>
                </>
            )}
            {error && <div role="alert">
                {t('recording.' + (known.includes(error.type) ? error.type : 'failed'))}
                {error.blob && <button type="button" onClick={() => download(error.blob)}>{t('recording.download')}</button>}
            </div>}
            {saved && <small role="status">{saved.filename} · {t('recording.saved', { count: saved.takes })}</small>}
            <footer>
                {active ? <>
                    <button type="button" onClick={() => isPaused ? audioRecorder.resumeRecording() : audioRecorder.pauseRecording()}>
                        {isPaused ? <Play size={14} /> : <Pause size={14} />}{t(isPaused ? 'recording.resume' : 'recording.pause')}
                    </button>
                    <button type="button" className="capture" onClick={() => audioRecorder.stopRecording()}><Square size={14} />{t('recording.stop')}</button>
                </> : (
                    <button type="button" className="capture" disabled={!selectedDeviceId || !ready || busy}
                        onClick={() => audioRecorder.startRecording({ ...settings, trackId, correctionMs })}>
                        <Mic size={14} />{t(currentState === 'stopping' ? 'recording.saving' : busy ? 'recording.wait' : 'recording.start')}
                    </button>
                )}
            </footer>
        </section>
    );
};

export default AudioRecordingPanel;
