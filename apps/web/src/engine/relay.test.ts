import { describe, expect, it, vi } from 'vitest';
import { relayFetch } from './relay';

const wrapped = (status: number, body = '', headers: Record<string, string> = {}) => new Response(body, { status: 200, headers: { 'x-upstream-status': String(status), ...headers } });

describe('relayFetch', () => {
  it('restores the status and headers of the original response', async () => {
    const answers = [wrapped(200, '<rss/>', { 'x-upstream-etag': '"v1"', 'x-upstream-content-type': 'application/rss+xml' }), wrapped(304, '', { 'x-upstream-etag': '"v1"' }), wrapped(429, 'slow down', { 'x-upstream-retry-after': '60' })];
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => answers.shift() as Response);
    const get = relayFetch(() => undefined, fetchFn);

    const ok = await get('https://x/feed', { headers: { 'user-agent': 'app', 'x-api-key': 'relay' } });
    expect([ok.status, ok.headers.get('etag'), await ok.text()]).toEqual([200, '"v1"', '<rss/>']);
    // キーの代わりの値や名乗りは送らない
    expect(fetchFn.mock.calls[0]?.[1]).toEqual({ credentials: 'same-origin', cache: 'no-store' });

    const same = await get('https://x/feed', { headers: { 'if-none-match': '"v1"' } });
    expect(same.status).toBe(304);
    expect(fetchFn.mock.calls[1]?.[1]?.headers).toEqual({ 'x-if-none-match': '"v1"' });

    const limited = await get('https://x/feed');
    expect([limited.status, limited.ok, limited.headers.get('retry-after')]).toEqual([429, false, '60']);
  });

  it('tells an expired login from an error of the source, and stops asking', async () => {
    const onSignedOut = vi.fn();
    const refusedKey = relayFetch(onSignedOut, async () => wrapped(401, 'invalid key'));
    expect((await refusedKey('https://x/a')).status).toBe(401);
    expect(onSignedOut).not.toHaveBeenCalled();

    const fetchFn = vi.fn(async () => new Response('{"error":"ログインが必要です"}', { status: 401 }));
    const get = relayFetch(onSignedOut, fetchFn);
    await expect(get('https://x/a')).rejects.toThrow('ログインの期限');
    await expect(get('https://x/b')).rejects.toThrow('ログインの期限');
    expect(onSignedOut).toHaveBeenCalledTimes(1);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('reports errors of the relay itself', async () => {
    const get = relayFetch(() => undefined, async () => new Response('{"error":"提供元に接続できませんでした"}', { status: 502 }));
    await expect(get('https://x/a')).rejects.toThrow('提供元に接続できませんでした（HTTP 502）');
    const html = relayFetch(() => undefined, async () => new Response('<html>', { status: 500 }));
    await expect(html('https://x/a')).rejects.toThrow('中継サーバーのエラー（HTTP 500）');
  });
});
