import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { cookieValue, FailureLimiter, isLoopbackHost, isLoopbackOrigin, SESSION_COOKIE, SessionGate } from './access';
import { buildApp, createServices, stopServices, type Services } from './app';
import { loadConfig } from './config';

process.env.NODE_ENV = 'test';

const PASSWORD = 'correct horse battery';
const base = { ATLAS_SEED: '7', ATLAS_LLM: 'off' };

describe('access modes', () => {
  it('derives the mode from the host and the password', () => {
    expect(loadConfig({}).access.mode).toBe('loopback');
    expect(loadConfig({ HOST: 'localhost' }).access.mode).toBe('loopback');
    expect(loadConfig({ HOST: '0.0.0.0' }).access.mode).toBe('public');
    expect(loadConfig({ HOST: '0.0.0.0', ATLAS_PASSWORD: PASSWORD }).access).toEqual({ mode: 'password', password: PASSWORD });
    expect(loadConfig({ HOST: '0.0.0.0', ATLAS_PASSWORD: '  ' }).access.mode).toBe('public');
    expect(() => loadConfig({ ATLAS_PASSWORD: 'short' })).toThrow('12 文字以上');
  });

  it('uses real data only when the server is private', () => {
    const real = (env: NodeJS.ProcessEnv) => {
      const c = loadConfig({ ATLAS_REAL_DATA: 'on', ...env });
      return { enabled: c.realData.enabled, blocked: c.realDataBlocked };
    };
    expect(real({})).toEqual({ enabled: true, blocked: false });
    expect(real({ HOST: '0.0.0.0', ATLAS_PASSWORD: PASSWORD })).toEqual({ enabled: true, blocked: false });
    expect(real({ HOST: '0.0.0.0' })).toEqual({ enabled: false, blocked: true });
    expect(loadConfig({ HOST: '0.0.0.0' })).toMatchObject({ realData: { enabled: false }, realDataBlocked: false });
  });

  it('does not mix generated articles into real news unless asked', () => {
    expect(loadConfig({}).demoNews).toBe(true);
    expect(loadConfig({ ATLAS_DEMO_NEWS: 'off' }).demoNews).toBe(false);
    expect(loadConfig({ ATLAS_REAL_DATA: 'on' }).demoNews).toBe(false);
    expect(loadConfig({ ATLAS_REAL_DATA: 'on', ATLAS_DEMO_NEWS: 'on' }).demoNews).toBe(true);
    expect(loadConfig({ ATLAS_REAL_DATA: 'on', ATLAS_BLOOMBERG_RSS: 'off' }).demoNews).toBe(true);
    expect(loadConfig({ ATLAS_REAL_DATA: 'on', HOST: '0.0.0.0' }).demoNews).toBe(true);
  });

  it('recognises loopback hosts and origins', () => {
    expect(['127.0.0.1', '127.1.2.3', '::1', 'LOCALHOST'].every(isLoopbackHost)).toBe(true);
    expect(['0.0.0.0', '10.0.0.1', '127.0.0.1.example.com'].some(isLoopbackHost)).toBe(false);
    expect(['http://localhost:5173', 'http://127.0.0.1:8787', 'http://[::1]:80'].every(isLoopbackOrigin)).toBe(true);
    expect(['https://example.com', 'http://localhost.example.com', 'null', ''].some(isLoopbackOrigin)).toBe(false);
  });
});

