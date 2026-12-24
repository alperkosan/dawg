import '@testing-library/jest-dom';

// Mock Web Audio API for tests
class MockAudioContext {
    createGain() {
        return { connect: () => { }, gain: { value: 1 } };
    }
    createDynamicsCompressor() {
        return { connect: () => { } };
    }
    createAnalyser() {
        return { connect: () => { } };
    }
    resume() {
        return Promise.resolve();
    }
    close() {
        return Promise.resolve();
    }
}

// @ts-ignore
global.AudioContext = MockAudioContext;
// @ts-ignore
global.webkitAudioContext = MockAudioContext;

// Mock requestAnimationFrame. A drawing loop asks for its next frame for ever; after the
// last test of a file there is no page left to draw on.
const frames = new Set();
global.requestAnimationFrame = (cb) => {
    const id = setTimeout(() => { frames.delete(id); cb(performance.now()); }, 16);
    frames.add(id);
    return id as unknown as number;
};
global.cancelAnimationFrame = (id) => { frames.delete(id); clearTimeout(id); };
afterAll(() => {
    global.requestAnimationFrame = () => 0;
    frames.forEach((id) => clearTimeout(id as number));
});
