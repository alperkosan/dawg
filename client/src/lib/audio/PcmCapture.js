import { speakers } from './speakers';

const loaded = new WeakSet();

/** Copy transferred render-thread blocks only once, in order, including the final short block. */
export function joinPcm(context, blocks) {
    const frames = blocks.reduce((total, block) => total + block.frames, 0);
    if (!frames) throw new Error('emptyRecording');
    const buffer = context.createBuffer(blocks[0].channels.length, frames, context.sampleRate);
    let at = 0;
    for (const { channels, frames } of blocks) {
        channels.forEach((samples, channel) => buffer.copyToChannel(samples.subarray(0, frames), channel, at));
        at += frames;
    }
    return { buffer, firstTime: blocks[0].start / context.sampleRate };
}

/** @param onBlock hears every block when it comes; it must leave the samples as they are */
export async function createPcmCapture(context, onError, onBlock) {
    if (!context.audioWorklet || typeof AudioWorkletNode !== 'function') return null;
    if (!loaded.has(context)) {
        await context.audioWorklet.addModule('/worklets/pcm-capture.js');
        loaded.add(context);
    }
    const node = new AudioWorkletNode(context, 'dawg-pcm-capture', {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1]
    });
    const blocks = [];
    let finish, fail, timeout;
    node.port.onmessage = ({ data }) => {
        if (data.done) finish?.();
        else {
            blocks.push(data);
            onBlock?.(data);
        }
    };
    node.onprocessorerror = () => {
        const error = new Error('captureFailed');
        if (fail) fail(error);
        else onError(error);
    };
    return {
        start(source) {
            node.connect(speakers(context));
            source.connect(node);
        },
        pause() { node.port.postMessage('pause'); },
        resume() { node.port.postMessage('resume'); },
        async stop() {
            await new Promise((resolve, reject) => {
                finish = resolve;
                fail = reject;
                timeout = setTimeout(() => reject(new Error('captureFailed')), 3000);
                node.port.postMessage('stop');
            });
            return joinPcm(context, blocks);
        },
        dispose() {
            clearTimeout(timeout);
            fail?.(new Error('captureFailed'));
            node.port.close();
            node.disconnect();
            blocks.length = 0;
        }
    };
}
