import { trackPitch } from '@/lib/listening/melody';

self.onmessage = ({ data: { samples, rate } }) => self.postMessage(trackPitch(samples, rate));