describe('SessionGate', () => {
  it('issues sessions that survive a restart but not a password change, tampering or expiry', () => {
    let now = 1_800_000_000_000;
    const gate = new SessionGate(PASSWORD, () => now);
    const token = gate.issue();
    expect(gate.verify(token)).toBe(true);
    expect(new SessionGate(PASSWORD, () => now).verify(token)).toBe(true);
    expect(new SessionGate('another long password', () => now).verify(token)).toBe(false);
    const [expires, signature] = token.split('.') as [string, string];
    expect(gate.verify(`${(Number.parseInt(expires, 36) + 1).toString(36)}.${signature}`)).toBe(false);
    expect(gate.verify(`${expires}.${'A'.repeat(43)}`)).toBe(false);
    for (const bad of [null, '', 'x', '.', `${expires}.`, `${token}x`]) expect(gate.verify(bad)).toBe(false);
    now += 30 * 86_400_000 + 1;
    expect(gate.verify(token)).toBe(false);
  });

  it('checks the password and reads the cookie header', () => {
    const gate = new SessionGate(PASSWORD);
    expect(gate.check(PASSWORD)).toBe(true);
    expect(gate.check(`${PASSWORD}!`)).toBe(false);
    expect(cookieValue(`a=1; ${SESSION_COOKIE}=abc.def; b=2`, SESSION_COOKIE)).toBe('abc.def');
    expect(cookieValue(`x${SESSION_COOKIE}=abc`, SESSION_COOKIE)).toBeNull();
    expect(cookieValue(undefined, SESSION_COOKIE)).toBeNull();
  });
});

describe('FailureLimiter', () => {
  it('limits failures per client and in total, and recovers after the window', () => {
    let now = 0;
    const l = new FailureLimiter(2, 5, 1_000, () => now);
    l.fail('a');
    expect(l.blocked('a')).toBe(false);
    l.fail('a');
    expect(l.blocked('a')).toBe(true);
    expect(l.blocked('b')).toBe(false);
    for (const c of ['b', 'c', 'd']) l.fail(c);
    expect(l.blocked('new')).toBe(true);
    now = 1_001;
    expect(l.blocked('a')).toBe(false);
    expect(l.blocked('new')).toBe(false);
  });
});

