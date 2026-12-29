/**
 * AudioRecorder - Real-time Audio Recording
 *
 * Features:
 * - Microphone/audio interface recording
 * - Real-time input level monitoring
 * - Pause/Resume support
 * - Multiple format support (WebM, WAV)
 * - Integration with audio asset manager
 *
 * Architecture:
 * - Event-driven
 * - PCM in AudioWorklet, MediaRecorder on older hosts
 * - Web Audio API for monitoring
 */

import { createPcmCapture } from './PcmCapture';
import { recordingAnchor, storeRecording } from './recordingTakes';
import { AudioProcessor } from './AudioProcessor';
import { workspaceSignal } from '../project/workspaceLifetime';
import { AudioContextService } from '../services/AudioContextService';
import { idleDetector } from '../utils/IdleDetector.js';
import { speakers } from '@/lib/audio/speakers';

// ═══════════════════════════════════════════════════════════
// RECORDING STATES
// ═══════════════════════════════════════════════════════════

export const RECORDING_STATE = {
    IDLE: 'idle',
    STARTING: 'starting',
    RECORDING: 'recording',
    PAUSED: 'paused',
    STOPPING: 'stopping'
};

// ═══════════════════════════════════════════════════════════
// AUDIO RECORDER
// ═══════════════════════════════════════════════════════════

export class AudioRecorder {
    constructor() {
        this.state = {
            currentState: RECORDING_STATE.IDLE,
            selectedDeviceId: null,
            isMonitoring: false,

            // Recording session
            mediaStream: null,
            mediaRecorder: null,
            recordedChunks: [],
            recordingStartTime: null,
            recordingDuration: 0,

            // Audio monitoring
            audioContext: null,
            sourceNode: null,
            analyserNode: null,
            monitorGainNode: null,

            // Device info
            availableDevices: [],

            // Format settings
            mimeType: 'audio/webm;codecs=opus',
            sampleRate: 48000,
            channelCount: 2
        };

        // Event listeners
        this.eventListeners = new Map();

        // Stats
        this.stats = {
            totalRecordings: 0,
            totalDuration: 0
        };

        // The microphone runs through the studio's audio context: keep it going
        this.releaseAwake = idleDetector.keepAwake(() => Boolean(this.state.sourceNode));

        console.log('🎙️ AudioRecorder initialized');
    }

    // ═══════════════════════════════════════════════════════════
    // INITIALIZATION & DEVICE MANAGEMENT
    // ═══════════════════════════════════════════════════════════

