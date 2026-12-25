import { afterEach, describe, expect, it, vi } from 'vitest';
import { uploadFile } from '@/lib/services/uploadService.js';
import { apiClient } from '@/services/api.js';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('an upload that breaks off', () => {
  it('is taken back, so it does not use up storage', async () => {
    vi.stubGlobal('XMLHttpRequest', class {
      upload = { addEventListener() {} };
      on = {};
      addEventListener(name, run) { this.on[name] = run; }
      open() {}
      setRequestHeader() {}
      send() { queueMicrotask(() => this.on.error()); }
    });
    const request = vi.spyOn(apiClient, 'request').mockImplementation(async (path) => (path.endsWith('/upload/request') ? { assetId: 'half' } : {}));
    await expect(uploadFile(new File(['abc'], 'a.wav', { type: 'audio/wav' }))).rejects.toThrow('Network error');
    expect(request.mock.calls.map(([path, o]) => [path, o.method])).toEqual([['/assets/upload/request', 'POST'], ['/assets/half', 'DELETE']]);
  });
});
