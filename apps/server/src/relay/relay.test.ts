import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { bloombergFeed, fakeFetch, type FakeFetch, type FakeRoute } from '@atlas/engine/testing';
import type { HealthInfo } from '@atlas/shared';
import { createRelay } from './relay';

const PASSWORD = 'correct horse battery';
const KEYS = { FRED_API_KEY: 'fred-secret-key', JQUANTS_API_KEY: 'jq-secret-key', EDINET_API_KEY: 'edinet-secret-key' };
const FEED = '/v1/relay/bloomberg/feeds/markets/news.rss';
const HOUR = 3_600_000;

const apps: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
});

interface Setup {
  app: FastifyInstance;
  fetch: FakeFetch;
  get: (url: string, headers?: Record<string, string>) => Promise<LightMyRequestResponse>;
  health: () => Promise<NonNullable<HealthInfo['relay']>>;
  tick: (ms: number) => void;
}

async function relay(env: NodeJS.ProcessEnv, route: FakeRoute = () => undefined, signIn = true): Promise<Setup> {
  let clock = Date.UTC(2026, 11, 27, 3);
  const fetch = fakeFetch(route);
  const app = await createRelay({ NODE_ENV: 'test', ...env }, { fetch, now: () => clock });
  apps.push(app);
  let cookie = '';
  if (signIn && env.ATLAS_PASSWORD) {
    const res = await login(app, env.ATLAS_PASSWORD);
    expect(res.statusCode).toBe(303);
    cookie = String(res.headers['set-cookie']).split(';')[0] ?? '';
  }
  const get: Setup['get'] = async (url, headers = {}) => app.inject({ method: 'GET', url, headers: { ...headers, ...(cookie ? { cookie } : {}) } });
  return { app, fetch, get, health: async () => (await get('/v1/health')).json<HealthInfo>().relay!, tick: (ms) => (clock += ms) };
}

const login = (app: FastifyInstance, password: string) =>
  app.inject({ method: 'POST', url: '/login', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: new URLSearchParams({ username: 'atlas', password }).toString() });

describe('relay access', () => {
  it('offers no real data at all until a password is set, and says so', async () => {
    const r = await relay(KEYS);
    expect(await r.health()).toEqual({ access: 'public', signedIn: false, problem: null, realData: null });
    for (const url of [FEED, '/v1/relay/fred/series/observations?series_id=DGS10&observation_start=2026-01-01', '/v1/disclosures/S100ABCD/pdf', '/v1/quotes']) {
      expect((await r.get(url)).statusCode, url).toBe(404);
    }
    expect(r.fetch.calls).toEqual([]);

    const page = await r.get('/login');
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('パスワードがまだ設定されていません');
    expect((await login(r.app, '')).statusCode).toBe(400);
    const attempt = await login(r.app, PASSWORD);
    expect(attempt.statusCode).toBe(403);
    expect(attempt.headers['set-cookie']).toBeUndefined();
  });

  it('reports a configuration mistake instead of failing to start', async () => {
    const r = await relay({ ...KEYS, ATLAS_PASSWORD: 'short' }, undefined, false);
    expect(await r.health()).toEqual({ access: 'public', signedIn: false, problem: 'ATLAS_PASSWORD は 12 文字以上にしてください', realData: null });
    expect((await login(r.app, 'short')).statusCode).toBe(403);
    expect((await r.get('/login')).body).toContain('12 文字以上');
    expect((await r.get(FEED)).statusCode).toBe(404);
  });

  it('serves real data only after signing in, and never shows the keys', async () => {
    const out = await relay({ ...KEYS, ATLAS_PASSWORD: PASSWORD }, undefined, false);
    expect(await out.health()).toEqual({ access: 'password', signedIn: false, problem: null, realData: null });
    for (const url of [FEED, '/v1/relay/edinet/documents.json?date=2026-12-25', '/v1/disclosures/S100ABCD/pdf']) {
      const res = await out.get(url);
      expect(res.statusCode, url).toBe(401);
      expect(res.headers['x-upstream-status']).toBeUndefined();
    }
    expect((await login(out.app, 'wrong password!')).statusCode).toBe(401);
    expect(out.fetch.calls).toEqual([]);

    const r = await relay({ ...KEYS, ATLAS_PASSWORD: PASSWORD });
    const health = await r.get('/v1/health');
    expect(health.headers['cache-control']).toBe('no-store');
    expect(health.json<HealthInfo>().relay).toEqual({
      access: 'password',
      signedIn: true,
      problem: null,
      realData: {
        bloombergFeeds: ['markets', 'economics', 'technology', 'industries', 'politics', 'crypto'],
        coinbase: true,
        fred: true,
        fredPersonalSeries: true,
        jquants: true,
        jquantsPerMinute: 5,
        edinet: true,
        demoNews: false,
      },
    });
    for (const key of Object.values(KEYS)) expect(health.body).not.toContain(key);
  });

  it('works without any API key', async () => {
    const r = await relay({ ATLAS_PASSWORD: PASSWORD });
    expect((await r.health()).realData).toMatchObject({ coinbase: true, fred: false, jquants: false, edinet: false });
    expect((await r.get('/v1/relay/fred/series/observations?series_id=DGS10&observation_start=2026-01-01')).statusCode).toBe(404);
  });

  it('can be switched off', async () => {
    const r = await relay({ ATLAS_PASSWORD: PASSWORD, ATLAS_REAL_DATA: 'off', ...KEYS });
    expect(await r.health()).toMatchObject({ signedIn: true, realData: null });
    expect((await r.get(FEED)).statusCode).toBe(404);
  });
});

