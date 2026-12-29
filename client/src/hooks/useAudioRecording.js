import { useEffect, useState } from 'react';
import { getAudioRecorder, RECORDING_STATE } from '@/lib/audio/AudioRecorder';

export function useAudioRecording() {
    const [audioRecorder] = useState(getAudioRecorder);
    const [state, setState] = useState(() => audioRecorder.getState());
    const [inputLevel, setInputLevel] = useState(0);
    const [error, setError] = useState(null);
    const [saved, setSaved] = useState(null);
    const [pending, setPending] = useState(false);

    useEffect(() => {
        const sync = () => setState(audioRecorder.getState());
        const unsubscribe = [
            ...['initialized', 'devicesUpdated', 'deviceSelected', 'recordingStarting',
                'recordingPaused', 'recordingResumed', 'monitoringChanged', 'recordingStopping']
                .map(event => audioRecorder.on(event, sync)),
            audioRecorder.on('recordingStarted', () => {
                setError(null);
                setSaved(null);
                sync();
            }),
            audioRecorder.on('recordingStopped', ({ filename, takes }) => {
                setSaved({ filename, takes });
                sync();
            }),
            audioRecorder.on('error', error => {
                setError(error);
                setSaved(null);
                sync();
            })
        ];
        return () => {
            unsubscribe.forEach(stop => stop());
            audioRecorder.closePanel();
        };
    }, [audioRecorder]);

    useEffect(() => {
        if (!state.isRecording) {
            setInputLevel(0);
            return;
        }
        const timer = setInterval(() => {
            setInputLevel(audioRecorder.getInputLevel());
            setState(audioRecorder.getState());
        }, 100);
        return () => clearInterval(timer);
    }, [audioRecorder, state.isRecording]);

    return {
        ...state, saved, error, pending, inputLevel,
        busy: state.currentState !== RECORDING_STATE.IDLE,
        async initialize() {
            setPending(true);
            setError(null);
            await audioRecorder.initialize();
            setPending(false);
        },
        audioRecorder
    };
}

export default useAudioRecording;
