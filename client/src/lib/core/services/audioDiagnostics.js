// Web Audio playbackStats uses seconds. Older Chromium playoutStats uses milliseconds.
// These are output interruptions, irrespective of the cause. They are not DSP timings.
export function readPlaybackStats(context) {
    try {
        const modern = context?.playbackStats;
        const stats = modern ?? context?.playoutStats;
        if (!stats) return null;
        const count = modern ? stats.underrunEvents : stats.fallbackFramesEvents;
        const duration = modern ? stats.underrunDuration : stats.fallbackFramesDuration;
        const scale = modern ? 1000 : 1;
        if (!Number.isFinite(count) || !Number.isFinite(duration)) return null;
        return {
            count,
            durationMs: duration * scale,
            averageLatencyMs: stats.averageLatency > 0 ? stats.averageLatency * scale : null,
        };
    } catch {
        // A browser can expose the property and still deny access in this context.
        return null;
    }
}

// Optional AudioRenderCapacity API from the Web Audio 1.1 draft. The callback
// load is a ratio of render time to available time, not system-wide CPU usage.
export class RenderLoad {
    attach(context) {
        if (this.context === context) return;
        this.detach();
        this.context = context;
        try {
            const capacity = context?.renderCapacity;
            if (!capacity?.start || !capacity?.addEventListener) return;
            this.onUpdate = ({ averageLoad, peakLoad }) => {
                if (Number.isFinite(averageLoad) && Number.isFinite(peakLoad)) {
                    this.latest = { average: averageLoad * 100, peak: peakLoad * 100, at: performance.now() };
                }
            };
            capacity.addEventListener('update', this.onUpdate);
            capacity.start({ updateInterval: 1 });
            this.capacity = capacity;
        } catch {
            try { context?.renderCapacity?.removeEventListener('update', this.onUpdate); } catch { /* unavailable */ }
            this.latest = null;
        }
    }

    read(now) {
        if (this.context?.state !== 'running' || !this.latest || now - this.latest.at > 2500) {
            this.latest = null;
        }
        return this.latest;
    }

    detach() {
        if (this.capacity) {
            this.capacity.removeEventListener('update', this.onUpdate);
            try { this.capacity.stop(); } catch { /* context may have closed */ }
        }
        this.context = this.capacity = this.latest = this.onUpdate = null;
    }
}
