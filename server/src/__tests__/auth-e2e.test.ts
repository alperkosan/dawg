/** Run against the local API and its disposable database. */
import { randomUUID } from 'node:crypto';
import { createDecoder } from 'fast-jwt';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase } from '../services/database.js';

const api = process.env.TEST_API_URL;
const local = (url?: string) => !!url && ['127.0.0.1', 'localhost'].includes(new URL(url).hostname);
const username = 'jwt_' + randomUUID().slice(0, 8);
const credentials = { email: username + '@studio.test', password: randomUUID() + 'Ab1!' };
type TokenResponse = { accessToken: string; expiresIn: number };
type Account = TokenResponse & { user: { id: string } };
const decode = createDecoder();

function checkLifetime({ accessToken, expiresIn }: TokenResponse) {
  const { iat, exp } = decode(accessToken);
  expect(expiresIn).toBeGreaterThan(0);
  expect(expiresIn).toBe(exp - iat);
}

let userId: string;
let registration: Account;

function call(path: string, token?: string, body?: object, cookie?: string) {
  return fetch(api + '/api' + path, {
    method: body || cookie ? 'POST' : 'GET',
    headers: {
      ...(body && { 'content-type': 'application/json' }),
      ...(token && { authorization: 'Bearer ' + token }),
      ...(cookie && { cookie }),
    },
    body: body && JSON.stringify(body),
  });
}

function sessionCookie(response: Response) {
  const value = response.headers.get('set-cookie') || '';
  expect(value.startsWith('refreshToken=') && /HttpOnly/i.test(value)).toBe(true);
  return value.split(';')[0];
}

describe.runIf(local(api) && local(process.env.DATABASE_URL))('access tokens', () => {
  beforeAll(async () => {
    const result = await call('/auth/register', undefined, { username, ...credentials });
    expect(result.status).toBe(200);
    registration = await result.json() as Account;
    userId = registration.user.id;
  });
  afterAll(async () => {
    if (userId) await getDatabase().query('DELETE FROM users WHERE id = $1', [userId]);
    await closeDatabase();
  });

  it('identifies the same user after login and refresh, rotates the cookie and clears it on logout', async () => {
    const login = await call('/auth/login', undefined, credentials);
    expect(login.status).toBe(200);
    const first = sessionCookie(login);
    const refreshed = await call('/auth/refresh', undefined, undefined, first);
    expect(refreshed.status).toBe(200);
    const second = sessionCookie(refreshed);
    expect(second !== first).toBe(true);
    // The old cookie is good for half a minute more, in case the answer got lost (media-requests-e2e)
    await getDatabase().query("UPDATE sessions SET expires_at = NOW() - INTERVAL '1 second' WHERE refresh_token = $1", [first.split('=')[1]]);
    expect((await call('/auth/refresh', undefined, undefined, first)).status).toBe(401);
    const signedIn = await login.json() as Account;
    const renewed = await refreshed.json() as TokenResponse;
    for (const response of [registration, signedIn, renewed]) {
      checkLifetime(response);
      const me = await call('/auth/me', response.accessToken);
      expect(me.status).toBe(200);
      expect((await me.json() as Pick<Account, 'user'>).user.id).toBe(userId);
    }
    const logout = await call('/auth/logout', renewed.accessToken, undefined, second);
    expect(logout.status).toBe(200);
    expect(logout.headers.get('set-cookie')?.startsWith('refreshToken=;')).toBe(true);
    expect((await call('/auth/refresh', undefined, undefined, second)).status).toBe(401);
  });

  it('treats an invalid bearer as a visitor only on optional routes', async () => {
    const invalid = 'not-a-token';
    expect((await call('/auth/me', invalid)).status).toBe(401);
    expect((await call('/projects?limit=1', invalid)).status).toBe(200);
    const created = await call('/presets', registration.accessToken, {
      name: username, presetType: 'instrument', engineType: 'synth', presetData: {}, isPublic: false,
    });
    expect(created.status).toBe(201);
    const path = '/presets/' + (await created.json() as { preset: { id: string } }).preset.id;
    expect((await call(path, registration.accessToken)).status).toBe(200);
    expect((await call(path)).status).toBe(403);
    expect((await call(path, invalid)).status).toBe(403);
  });

  it('checks the access token before admitting a project WebSocket', async () => {
    const result = await call('/projects', registration.accessToken, { title: username, projectData: { x: 1 } });
    const projectId = (await result.json() as { project: { id: string } }).project.id;
    const connect = (token: string) => new Promise<string>((resolve, reject) => {
      const ws = new WebSocket(api!.replace('http:', 'ws:') + '/ws');
      const timeout = setTimeout(() => { ws.close(); reject(new Error('No socket reply')); }, 3000);
      ws.onopen = () => ws.send(JSON.stringify({ type: 'connect', data: { token, projectId } }));
      ws.onmessage = event => {
        clearTimeout(timeout);
        resolve(JSON.parse(String(event.data)).type);
        ws.close();
      };
      ws.onclose = () => { clearTimeout(timeout); reject(new Error('Closed before reply')); };
    });
    expect(await connect('not-a-token')).toBe('error');
    expect(await connect(registration.accessToken)).toBe('connected');
  });
});