    /**
     * Initialize audio recorder and request permissions
     */
    async initialize() {
        try {
            // Check MediaRecorder support
            if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
                throw new Error('MediaRecorder API not supported in this browser');
            }

            // Request initial permissions (will trigger browser permission prompt)
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });

            // Stop the permission stream immediately
            stream.getTracks().forEach(track => track.stop());

            // Get available audio devices
            await this.updateDeviceList();

            if (!this.state.selectedDeviceId) throw new Error('noDevice');

            console.log('🎙️ AudioRecorder initialized successfully');
            this.emit('initialized', { devices: this.state.availableDevices });

            return true;
        } catch (error) {
            console.error('🎙️ Failed to initialize AudioRecorder:', error);
            this.emit('error', { type: 'initialization', error });
            return false;
        }
    }

    /**
     * Update list of available audio input devices
     */
    async updateDeviceList() {
        try {
            const devices = await navigator.mediaDevices.enumerateDevices();
            this.state.availableDevices = devices
                .filter(device => device.kind === 'audioinput')
                .map(device => ({
                    deviceId: device.deviceId,
                    label: device.label || `Microphone ${device.deviceId.substring(0, 8)}`,
                    groupId: device.groupId
                }));

            if (!this.state.availableDevices.some(device => device.deviceId === this.state.selectedDeviceId)) {
                this.state.selectedDeviceId = this.state.availableDevices[0]?.deviceId || null;
            }
            console.log(`🎙️ Found ${this.state.availableDevices.length} audio input devices`);
            this.emit('devicesUpdated', { devices: this.state.availableDevices });

            return this.state.availableDevices;
        } catch (error) {
            console.error('🎙️ Failed to enumerate devices:', error);
            return [];
        }
    }

    /**
     * Select audio input device
     */
    async selectDevice(deviceId) {
        if (!deviceId) {
            console.warn('🎙️ No device ID provided');
            return false;
        }

        if (this.state.currentState !== RECORDING_STATE.IDLE) return false;

        this.state.selectedDeviceId = deviceId;
        console.log(`🎙️ Selected device: ${deviceId}`);
        this.emit('deviceSelected', { deviceId });

        return true;
    }

    /**
     * Get list of available audio devices
     */
    getAudioDevices() {
        return this.state.availableDevices;
    }

    /**
     * Get selected device info
     */
    getSelectedDevice() {
        return this.state.availableDevices.find(
            device => device.deviceId === this.state.selectedDeviceId
        );
    }

    // ═══════════════════════════════════════════════════════════
    // RECORDING CONTROL
    // ═══════════════════════════════════════════════════════════

    /**
     * Start recording
     */
    async startRecording(options = {}) {
        if (this.state.currentState !== RECORDING_STATE.IDLE || !this.state.selectedDeviceId) return false;
        const signal = workspaceSignal();
        const session = { signal };
        this.session = session;
        const cancelled = () => signal.aborted || this.session !== session;
        session.abort = () => {
            if (this.session === session) this.fail('projectChanged');
        };
        signal.addEventListener('abort', session.abort, { once: true });
        this.state.currentState = RECORDING_STATE.STARTING;
        this.emit('recordingStarting');
        try {
            const context = AudioContextService.getAudioContext();
            if (!context) throw new Error('noContext');
            if (context.state === 'suspended') await context.resume();
            if (cancelled()) return false;
            const stream = await navigator.mediaDevices.getUserMedia({ audio: {
                deviceId: { exact: this.state.selectedDeviceId },
                sampleRate: context.sampleRate,
                channelCount: options.channelCount || this.state.channelCount,
                echoCancellation: options.echoCancellation ?? false,
                noiseSuppression: options.noiseSuppression ?? false,
                autoGainControl: options.autoGainControl ?? false
            } });
            if (cancelled()) {
                stream.getTracks().forEach(track => track.stop());
                return false;
            }
            this.state.mediaStream = stream;
            await this.setupAudioMonitoring();
            if (cancelled()) return false;
            let capture;
            try {
                capture = await createPcmCapture(context, error => {
                    if (!cancelled()) this.fail('captureFailed', error);
                });
            } catch (error) {
                console.warn('PCM capture unavailable, trying browser recording', error);
            }
            if (cancelled()) {
                capture?.dispose();
                return false;
            }
            this.capture = capture;
            session.anchor = recordingAnchor(AudioContextService.getAudioEngine()?.transport, context, stream, options);
            if (capture) {
                this.state.mimeType = 'audio/pcm';
                capture.start(this.state.sourceNode);
            } else {
                if (typeof MediaRecorder !== 'function') throw new Error('captureFailed');
                const mimeType = this.getBestMimeType();
                const recorder = new MediaRecorder(stream, {
                    ...(mimeType && { mimeType }), audioBitsPerSecond: options.audioBitsPerSecond || 256000
                });
                this.state.mediaRecorder = recorder;
                this.state.mimeType = recorder.mimeType || mimeType;
                recorder.ondataavailable = ({ data }) => {
                    if (!cancelled() && data?.size) this.state.recordedChunks.push(data);
                };
                recorder.onerror = event => { if (!cancelled()) this.fail('captureFailed', event.error); };
                recorder.onstop = () => {
                    if (cancelled()) return;
                    this.stopDurationTracking();
                    this.state.currentState = RECORDING_STATE.STOPPING;
                    this.emit('recordingStopping');
                    this.handleRecordingStop(session);
                };
                recorder.start(250);
            }
            stream.getAudioTracks()[0]?.addEventListener('ended', () => {
                if (!cancelled()) this.stopRecording();
            }, { once: true });
            this.state.recordingStartTime = performance.now();
            this.state.currentState = RECORDING_STATE.RECORDING;
            this.emit('recordingStarted', { mimeType: this.state.mimeType });
            this.startDurationTracking();
            return true;
        } catch (error) {
            if (!cancelled()) this.fail(error.message, error);
            return false;
        }
    }

    async stopRecording() {
        if (![RECORDING_STATE.RECORDING, RECORDING_STATE.PAUSED].includes(this.state.currentState)) return false;
        this.state.currentState = RECORDING_STATE.STOPPING;
        this.stopDurationTracking();
        this.emit('recordingStopping');
        try {
            if (this.capture) return await this.handleRecordingStop(this.session);
            this.state.mediaRecorder.stop();
            return true;
        } catch (error) {
            this.fail('captureFailed', error);
            return false;
        }
    }

    async pauseRecording() {
        if (this.state.currentState !== RECORDING_STATE.RECORDING) return false;
        (this.capture || this.state.mediaRecorder).pause();
        this.pausedAt = performance.now();
        this.stopDurationTracking();
        this.state.currentState = RECORDING_STATE.PAUSED;
        this.emit('recordingPaused');
        return true;
    }

    async resumeRecording() {
        if (this.state.currentState !== RECORDING_STATE.PAUSED) return false;
        (this.capture || this.state.mediaRecorder).resume();
        this.state.recordingStartTime += performance.now() - this.pausedAt;
        this.state.currentState = RECORDING_STATE.RECORDING;
        this.startDurationTracking();
        this.emit('recordingResumed');
        return true;
    }

    fail(type, error, blob) {
        this.cleanup();
        this.emit('error', { type, error, blob });
    }

    async handleRecordingStop(session) {
        let blob;
        try {
            const result = this.capture ? await this.capture.stop() : {
                firstTime: session.anchor.time,
                buffer: await this.blobToAudioBuffer(new Blob(this.state.recordedChunks, { type: this.state.mimeType }))
            };
            if (session !== this.session) return false;
            this.stopMediaStream();
            this.state.recordedChunks = [];
            blob = await new AudioProcessor().audioBufferToWav(result.buffer, 32);
            if (session !== this.session) return false;
            const saved = await storeRecording({ ...session, ...result, blob });
            if (session !== this.session) return false;
            this.stats.totalRecordings++;
            this.stats.totalDuration += result.buffer.duration;
            this.cleanup();
            this.emit('recordingStopped', {
                ...saved, audioBuffer: result.buffer, duration: result.buffer.duration, blob, size: blob.size
            });
            return true;
        } catch (error) {
            if (session === this.session) this.fail(error.message, error, blob);
            return false;
        }
    }

    // ═══════════════════════════════════════════════════════════
    // AUDIO MONITORING
    // ═══════════════════════════════════════════════════════════

    /**
     * Setup audio monitoring (Web Audio API)
     */
    async setupAudioMonitoring() {
        try {
            // Get or create audio context
            this.state.audioContext = AudioContextService.getAudioContext();

            // Create source from media stream
            this.state.sourceNode = this.state.audioContext.createMediaStreamSource(this.state.mediaStream);

            // Create analyser for level metering
            this.state.analyserNode = this.state.audioContext.createAnalyser();
            this.state.analyserNode.fftSize = 256;
            this.state.analyserNode.smoothingTimeConstant = 0.8;

            // Create gain node for monitoring (initially muted)
            this.state.monitorGainNode = this.state.audioContext.createGain();
            this.state.monitorGainNode.gain.value = 0; // Muted by default

            // Connect: source -> analyser -> gain -> destination
            this.state.sourceNode.connect(this.state.analyserNode);
            this.state.analyserNode.connect(this.state.monitorGainNode);
            this.state.monitorGainNode.connect(speakers(this.state.audioContext));

            console.log('🎙️ Audio monitoring setup complete');
        } catch (error) {
            console.error('🎙️ Failed to setup audio monitoring:', error);
            throw error;
        }
    }

    /**
     * Toggle input monitoring (hear yourself)
     */
    setMonitoring(enabled) {
        if (!this.state.monitorGainNode) {
            console.warn('🎙️ Monitoring not available');
            return false;
        }

        this.state.isMonitoring = enabled;
        this.state.monitorGainNode.gain.value = enabled ? 1.0 : 0;

        console.log(`🎙️ Input monitoring ${enabled ? 'enabled' : 'disabled'}`);
        this.emit('monitoringChanged', { enabled });

        return true;
    }

    /**
     * Get current input level (0-1)
     */
    getInputLevel() {
        if (!this.state.analyserNode) {
            return 0;
        }

        const dataArray = new Uint8Array(this.state.analyserNode.frequencyBinCount);
        this.state.analyserNode.getByteTimeDomainData(dataArray);

        // Calculate RMS (Root Mean Square) for level
        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) {
            const normalized = (dataArray[i] - 128) / 128;
            sum += normalized * normalized;
        }
        const rms = Math.sqrt(sum / dataArray.length);

        return Math.min(rms * 2, 1.0); // Scale and clamp to 0-1
    }

    /**
     * Get waveform data for visualization
     */
    getWaveformData() {
        if (!this.state.analyserNode) {
            return new Uint8Array(0);
        }

        const dataArray = new Uint8Array(this.state.analyserNode.frequencyBinCount);
        this.state.analyserNode.getByteTimeDomainData(dataArray);
        return dataArray;
    }

    // ═══════════════════════════════════════════════════════════
    // UTILITY METHODS
    // ═══════════════════════════════════════════════════════════

    /**
     * Get best supported MIME type
     */
    getBestMimeType() {
        const types = [
            'audio/webm;codecs=opus',
            'audio/webm',
            'audio/ogg;codecs=opus',
            'audio/mp4'
        ];

        for (const type of types) {
            if (MediaRecorder.isTypeSupported?.(type)) {
                return type;
            }
        }

        return '';
    }

    /**
     * Convert Blob to AudioBuffer
     */
    async blobToAudioBuffer(blob) {
        const arrayBuffer = await blob.arrayBuffer();
        const audioContext = AudioContextService.getAudioContext();
        const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);
        return audioBuffer;
    }

    /**
     * Start duration tracking (RAF-based for performance)
     */
    startDurationTracking() {
        const updateDuration = () => {
            if (this.state.currentState === RECORDING_STATE.RECORDING) {
                this.state.recordingDuration = (performance.now() - this.state.recordingStartTime) / 1000;
                this.emit('durationUpdate', { duration: this.state.recordingDuration });
                this.durationRafId = requestAnimationFrame(updateDuration);
            }
        };
        this.durationRafId = requestAnimationFrame(updateDuration);
    }

    /**
     * Stop duration tracking
     */
    stopDurationTracking() {
        if (this.durationRafId) {
            cancelAnimationFrame(this.durationRafId);
            this.durationRafId = null;
        }
    }

    /**
     * Stop media stream
     */
    stopMediaStream() {
        if (this.state.mediaStream) {
            this.state.mediaStream.getTracks().forEach(track => track.stop());
            this.state.mediaStream = null;
        }
    }

    /**
     * Cleanup resources
     */
    cleanup() {
        this.session?.signal.removeEventListener('abort', this.session.abort);
        this.session = null;
        this.capture?.dispose();
        this.capture = null;
        // Stop duration tracking
        this.stopDurationTracking();

        // Stop media stream
        this.stopMediaStream();

        // Disconnect audio nodes
        if (this.state.sourceNode) {
            this.state.sourceNode.disconnect();
            this.state.sourceNode = null;
        }
        if (this.state.analyserNode) {
            this.state.analyserNode.disconnect();
            this.state.analyserNode = null;
        }
        if (this.state.monitorGainNode) {
            this.state.monitorGainNode.disconnect();
            this.state.monitorGainNode = null;
        }

        // Reset state
        this.state.mediaRecorder = null;
        this.state.recordedChunks = [];
        this.state.recordingStartTime = null;
        this.state.recordingDuration = 0;
        this.state.currentState = RECORDING_STATE.IDLE;
        this.state.isMonitoring = false;

        console.log('🎙️ Cleanup complete');
    }

    // ═══════════════════════════════════════════════════════════
    // STATE & INFO
    // ═══════════════════════════════════════════════════════════

    closePanel() {
        if (this.state.currentState === RECORDING_STATE.STARTING) this.cleanup();
        else if (this.state.currentState !== RECORDING_STATE.STOPPING) this.stopRecording();
    }

    /**
     * Get current state
     */
    getState() {
        return {
            currentState: this.state.currentState,
            isRecording: this.state.currentState === RECORDING_STATE.RECORDING,
            isPaused: this.state.currentState === RECORDING_STATE.PAUSED,
            isMonitoring: this.state.isMonitoring,
            selectedDeviceId: this.state.selectedDeviceId,
            recordingDuration: this.state.recordingDuration,
            availableDevices: this.state.availableDevices,
            mimeType: this.state.mimeType
        };
    }

    /**
     * Get stats
     */
    getStats() {
        return { ...this.stats };
    }

    // ═══════════════════════════════════════════════════════════
    // EVENT SYSTEM
    // ═══════════════════════════════════════════════════════════

    /**
     * Subscribe to events
     */
    on(event, callback) {
        if (!this.eventListeners.has(event)) {
            this.eventListeners.set(event, []);
        }
        this.eventListeners.get(event).push(callback);

        // Return unsubscribe function
        return () => {
            const listeners = this.eventListeners.get(event);
            if (listeners) {
                const index = listeners.indexOf(callback);
                if (index > -1) {
                    listeners.splice(index, 1);
                }
            }
        };
    }

    /**
     * Emit event
     */
    emit(event, data) {
        const listeners = this.eventListeners.get(event);
        if (listeners) {
            listeners.forEach(callback => {
                try {
                    callback(data);
                } catch (error) {
                    console.error(`🎙️ Error in event listener for ${event}:`, error);
                }
            });
        }
    }

    /**
     * Dispose recorder
     */
    dispose() {
        this.cleanup();
        this.releaseAwake();
        this.eventListeners.clear();
        console.log('🎙️ AudioRecorder disposed');
    }
}

// ═══════════════════════════════════════════════════════════
// SINGLETON INSTANCE
// ═══════════════════════════════════════════════════════════

let _audioRecorderInstance = null;

/**
 * Get singleton AudioRecorder instance
 */
export function getAudioRecorder() {
    if (!_audioRecorderInstance) {
        _audioRecorderInstance = new AudioRecorder();
    }
    return _audioRecorderInstance;
}

export default AudioRecorder;
