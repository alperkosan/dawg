import { workspaceSignal } from '@/lib/project/workspaceLifetime';
import { useState, useCallback } from 'react';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useProjectAudioStore } from '@/store/useProjectAudioStore';
import { channelFromAsset } from '@/lib/audio/sampleChannel';
import { useFileBrowserStore } from '@/store/useFileBrowserStore';

export const useSampleDrop = () => {
    const [isNativeDragOver, setIsNativeDragOver] = useState(false);
    const handleAddNewInstrument = useInstrumentsStore(state => state.handleAddNewInstrument);

    const handleNativeDragOver = useCallback((e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsNativeDragOver(true);
    }, []);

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
        }
    }, []);

    const handleNativeDrop = useCallback(async (e) => {
        const signal = workspaceSignal();
        e.preventDefault();
        e.stopPropagation();
        setIsNativeDragOver(false);

        // Files from the computer go into the library first: the project then finds them again anywhere
        if (e.dataTransfer.files.length) {
            const sounds = await useFileBrowserStore.getState().uploadFiles(e.dataTransfer.files);
            if (signal.aborted) return;
            sounds.forEach(({ name, url }) => handleAddNewInstrument({ name, url, type: 'sample' }));
            return;
        }

        // A sound from the list of the arrangement
        const assetId = e.dataTransfer.getData('application/x-dawg-audio');
        if (assetId) {
            const name = useProjectAudioStore.getState().samples.find((s) => s.assetId === assetId)?.name;
            await channelFromAsset(assetId, { name });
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

                    handleAddNewInstrument({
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
    }, [handleAddNewInstrument]);

    return {
        isNativeDragOver,
        handleNativeDragOver,
        handleNativeDragEnter,
        handleNativeDragLeave,
        handleNativeDrop
    };
};
