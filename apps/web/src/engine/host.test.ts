import { afterEach, describe, expect, it, vi } from 'vitest';
import { bloombergFeed, waitFor } from '@atlas/engine/testing';
import { INSTRUMENTS, type Alert, type NewsArticle, type Quote, type RelayRealData, type ServerMessage } from '@atlas/shared';
import { hostEngine, type EngineHost } from './host';
import type { EngineOptions, EnginePort, FromEngine, ToEngine } from './protocol';
import { KeyValueStore } from './store';

const REAL: RelayRealData = { bloombergFeeds: ['markets'], coinbase: false, fred: false, fredPersonalSeries: true, jquants: false, jquantsPerMinute: 5, edinet: false, demoNews: false };
const DEMO: EngineOptions = { origin: 'https://atlas.example', userId: 'u-testuser', access: 'public', realData: null, disabledReason: 'ログインすると使えます' };

const hosts: EngineHost[] = [];
afterEach(() => {
  for (const h of hosts.splice(0)) h.stop();
  vi.unstubAllGlobals();
});

/** 画面の代わりにエンジンとやり取りする */
async function open(options: EngineOptions, store = new KeyValueStore()) {
  const received: FromEngine[] = [];
  const port: EnginePort = { postMessage: (m) => received.push(structuredClone(m)), onmessage: null };
  const post = (data: ToEngine) => port.onmessage?.({ data: structuredClone(data) } as MessageEvent<ToEngine>);
  const started = hostEngine(port, store);
  let id = 0;
  const request = async <T>(method: string, url: string, body?: unknown): Promise<{ status: number; body: T }> => {
    const n = ++id;
    post({ type: 'request', id: n, method, url, body });
    const find = () => received.find((m) => m.type === 'response' && m.id === n);
    await waitFor(() => find() !== undefined);
    return find() as unknown as { status: number; body: T };
  };
  post({ type: 'start', options });
  hosts.push(await started);
  const messages = <K extends ServerMessage['type']>(type: K) =>
    received.flatMap((m) => (m.type === 'message' && m.msg.type === type ? [m.msg as Extract<ServerMessage, { type: K }>] : []));
  return { received, post, request, messages };
}

