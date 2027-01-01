import { workspaceSignal } from '@/lib/project/workspaceLifetime';
import { useState, useCallback } from 'react';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useProjectAudioStore } from '@/store/useProjectAudioStore';
import { channelFromAsset, sourceFromAsset } from '@/lib/audio/sampleChannel';
import { useFileBrowserStore } from '@/store/useFileBrowserStore';

/** A sound dropped on the rack becomes a channel. On the head of a channel it takes the place of the sound in there. */
export const useSampleDrop = (onReplace) => {
    const [overChannel, setOverChannel] = useState(null);
    const channelAt = useCallback((e) => (onReplace && e.target.closest?.('[data-instrument-id]')?.dataset.instrumentId) || null, [onReplace]);
    const [isNativeDragOver, setIsNativeDragOver] = useState(false);
    const handleAddNewInstrument = useInstrumentsStore(state => state.handleAddNewInstrument);

    const handleNativeDragOver = useCallback((e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsNativeDragOver(true);
        setOverChannel(channelAt(e));
    }, [channelAt]);

    const handleNativeDragEnter = useCallback((e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsNativeDragOver(true);
    }, []);

    const handleNativeDragLeave = useCallback((e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget)) {
            setIsNativeDragOver(false);
            setOverChannel(null);
        }
    }, []);

    const handleNativeDrop = useCallback(async (e) => {
        const signal = workspaceSignal();
        e.preventDefault();
        e.stopPropagation();
        setIsNativeDragOver(false);
        setOverChannel(null);
        const channel = channelAt(e);
        // Several files: the first one goes into the channel, the others get one each
        let free = channel;
        const put = (source) => { if (free) { onReplace(free, source); free = null; } else handleAddNewInstrument(source); };

        // Files from the computer go into the library first: the project then finds them again anywhere
        if (e.dataTransfer.files.length) {
            const sounds = await useFileBrowserStore.getState().uploadFiles(e.dataTransfer.files);
            if (signal.aborted) return;
            sounds.forEach(({ name, url }) => put({ name, url, type: 'sample' }));
            return;
        }

        // A sound from the list of the arrangement
        const assetId = e.dataTransfer.getData('application/x-dawg-audio');
        if (assetId) {
            const name = useProjectAudioStore.getState().samples.find((s) => s.assetId === assetId)?.name;
            if (!channel) await channelFromAsset(assetId, { name });
            else {
                const source = await sourceFromAsset(assetId, { name });
                if (source && !signal.aborted) put(source);
            }
            return;
        }

        try {
            const data = e.dataTransfer.getData('text/plain');
            if (data) {
                const fileData = JSON.parse(data);
                console.log('🎵 Native drag sample dropped:', fileData);

                // Load dependencies dynamically
                const { AudioEngineGlobal } = await import('@/lib/core/AudioEngineGlobal');
                const { getProjectBufferManager } = await import('@/lib/audio/ProjectBufferManager.js');

                const audioEngine = AudioEngineGlobal.get();
                if (!audioEngine?.audioContext) {
                    console.warn('⚠️ Audio Engine not ready for sample drop');
                    return;
                }

                try {
                    const bufferManager = getProjectBufferManager();
                    const audioBuffer = await bufferManager.getBuffer(fileData.url, audioEngine.audioContext, signal);
                    if (signal.aborted) return;

                    console.log('✅ Audio buffer loaded:', audioBuffer.duration, 'seconds');

                    put({
                        name: fileData.name,
                        url: fileData.url,
                        audioBuffer: audioBuffer,
                        type: 'sample'
                    });
                } catch (loadError) {
                    if (signal.aborted) return;
                    console.error('Failed to load audio file:', loadError);
                    // Toast notification handling could be injected or imported if needed
                    // For now, logging error is sufficient as per original code, 
                    // though original code imported apiClient for toast.
                    const { apiClient } = await import('@/services/api.js');
                    apiClient.showToast(`Failed to load audio file: ${fileData.name}`, 'error', 5000);
                }
            }
        } catch (error) {
            console.error('Failed to handle native drop:', error);
        }
    }, [handleAddNewInstrument, channelAt, onReplace]);

    return {
        overChannel,
        isNativeDragOver,
        handleNativeDragOver,
        handleNativeDragEnter,
        handleNativeDragLeave,
        handleNativeDrop
    };
};
