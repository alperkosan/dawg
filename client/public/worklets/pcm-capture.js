// The output stays silent. Monitoring is a separate, opt-in signal path.
class PcmCapture extends AudioWorkletProcessor {
    constructor() {
        super();
        this.active = true;
        this.paused = false;
        this.frames = 0;
        this.port.onmessage = ({ data }) => {
            if (data === 'pause') this.paused = true;
            if (data === 'resume') this.paused = false;
            if (data === 'stop') {
                this.active = false;
                this.flush();
                this.port.postMessage({ done: true });
            }
        };
    }

    flush() {
        if (!this.frames) return;
        const channels = this.block;
        this.port.postMessage({ channels, frames: this.frames, start: this.start }, channels.map(c => c.buffer));
        this.block = null;
        this.frames = 0;
    }

    process([input]) {
        if (!this.active) return false;
        if (this.paused || !input?.length) return true;
        this.channelCount ??= Math.min(2, input.length);
        for (let from = 0; from < input[0].length;) {
            if (!this.block) {
                this.start = currentFrame + from;
                this.block = Array.from({ length: this.channelCount }, () => new Float32Array(4096));
            }
            const count = Math.min(4096 - this.frames, input[0].length - from);
            for (let c = 0; c < this.channelCount; c++) {
                const source = input[c] || input[0];
                this.block[c].set(from === 0 && count === source.length ? source : source.subarray(from, from + count), this.frames);
            }
            from += count;
            this.frames += count;
            if (this.frames === 4096) this.flush();
        }
        return true;
    }
}

registerProcessor('dawg-pcm-capture', PcmCapture);