describe('Bloomberg relay', () => {
  const xml = bloombergFeed([{ guid: 'A1', title: 'Stocks Rise', pubDate: 'Sun, 27 Dec 2026 02:00:00 GMT' }]);
  const env = { ATLAS_PASSWORD: PASSWORD };

  it('passes the feed on as plain text and only asks again after a few minutes', async () => {
    let version = '"v1"';
    const r = await relay(env, (_url, init) => {
      const sent = new Headers(init?.headers).get('if-none-match');
      return sent === version ? { status: 304, body: null } : { body: xml, headers: { 'content-type': 'application/rss+xml', etag: version } };
    });
    const first = await r.get(FEED);
    expect(first.statusCode).toBe(200);
    expect(first.headers).toMatchObject({ 'x-upstream-status': '200', 'x-upstream-etag': '"v1"', 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' });
    expect(first.body).toBe(xml);
    expect(r.fetch.calls).toHaveLength(1);
    expect(r.fetch.calls[0]).toMatchObject({ url: 'https://www.bloomberg.com/feeds/markets/news.rss', headers: { 'user-agent': expect.stringMatching(/^atlas-terminal\//) } });

    // 変わっていなければ 304
    const again = await r.get(FEED, { 'x-if-none-match': '"v1"' });
    expect(again.headers['x-upstream-status']).toBe('304');
    expect(again.body).toBe('');
    expect(r.fetch.calls).toHaveLength(1);

    // 時間がたったら確認し、変わっていなければ手元の内容を返す
    r.tick(5 * 60_000);
    expect((await r.get(FEED)).body).toBe(xml);
    expect(r.fetch.calls).toHaveLength(2);
    expect(r.fetch.calls[1]?.headers['if-none-match']).toBe('"v1"');

    r.tick(5 * 60_000);
    version = '"v2"';
    expect((await r.get(FEED, { 'x-if-none-match': '"v1"' })).headers).toMatchObject({ 'x-upstream-status': '200', 'x-upstream-etag': '"v2"' });
  });

  it('hands on a 304 when it has no copy of its own', async () => {
    const r = await relay(env, () => ({ status: 304, body: null }));
    expect((await r.get(FEED, { 'x-if-none-match': '"v1"' })).headers['x-upstream-status']).toBe('304');
    // 形のおかしい値は送らない
    await r.get(FEED, { 'x-if-none-match': 'v1, evil' });
    expect(r.fetch.calls.map((c) => c.headers['if-none-match'])).toEqual(['"v1"', undefined]);
  });

  it('stops asking for hours after being refused', async () => {
    let refuse = true;
    const r = await relay(env, () => (refuse ? { status: 403, body: '<html>Are you a robot?</html>', headers: { 'content-type': 'text/html' } } : { body: xml }));
    const res = await r.get(FEED);
    expect(res.headers).toMatchObject({ 'x-upstream-status': '403', 'x-upstream-retry-after': String((6 * HOUR) / 1000) });
    expect(res.body).toBe('');
    refuse = false;
    r.tick(5 * HOUR);
    expect((await r.get('/v1/relay/bloomberg/feeds/economics/news.rss')).headers).toMatchObject({ 'x-upstream-status': '403', 'x-upstream-retry-after': '3600' });
    expect(r.fetch.calls).toHaveLength(1);
    r.tick(HOUR);
    expect((await r.get(FEED)).headers['x-upstream-status']).toBe('200');
  });

  it('waits at least an hour, or as long as Bloomberg asks, after too many requests', async () => {
    const r = await relay(env, () => ({ status: 429, body: '', headers: { 'retry-after': '7200' } }));
    expect((await r.get(FEED)).headers['x-upstream-retry-after']).toBe('7200');
    const s = await relay(env, () => ({ status: 429, body: '', headers: { 'retry-after': '5' } }));
    expect((await s.get(FEED)).headers['x-upstream-retry-after']).toBe('3600');
  });

  it('serves only the sections that are switched on', async () => {
    const r = await relay({ ...env, ATLAS_BLOOMBERG_FEEDS: 'markets' }, () => ({ body: xml }));
    for (const s of ['economics', 'constructor', '..%2F..%2Fsecret', 'markets%2F..']) expect((await r.get(`/v1/relay/bloomberg/feeds/${s}/news.rss`)).statusCode, s).toBe(404);
    expect(r.fetch.calls).toEqual([]);
    const off = await relay({ ...env, ATLAS_BLOOMBERG_RSS: 'off' });
    expect((await off.health()).realData).toMatchObject({ bloombergFeeds: [], demoNews: true });
    expect((await off.get(FEED)).statusCode).toBe(404);
  });
});

describe('relay for APIs with keys', () => {
  const env = { ...KEYS, ATLAS_PASSWORD: PASSWORD };

  it('adds the FRED key, allows only known series and hides the key if it is echoed', async () => {
    const r = await relay(env, (url) => ({ status: 400, body: { error_message: `Bad Request. api_key ${url.searchParams.get('api_key')} is not registered.` } }));
    const res = await r.get('/v1/relay/fred/series/observations?series_id=DGS10&observation_start=2026-01-01&api_key=relay&file_type=json');
    expect(res.statusCode).toBe(200);
    expect(res.headers['x-upstream-status']).toBe('400');
    expect(res.body).toContain('api_key *** is not registered');
    expect(r.fetch.calls.map((c) => c.url)).toEqual(['https://api.stlouisfed.org/fred/series/observations?series_id=DGS10&api_key=fred-secret-key&file_type=json&observation_start=2026-01-01']);

    for (const q of ['series_id=GDP&observation_start=2026-01-01', 'series_id=DGS10', 'series_id=DGS10&observation_start=yesterday', 'series_id=DGS10&series_id=SP500&observation_start=2026-01-01']) {
      expect((await r.get(`/v1/relay/fred/series/observations?${q}`)).statusCode, q).toBe(400);
    }
    expect(r.fetch.calls).toHaveLength(1);
    expect((await r.get('/v1/relay/fred/series/observations?series_id=SP500&observation_start=2026-01-01')).statusCode).toBe(200);
    const strict = await relay({ ...env, ATLAS_FRED_PERSONAL_SERIES: 'off' });
    expect((await strict.get('/v1/relay/fred/series/observations?series_id=SP500&observation_start=2026-01-01')).statusCode).toBe(400);
  });

  it('sends the J-Quants key as a header, for known stocks only', async () => {
    const r = await relay(env, () => ({ body: { data: [{ Date: '2026-12-25', C: 100 }], pagination_key: 'a.b=' } }));
    const res = await r.get('/v1/relay/jquants/equities/bars/daily?code=72030&from=20261201&pagination_key=a.b%3D');
    expect(res.json()).toEqual({ data: [{ Date: '2026-12-25', C: 100 }], pagination_key: 'a.b=' });
    await r.get('/v1/relay/jquants/indices/bars/daily/topix');
    expect(r.fetch.calls.map((c) => [c.url, c.headers['x-api-key']])).toEqual([
      ['https://api.jquants.com/v2/equities/bars/daily?code=72030&from=20261201&pagination_key=a.b%3D', 'jq-secret-key'],
      ['https://api.jquants.com/v2/indices/bars/daily/topix', 'jq-secret-key'],
    ]);
    for (const q of ['', 'code=00000', 'code=72030&from=2026-12-01']) expect((await r.get(`/v1/relay/jquants/equities/bars/daily?${q}`)).statusCode, q).toBe(400);
    expect(r.fetch.calls).toHaveLength(2);
  });

  it('cuts the EDINET list down to the watched stocks', async () => {
    const doc = { docID: 'S100ABCD', edinetCode: 'E02144', secCode: '72030', filerName: 'トヨタ自動車株式会社', docTypeCode: '180', submitDateTime: '2026-12-25 15:00', docDescription: '臨時報告書', withdrawalStatus: '0', pdfFlag: '1', JCN: '1180301018771', opeDateTime: null };
    const r = await relay(env, () => ({
      body: {
        metadata: { status: '200', message: 'OK' },
        results: [doc, { ...doc, docID: 'S100OTHR', secCode: '00010' }, { ...doc, docID: 'S100NONE', secCode: null }, { ...doc, docID: 'S100CONF', docTypeCode: '135' }, { ...doc, docID: 'S100GONE', withdrawalStatus: '1' }],
      },
    }));
    const body = (await r.get('/v1/relay/edinet/documents.json?date=2026-12-25&type=2&Subscription-Key=relay')).json();
    expect(body.metadata).toEqual({ status: '200', message: 'OK' });
    expect(body.results).toHaveLength(1);
    expect(body.results[0]).toMatchObject({ docID: 'S100ABCD', secCode: '72030', filerName: 'トヨタ自動車株式会社' });
    expect(body.results[0]).not.toHaveProperty('JCN');
    expect(r.fetch.calls.map((c) => c.url)).toEqual(['https://api.edinet-fsa.go.jp/api/v2/documents.json?date=2026-12-25&type=2&Subscription-Key=edinet-secret-key']);
    expect((await r.get('/v1/relay/edinet/documents.json?date=today')).statusCode).toBe(400);
  });

  it('hands on EDINET errors, which come without a list', async () => {
    const r = await relay(env, () => ({ status: 401, body: { StatusCode: 401, message: 'Access denied due to invalid subscription key.' } }));
    const res = await r.get('/v1/relay/edinet/documents.json?date=2026-12-25');
    expect(res.headers['x-upstream-status']).toBe('401');
    expect(res.json()).toEqual({ StatusCode: 401, message: 'Access denied due to invalid subscription key.' });
    const html = await relay(env, () => ({ status: 503, body: '<html>maintenance</html>' }));
    expect((await html.get('/v1/relay/edinet/documents.json?date=2026-12-25')).body).toBe('<html>maintenance</html>');
  });

  it('streams disclosure PDFs', async () => {
    const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 1, 2, 3]);
    const r = await relay(env, (url) => (url.pathname.endsWith('S100ABCD') ? { body: pdf, headers: { 'content-type': 'application/pdf' } } : { body: { metadata: { status: '404' } } }));
    const res = await r.get('/v1/disclosures/S100ABCD/pdf');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(new Uint8Array(res.rawPayload)).toEqual(pdf);
    expect((await r.get('/v1/disclosures/S100NONE/pdf')).statusCode).toBe(404);
    expect((await r.get('/v1/disclosures/..%2Fsecret/pdf')).statusCode).toBe(404);
    expect(r.fetch.calls).toHaveLength(2);
  });

  it('answers 502 without details when a source cannot be reached', async () => {
    const r = await relay(env, (url) => {
      throw new TypeError(`fetch failed: ${url.href}`);
    });
    for (const url of ['/v1/relay/fred/series/observations?series_id=DGS10&observation_start=2026-01-01', FEED, '/v1/disclosures/S100ABCD/pdf']) {
      const res = await r.get(url);
      expect(res.statusCode, url).toBe(502);
      expect(res.json()).toEqual({ error: '提供元に接続できませんでした' });
      expect(res.headers['x-upstream-status']).toBeUndefined();
    }
  });
});