describe('password mode', () => {
  let s: Services;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let dir: string;

  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'atlas-access-'));
    writeFileSync(path.join(dir, 'index.html'), '<title>secret app</title>');
    const config = loadConfig({ ...base, HOST: '0.0.0.0', ATLAS_PASSWORD: PASSWORD, ATLAS_STATIC_DIR: dir });
    s = createServices(config);
    app = await buildApp(config, s);
  });
  afterAll(async () => {
    stopServices(s);
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const login = (password: string, headers: Record<string, string> = {}) =>
    app.inject({ method: 'POST', url: '/login', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, payload: new URLSearchParams({ password }).toString() });
  const cookieOf = (res: { headers: Record<string, unknown> }) => String(res.headers['set-cookie']).split(';')[0] as string;

  it('hides every page and API until signed in, except the health check', async () => {
    for (const url of ['/', '/index.html', '/chart/7203.T', '/assets/app.js']) {
      const res = await app.inject(url);
      expect([res.statusCode, res.headers.location]).toEqual([302, '/login']);
      expect(res.body).not.toContain('secret app');
    }
    for (const url of ['/v1/sources', '/v1/news', '/v1/quotes', '/v1/nope']) expect((await app.inject(url)).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/v1/assistant/chat', payload: { messages: [] } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'HEAD', url: '/' })).statusCode).toBe(401);
    expect((await app.inject('/v1/health')).json()).toMatchObject({ ok: true });
  });

  it('signs in with the password and out again', async () => {
    const page = await app.inject('/login');
    expect(page.statusCode).toBe(200);
    expect(page.headers['content-security-policy']).toContain("form-action 'self'");
    expect(page.headers['x-robots-tag']).toContain('noindex');

    const wrong = await login('not the password');
    expect(wrong.statusCode).toBe(401);
    expect(wrong.headers['set-cookie']).toBeUndefined();
    expect(wrong.body).toContain('パスワードが違います');

    // スマートフォンの入力補助が末尾に空白を付けても通す
    const ok = await login(`${PASSWORD} `, { 'x-forwarded-proto': 'https' });
    expect([ok.statusCode, ok.headers.location]).toEqual([303, '/']);
    expect(String(ok.headers['set-cookie'])).toMatch(/; Path=\/; Max-Age=2592000; HttpOnly; SameSite=Lax; Secure$/);
    const headers = { cookie: cookieOf(ok) };
    expect((await app.inject({ url: '/', headers })).body).toContain('secret app');
    expect((await app.inject({ url: '/chart/7203.T', headers })).body).toContain('secret app');
    expect((await app.inject({ url: '/v1/sources', headers })).json()).toMatchObject({ access: 'password' });
    expect((await app.inject({ url: '/login', headers })).headers.location).toBe('/');
    // 別のサイトからは読み取れない
    expect((await app.inject({ url: '/v1/sources', headers: { ...headers, origin: 'https://example.com' } })).headers['access-control-allow-origin']).toBeUndefined();

    const out = await app.inject({ method: 'POST', url: '/logout', headers });
    expect([out.statusCode, out.headers.location]).toEqual([303, '/login']);
    expect(String(out.headers['set-cookie'])).toContain('Max-Age=0');
  });

  it('omits the Secure attribute on plain http so that a home network works', async () => {
    expect(String((await login(PASSWORD)).headers['set-cookie'])).not.toContain('Secure');
  });

  it('stops guessing after repeated failures from one client', async () => {
    const from = (ip: string) => ({ 'x-forwarded-for': ip });
    for (let i = 0; i < 10; i++) expect((await login('wrong wrong wrong', from('203.0.113.9'))).statusCode).toBe(401);
    expect((await login(PASSWORD, from('203.0.113.9'))).statusCode).toBe(429);
    expect((await login(PASSWORD, from('203.0.113.10'))).statusCode).toBe(303);
  });

  it('accepts WebSocket connections only from a signed-in page of the same site', async () => {
    await app.listen({ port: 0, host: '127.0.0.1' });
    const host = `127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    const cookie = cookieOf(await login(PASSWORD));
    const connect = (headers: Record<string, string>) =>
      new Promise<string>((resolve) => {
        const ws = new WebSocket(`ws://${host}/ws`, { headers });
        ws.on('open', () => (ws.close(), resolve('open')));
        ws.on('unexpected-response', (_req, res) => resolve(String(res.statusCode)));
        ws.on('error', () => resolve('error'));
      });
    expect(await connect({})).toBe('401');
    expect(await connect({ cookie: `${SESSION_COOKIE}=forged.value` })).toBe('401');
    expect(await connect({ cookie, origin: 'https://example.com' })).toBe('401');
    expect(await connect({ cookie, origin: `http://${host}` })).toBe('open');
  });
});

describe('loopback mode', () => {
  it('answers pages on this computer but not other sites', async () => {
    const config = loadConfig({ ...base, ATLAS_STATIC_DIR: '/nonexistent' });
    const s = createServices(config);
    const app = await buildApp(config, s);
    try {
      const allowed = async (origin: string) => (await app.inject({ url: '/v1/health', headers: { origin } })).headers['access-control-allow-origin'];
      expect(await allowed('http://localhost:5173')).toBe('http://localhost:5173');
      expect(await allowed('https://example.com')).toBeUndefined();

      await app.listen({ port: 0, host: '127.0.0.1' });
      const url = `ws://127.0.0.1:${(app.server.address() as AddressInfo).port}/ws`;
      const open = (origin: string, headers: Record<string, string> = {}) =>
        new Promise<boolean>((resolve) => {
          const ws = new WebSocket(url, { origin, headers });
          ws.on('open', () => (ws.close(), resolve(true)));
          ws.on('error', () => resolve(false));
        });
      expect(await open('http://localhost:5173')).toBe(true);
      expect(await open('https://example.com')).toBe(false);
      // Cloud Shell のウェブプレビューのように、手前のプロキシが公開 URL を持つ場合
      expect(await open('https://preview.example.com', { 'x-forwarded-host': 'preview.example.com' })).toBe(true);
      expect(await open('https://example.com', { 'x-forwarded-host': 'preview.example.com' })).toBe(false);
    } finally {
      stopServices(s);
      await app.close();
    }
  });
});