describe('engine in the browser', () => {
  it('shows every price, news and calendar entry at once, without any server', async () => {
    const fetchFn = vi.fn();
    vi.stubGlobal('fetch', fetchFn);
    const e = await open(DEMO);
    expect(e.received.map((m) => (m.type === 'message' ? m.msg.type : m.type)).slice(0, 4)).toEqual(['welcome', 'sources', 'quotes', 'ready']);
    expect(e.messages('welcome')[0]).toMatchObject({ demo: true, llm: false });
    expect(e.messages('quotes')[0]?.data).toHaveLength(INSTRUMENTS.length);
    expect(e.messages('sources')[0]?.info).toMatchObject({ realData: false, demoNews: true, access: 'public' });
    expect(e.messages('sources')[0]?.info.providers.find((p) => p.id === 'bloomberg')?.message).toBe('ログインすると使えます');

    const news = await e.request<NewsArticle[]>('GET', '/v1/news?limit=20');
    expect(news.status).toBe(200);
    expect(news.body).toHaveLength(20);
    expect(news.body.every((a) => a.demo)).toBe(true);
    expect((await e.request<unknown[]>('GET', '/v1/calendar/economic')).body.length).toBeGreaterThan(10);
    expect((await e.request<unknown[]>('GET', '/v1/bars/7203.T?interval=1d&limit=100')).body).toHaveLength(100);
    expect((await e.request('POST', '/v1/screener/run', { preset: 'gainers' })).status).toBeLessThan(500);

    // 値動きは続く
    const before = e.messages('quotes').length;
    await waitFor(() => e.messages('quotes').length > before + 1);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('answers unknown requests and mistakes like the server does', async () => {
    const e = await open(DEMO);
    expect((await e.request('GET', '/v1/nothing')).status).toBe(404);
    expect((await e.request('GET', '/v1/bars/NOPE')).status).toBe(404);
    expect(await e.request('POST', '/v1/alerts', { condition: { kind: 'bad' } })).toMatchObject({ status: 400, body: { error: expect.any(String) } });
  });

  it('keeps alerts on this device', async () => {
    const store = new KeyValueStore();
    const first = await open(DEMO, store);
    const made = await first.request<Alert>('POST', '/v1/alerts', { condition: { kind: 'price', instrumentId: 'USDJPY', op: 'above', value: 100_000 } });
    expect(made.status).toBe(201);
    const second = await open({ ...DEMO, userId: 'u-another' }, store);
    expect((await second.request<Alert[]>('GET', '/v1/alerts')).body.map((a) => a.id)).toEqual([made.body.id]);
    await second.request('DELETE', `/v1/alerts/${made.body.id}`);
    const third = await open(DEMO, store);
    expect((await third.request<Alert[]>('GET', '/v1/alerts')).body).toEqual([]);
  });

  it('pauses the simulated prices while the screen is hidden', async () => {
    const e = await open(DEMO);
    await waitFor(() => e.messages('quotes').length > 1);
    e.post({ type: 'visible', visible: false });
    await new Promise((r) => setTimeout(r, 400));
    const count = e.messages('quotes').length;
    await new Promise((r) => setTimeout(r, 900));
    expect(e.messages('quotes').length).toBe(count);
    e.post({ type: 'visible', visible: true });
    await waitFor(() => e.messages('quotes').length > count);
  });

  it('shows Bloomberg news through the relay after signing in', async () => {
    const seen: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      seen.push(url);
      const body = bloombergFeed([{ guid: 'TEST1', title: 'Toyota Shares Jump on Upbeat Outlook', pubDate: new Date(Date.now() - 60_000).toUTCString() }]);
      return new Response(body, { status: 200, headers: { 'x-upstream-status': '200', 'x-upstream-content-type': 'application/rss+xml' } });
    });
    const e = await open({ ...DEMO, access: 'password', realData: REAL });
    await waitFor(() => e.messages('news').length > 0);
    expect(seen).toEqual(['https://atlas.example/v1/relay/bloomberg/feeds/markets/news.rss']);
    const { body } = await e.request<NewsArticle[]>('GET', '/v1/news');
    // 本物のニュースに架空の記事を混ぜない
    expect(body.map((a) => [a.source, a.headline, a.demo])).toEqual([['Bloomberg', 'Toyota Shares Jump on Upbeat Outlook', false]]);
    expect((await e.request<Quote[]>('GET', '/v1/quotes?ids=BTCUSD')).body).toHaveLength(1);
  });

  it('says so when the login has expired', async () => {
    vi.stubGlobal('fetch', async () => new Response('{"error":"ログインが必要です"}', { status: 401 }));
    const e = await open({ ...DEMO, access: 'password', realData: REAL });
    await waitFor(() => e.received.some((m) => m.type === 'signed-out'));
    expect(e.received.filter((m) => m.type === 'signed-out')).toHaveLength(1);
  });

  it('does not ask Bloomberg again after a refusal, even when reopened', async () => {
    const store = new KeyValueStore();
    const fetchFn = vi.fn(async () => new Response('', { status: 200, headers: { 'x-upstream-status': '403', 'x-upstream-retry-after': '21600' } }));
    vi.stubGlobal('fetch', fetchFn);
    const status = async (e: Awaited<ReturnType<typeof open>>) =>
      (await e.request<{ providers: Array<{ id: string; message: string | null }> }>('GET', '/v1/sources')).body.providers.find((p) => p.id === 'bloomberg')?.message;
    const first = await open({ ...DEMO, access: 'password', realData: REAL }, store);
    await waitFor(() => fetchFn.mock.calls.length === 1);
    await new Promise((r) => setTimeout(r, 30));
    expect(await status(first)).toContain('アクセスを断られました（HTTP 403）');
    const second = await open({ ...DEMO, access: 'password', realData: REAL }, store);
    await new Promise((r) => setTimeout(r, 30));
    expect(await status(second)).toContain('前回アクセスを断られたため');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});
