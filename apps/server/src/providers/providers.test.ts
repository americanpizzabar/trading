import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';
import { requireInstrument, type NewsArticle } from '@atlas/shared';
import { loadConfig } from '../config';
import { DisabledProvider, type ProviderBase } from './base';
import { buildQuote, IntervalBars } from './barstore';
import { CoinbaseProvider } from './coinbase';
import { parseDate } from './daily';
import { docToArticle, EdinetProvider, jstDate, parseJst, type EdinetDoc } from './edinet';
import { FredProvider, observationsToCloses } from './fred';
import { HttpError, parseRetryAfter, redactUrl } from './http';
import { buildProviders, type ProviderDeps } from './index';
import { intervalFor, JQuantsProvider, toBar } from './jquants';
import { fakeFetch, waitFor } from './testing';

const running: ProviderBase[] = [];
const servers: WebSocketServer[] = [];
afterEach(() => {
  for (const p of running.splice(0)) p.stop();
  for (const s of servers.splice(0)) s.close();
});
const track = <T extends ProviderBase>(p: T): T => {
  running.push(p);
  return p;
};

describe('http helpers', () => {
  it('redacts API keys from URLs', () => {
    expect(redactUrl('https://x/a?series_id=DGS10&api_key=abc123&file_type=json')).toBe('https://x/a?series_id=DGS10&api_key=***&file_type=json');
    expect(redactUrl('https://x/documents.json?date=2026-12-01&Subscription-Key=zzz')).toBe('https://x/documents.json?date=2026-12-01&Subscription-Key=***');
  });

  it('classifies permanent HTTP errors', () => {
    expect(new HttpError(403, 'u', '').permanent).toBe(true);
    expect(new HttpError(429, 'u', '').permanent).toBe(false);
    expect(new HttpError(503, 'u', '').permanent).toBe(false);
    expect(new HttpError(401, 'https://x?api_key=secret', '').message).not.toContain('secret');
  });

  it('reads Retry-After as seconds or as a date', () => {
    const now = Date.UTC(2026, 11, 27, 9);
    expect(parseRetryAfter('120', now)).toBe(120_000);
    expect(parseRetryAfter('Sun, 27 Dec 2026 09:05:00 GMT', now)).toBe(300_000);
    expect([null, '', '0', 'soon', 'Sun, 27 Dec 2026 08:00:00 GMT'].map((v) => parseRetryAfter(v, now))).toEqual([null, null, null, null, null]);
  });
});

describe('bar store', () => {
  it('keeps bars sorted, merges updates and aggregates weeks from days', () => {
    const b = new IntervalBars();
    const day = 86_400;
    // 2026-12-14 (月) 〜 2026-12-18 (金)
    const mon = Date.UTC(2026, 11, 14) / 1000;
    b.set('1d', [2, 0, 1].map((i) => ({ time: mon + i * day, open: 10 + i, high: 12 + i, low: 9 + i, close: 11 + i, volume: 100 })));
    b.merge('1d', [{ time: mon + 2 * day, open: 12, high: 20, low: 11, close: 19, volume: 50 }]);
    const daily = b.get('1d');
    expect(daily.map((x) => x.time)).toEqual([mon, mon + day, mon + 2 * day]);
    expect(daily[2]?.close).toBe(19);
    const weekly = b.get('1w');
    expect(weekly).toHaveLength(1);
    expect(weekly[0]).toMatchObject({ open: 10, high: 20, low: 9, close: 19, volume: 250 });
    expect(b.get('1m')).toEqual([]);
  });

  it('applies ticks to the intraday and daily bars it holds', () => {
    const b = new IntervalBars();
    const t = Date.UTC(2026, 11, 18, 12, 0) / 1000;
    b.set('1m', [{ time: t, open: 100, high: 101, low: 99, close: 100, volume: 1 }]);
    b.set('1d', [{ time: Date.UTC(2026, 11, 18) / 1000, open: 90, high: 101, low: 89, close: 100, volume: 10 }]);
    b.applyTick((t + 30) * 1000, 105, 2);
    b.applyTick((t + 70) * 1000, 104, 1);
    expect(b.get('1m')).toEqual([
      { time: t, open: 100, high: 105, low: 99, close: 105, volume: 3 },
      { time: t + 60, open: 104, high: 104, low: 104, close: 104, volume: 1 },
    ]);
    expect(b.last('1d')).toMatchObject({ high: 105, close: 104, volume: 13 });
  });

  it('builds quotes with rounding and change from the previous close', () => {
    const q = buildQuote({ id: 'X', decimals: 2, ts: 1, last: 105.456, prevClose: 100 });
    expect(q).toMatchObject({ last: 105.46, prevClose: 100, change: 5.46, changePct: 5.46, bid: 105.46, volume: 0 });
  });
});

// ---------------------------------------------------------------------------

describe('Coinbase provider', () => {
  const day = Math.floor(Date.UTC(2026, 11, 18, 12) / 1000 / 86_400) * 86_400;
  const route = (tickerPrice = '48000') =>
    fakeFetch((url) => {
      const m = /^\/products\/([A-Z]+-USD)\/(candles|stats|ticker)$/.exec(url.pathname);
      if (!m || m[1] === 'SOL-USD') return undefined; // 取り扱いなし → 404
      if (m[2] === 'candles') {
        const g = Number(url.searchParams.get('granularity'));
        return {
          body: [
            [day, 46_000, 47_500, 46_500, 47_000, 10],
            [day - g, 45_000, 46_600, 45_500, 46_500, 12],
            [day - 2 * g, 44_000, 45_600, 44_500, 45_500, 14],
          ],
        };
      }
      if (m[2] === 'stats') return { body: { open: '45000', high: '47500', low: '44000', last: '46800', volume: '1234.5' } };
      return { body: { price: tickerPrice, bid: '47999', ask: '48001', volume: '1300', size: '0.1', time: new Date((day + 90) * 1000).toISOString() } };
    });
  const insts = ['BTCUSD', 'ETHUSD', 'SOLUSD'].map(requireInstrument);

  it('bootstraps from REST, releases unknown products and streams WebSocket tickers', async () => {
    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    servers.push(wss);
    await once(wss, 'listening');
    let subscribe: { type: string; product_ids: string[]; channels: string[] } | null = null;
    wss.on('connection', (sock) => {
      sock.on('message', (d) => {
        subscribe = JSON.parse(String(d));
        sock.send(JSON.stringify({ type: 'subscriptions', channels: [{ name: 'ticker', product_ids: subscribe?.product_ids }] }));
        sock.send(
          JSON.stringify({
            type: 'ticker',
            product_id: 'BTC-USD',
            price: '47100',
            open_24h: '45000',
            volume_24h: '1300',
            low_24h: '44000',
            high_24h: '47500',
            best_bid: '47099',
            best_ask: '47101',
            time: new Date((day + 30) * 1000).toISOString(),
            last_size: '0.5',
          }),
        );
      });
    });
    const port = (wss.address() as AddressInfo).port;
    const fetch = route();
    const p = track(
      new CoinbaseProvider(insts, {
        fetch,
        restBase: 'https://cb.test',
        wsUrl: `ws://127.0.0.1:${port}`,
        pollMs: 60_000,
        minIntervalMs: 0,
        now: () => (day + 10) * 1000,
      }),
    );
    const released: string[] = [];
    p.on('released', (ids: string[]) => released.push(...ids));
    p.start();
    await waitFor(() => p.status().state === 'ok' && p.getQuote('BTCUSD')?.last === 47_100);

    expect(released).toEqual(['SOLUSD']);
    expect(subscribe).toEqual({ type: 'subscribe', product_ids: ['BTC-USD', 'ETH-USD'], channels: ['ticker'] });
    expect(p.liveInstruments()).toEqual(['BTCUSD', 'ETHUSD']);
    expect(p.getQuote('BTCUSD')).toMatchObject({ prevClose: 45_000, high: 47_500, low: 44_000, volume: 1300, bid: 47_099, ask: 47_101 });
    expect(p.getQuote('BTCUSD')?.changePct).toBeCloseTo(4.667, 3);
    expect(p.getQuote('ETHUSD')?.last).toBe(46_800);
    const daily = p.getBars('BTCUSD', '1d', 10);
    expect(daily).toHaveLength(3);
    expect(daily[2]).toMatchObject({ time: day, high: 47_500, close: 47_100 });
    expect(p.getBars('BTCUSD', '1m', 10).at(-1)).toMatchObject({ time: day, close: 47_100 });
    // 取り扱いのない銘柄は ticker 以降のリクエスト対象から外れる
    expect(fetch.calls.filter((c) => c.url.includes('SOL-USD'))).toHaveLength(1);
  });

  it('falls back to REST polling when the WebSocket is unavailable', async () => {
    const p = track(
      new CoinbaseProvider(insts.slice(0, 1), {
        fetch: route('48000'),
        restBase: 'https://cb.test',
        wsUrl: 'ws://127.0.0.1:9',
        pollMs: 60_000,
        minIntervalMs: 0,
      }),
    );
    p.start();
    await waitFor(() => p.isReady('BTCUSD'));
    await p.pollIfNeeded();
    expect(p.getQuote('BTCUSD')).toMatchObject({ last: 48_000, bid: 47_999, ask: 48_001 });
    expect(p.status().state).toBe('degraded');
    expect(p.status().message).toContain('REST');
  });

  it('reports an error when Coinbase cannot be reached', async () => {
    const p = track(
      new CoinbaseProvider(insts.slice(0, 1), {
        fetch: fakeFetch(() => ({ status: 503, body: 'unavailable' })),
        restBase: 'https://cb.test',
        pollMs: 60_000,
        minIntervalMs: 0,
      }),
    );
    p.start();
    await waitFor(() => p.status().state === 'error');
    expect(p.liveInstruments()).toEqual([]);
    expect(p.isReleased('BTCUSD')).toBe(false);
  });
});

// ---------------------------------------------------------------------------

describe('J-Quants provider', () => {
  const bar = (date: string, c: number | null) => ({ Date: date, O: c, H: c, L: c, C: c, Vo: 1000, AdjO: c, AdjH: c, AdjL: c, AdjC: c, AdjVo: 1000 });

  it('parses dates and prefers adjusted prices', () => {
    expect(parseDate('2026-12-17')).toBe(Date.UTC(2026, 11, 17) / 1000);
    expect(parseDate('20261217')).toBe(Date.UTC(2026, 11, 17) / 1000);
    expect(parseDate('12/17/2026')).toBeNull();
    expect(toBar({ Date: '2026-12-17', O: 200, H: 220, L: 190, C: 210, Vo: 5, AdjO: 100, AdjH: 110, AdjL: 95, AdjC: 105, AdjVo: 10 })).toEqual({
      time: Date.UTC(2026, 11, 17) / 1000,
      open: 100,
      high: 110,
      low: 95,
      close: 105,
      volume: 10,
    });
    expect(toBar(bar('2026-12-18', null))).toBeNull();
  });

  it('loads daily bars per code with pagination, releases codes outside the plan and refreshes incrementally', async () => {
    const fetch = fakeFetch((url) => {
      if (url.pathname === '/v2/indices/bars/daily/topix') {
        return { body: { data: [{ Date: '20261216', O: 3300, H: 3320, L: 3290, C: 3310 }, { Date: '20261217', O: 3310, H: 3340, L: 3300, C: 3335 }] } };
      }
      if (url.pathname !== '/v2/equities/bars/daily') return undefined;
      const code = url.searchParams.get('code');
      if (code === '99840') return { status: 403, body: { message: 'This API is not available on your subscription' } };
      if (code === '72030') {
        if (url.searchParams.get('from') === '20261217') return { body: { data: [bar('2026-12-17', 3060), bar('2026-12-18', 3100)] } };
        if (url.searchParams.get('pagination_key') === 'k1') return { body: { data: [bar('2026-12-17', 3060), bar('2026-12-18', null)] } };
        return { body: { data: [bar('2026-12-16', 3020)], pagination_key: 'k1' } };
      }
      return { body: { data: [bar('2026-12-16', 1000), bar('2026-12-17', 1010)] } };
    });
    const p = track(new JQuantsProvider({ apiKey: 'jq-test-key', fetch, baseUrl: 'https://jq.test/v2', minIntervalMs: 0 }));
    p.start();
    await waitFor(() => p.status().state !== 'starting');

    expect(fetch.calls[0]?.headers['x-api-key']).toBe('jq-test-key');
    expect(fetch.calls.some((c) => c.url.includes('pagination_key=k1'))).toBe(true);
    expect(p.status().state).toBe('degraded');
    expect(p.isReleased('9984.T')).toBe(true);
    expect(p.candidates().get('7203.T')).toMatchObject({ provider: 'jquants', kind: 'eod', dailyOnly: true, ref: '72030' });
    expect(p.getQuote('7203.T')).toMatchObject({ last: 3060, prevClose: 3020, ts: Date.UTC(2026, 11, 17, 6, 30) });
    expect(p.getQuote('TPX')).toMatchObject({ last: 3335, prevClose: 3310, high: 3340 });
    expect(p.getBars('7203.T', '1d', 10)).toHaveLength(2);
    expect(p.getBars('7203.T', '5m', 10)).toEqual([]);

    await p.loadAll();
    expect(fetch.calls.some((c) => c.url.includes('code=72030') && c.url.includes('from=20261217'))).toBe(true);
    expect(p.getQuote('7203.T')).toMatchObject({ last: 3100, prevClose: 3060 });
  });

  it('keeps within the free plan limit, starts with the watchlist and shows progress', async () => {
    // 1 分間のスライディングウィンドウで上限を超えない間隔
    for (const perMinute of [5, 60, 120, 500]) expect(Math.floor(60_000 / intervalFor(perMinute)) + 1).toBeLessThanOrEqual(perMinute);

    const waits: number[] = [];
    const messages = new Set<string | null>();
    let limited = true;
    const fetch = fakeFetch((url) => {
      if (url.pathname.endsWith('/topix')) return { status: 403, body: { message: 'not available on your subscription' } };
      if (url.searchParams.get('code') === '67580' && limited) {
        limited = false;
        return { status: 429, body: { message: 'Rate limit exceeded' } };
      }
      return { body: { data: [bar('2026-09-30', 1000), bar('2026-10-01', 1010)] } };
    });
    const sleep = async (ms: number) => {
      waits.push(ms);
    };
    const p = track(new JQuantsProvider({ apiKey: 'k', fetch, sleep }));
    p.on('status', () => messages.add(p.status().message));
    p.start();
    await waitFor(() => p.status().state !== 'starting');

    const codes = fetch.calls.map((c) => new URL(c.url).searchParams.get('code') ?? 'TOPIX');
    expect(codes.slice(0, 4)).toEqual(['72030', '67580', '67580', '99840']);
    expect(codes.at(-1)).toBe('TOPIX');
    // 通常の間隔は 12 秒より長く、429 のあとは 2 分待つ
    expect(waits.filter((w) => w === 120_000)).toHaveLength(1);
    expect(waits.filter((w) => w !== 120_000).every((w) => w > 12_500)).toBe(true);
    expect(messages).toContain('初回データを取得中（3/31）');
    expect(p.isReleased('TPX')).toBe(true);
    expect(p.status().state).toBe('degraded');
  });

  it('stops after the first request when the API key is rejected', async () => {
    const fetch = fakeFetch(() => ({ status: 401, body: { message: 'The incoming token is invalid or expired.' } }));
    const p = track(new JQuantsProvider({ apiKey: 'bad', fetch, minIntervalMs: 0 }));
    const released: string[] = [];
    p.on('released', (ids: string[]) => released.push(...ids));
    p.start();
    await waitFor(() => p.status().state !== 'starting');
    expect(fetch.calls).toHaveLength(1);
    expect(p.status()).toMatchObject({ state: 'error', instruments: [] });
    expect(released.length).toBe(p.candidates().size);
  });
});

// ---------------------------------------------------------------------------

describe('FRED provider', () => {
  const obs = (rows: Array<[string, string]>) => ({ body: { observations: rows.map(([date, value]) => ({ date, value })) } });
  const route = () =>
    fakeFetch((url) => {
      if (url.pathname !== '/fred/series/observations') return undefined;
      switch (url.searchParams.get('series_id')) {
        case 'DEXJPUS':
          return obs([['2026-12-15', '153.1'], ['2026-12-16', '.'], ['2026-12-17', '154.2']]);
        case 'DEXUSEU':
          return obs([['2026-12-15', '1.05'], ['2026-12-17', '1.06']]);
        case 'SP500':
          return obs([['2026-12-16', '6800.5'], ['2026-12-17', '6850.25']]);
        default:
          return obs([['2026-12-16', '4.10'], ['2026-12-17', '4.15']]);
      }
    });

  it('skips missing observations', () => {
    expect([...observationsToCloses([{ date: '2026-12-16', value: '.' }, { date: '2026-12-17', value: '4.2' }]).values()]).toEqual([4.2]);
  });

  it('loads close-only series, derives yen crosses and keeps the key out of status', async () => {
    const fetch = route();
    const p = track(new FredProvider({ apiKey: 'secret-fred-key', fetch, baseUrl: 'https://fred.test/fred', minIntervalMs: 0 }));
    p.start();
    await waitFor(() => p.status().state !== 'starting');

    expect(p.status().state).toBe('ok');
    expect(p.getQuote('USDJPY')).toMatchObject({ last: 154.2, prevClose: 153.1, ts: Date.UTC(2026, 11, 17, 17) });
    expect(p.getQuote('EURJPY')?.last).toBeCloseTo(1.06 * 154.2, 2);
    expect(p.getQuote('EURJPY')?.prevClose).toBeCloseTo(1.05 * 153.1, 2);
    expect(p.getQuote('US10Y')).toMatchObject({ last: 4.15, prevClose: 4.1 });
    expect(p.candidates().get('EURJPY')).toMatchObject({ closeOnly: true, ref: 'DEXUSEU×DEXJPUS' });
    expect(p.candidates().has('SPX')).toBe(false);
    expect(p.candidates().has('USDCNH')).toBe(false);
    // 同じ系列は取得サイクル内で 1 回だけ取得する
    expect(fetch.calls.filter((c) => c.url.includes('series_id=DEXJPUS'))).toHaveLength(1);
    expect(fetch.calls[0]?.url).toContain('api_key=secret-fred-key');
    expect(JSON.stringify(p.status())).not.toContain('secret-fred-key');
    expect(p.status().attribution).toContain('not endorsed or certified by the Federal Reserve Bank of St. Louis');
  });

  it('adds third-party index series only when personal use is enabled', async () => {
    const p = track(new FredProvider({ apiKey: 'k', fetch: route(), personalSeries: true, minIntervalMs: 0 }));
    expect(p.candidates().get('SPX')).toMatchObject({ ref: 'SP500', note: expect.stringContaining('個人利用') });
    p.start();
    await waitFor(() => p.isReady('SPX'));
    expect(p.getQuote('SPX')?.last).toBeCloseTo(6850.25, 2);
  });

  it('treats an unregistered API key as an authentication failure', async () => {
    const fetch = fakeFetch(() => ({
      status: 400,
      body: { error_code: 400, error_message: 'Bad Request.  The value for variable api_key is not registered.' },
    }));
    const p = track(new FredProvider({ apiKey: 'bad', fetch, minIntervalMs: 0 }));
    p.start();
    await waitFor(() => p.status().state !== 'starting');
    expect(p.status().state).toBe('error');
    expect(fetch.calls).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------

describe('EDINET provider', () => {
  const doc = (o: Partial<EdinetDoc>): EdinetDoc => ({
    docID: 'S100AAAA',
    edinetCode: 'E02144',
    secCode: '72030',
    filerName: 'トヨタ自動車株式会社',
    docTypeCode: '120',
    periodStart: '2025-04-01',
    periodEnd: '2026-03-31',
    submitDateTime: '2026-12-16 15:00',
    docDescription: '有価証券報告書－第123期',
    currentReportReason: null,
    withdrawalStatus: '0',
    pdfFlag: '1',
    ...o,
  });
  const list = (results: EdinetDoc[]) => ({ body: { metadata: { status: '200', message: 'OK', resultset: { count: results.length } }, results } });

  it('parses JST timestamps and maps documents to articles', () => {
    expect(parseJst('2026-12-16 15:00')).toBe(Date.UTC(2026, 11, 16, 6, 0));
    expect(jstDate(Date.UTC(2026, 11, 17, 16, 0))).toBe('2026-12-18');
    const a = docToArticle(doc({}), '7203.T', 0);
    expect(a).toMatchObject({
      id: 'edinet:S100AAAA',
      source: 'EDINET',
      headline: 'トヨタ自動車株式会社、有価証券報告書－第123期を提出',
      url: '/v1/disclosures/S100AAAA/pdf',
      tickers: ['7203.T'],
      topics: ['開示'],
      demo: false,
      urgency: 'NORMAL',
    });
    expect(a?.summaryJa).toContain('対象期間: 2025-04-01 〜 2026-03-31');
    expect(docToArticle(doc({ docTypeCode: '135' }), '7203.T', 0)).toBeNull();
    expect(docToArticle(doc({ pdfFlag: '0' }), '7203.T', 0)?.url).toBeNull();
  });

  it('seeds recent filings silently, then publishes new ones and proxies their PDFs', async () => {
    const today: EdinetDoc[] = [];
    const fetch = fakeFetch((url) => {
      if (url.pathname === '/api/v2/documents.json') {
        const date = url.searchParams.get('date');
        if (date === '2026-12-16') {
          return list([
            doc({}),
            doc({ docID: 'S100AAAB', secCode: '99990' }), // ウォッチ対象外
            doc({ docID: 'S100AAAC', secCode: '67580', docTypeCode: '135' }), // 確認書は対象外
            doc({ docID: 'S100AAAD', withdrawalStatus: '1' }), // 取下げ
          ]);
        }
        return list(date === '2026-12-18' ? today : []);
      }
      if (url.pathname === '/api/v2/documents/S100AAAA' && url.searchParams.get('type') === '2') {
        return { body: '%PDF-1.4 test', headers: { 'content-type': 'application/pdf' } };
      }
      return undefined;
    });
    const published: Array<{ article: NewsArticle; silent: boolean }> = [];
    const seen = new Set<string>();
    const p = track(
      new EdinetProvider({
        apiKey: 'edinet-key',
        fetch,
        baseUrl: 'https://edinet.test/api/v2',
        seedDays: 2,
        now: () => Date.UTC(2026, 11, 18, 3, 0),
        publish: (article, { silent }) => {
          if (seen.has(article.id)) return false;
          seen.add(article.id);
          published.push({ article, silent });
          return true;
        },
      }),
    );
    p.start();
    await waitFor(() => p.status().state === 'ok');
    expect(published.map((x) => [x.article.id, x.silent])).toEqual([['edinet:S100AAAA', true]]);
    expect(fetch.calls.map((c) => new URL(c.url).searchParams.get('date'))).toEqual(['2026-12-16', '2026-12-17', '2026-12-18']);
    expect(fetch.calls[0]?.url).toContain('Subscription-Key=edinet-key');
    expect(JSON.stringify(p.status())).not.toContain('edinet-key');

    today.push(doc({ docID: 'S100BBBB', secCode: '67580', filerName: 'ソニーグループ株式会社', docTypeCode: '180', docDescription: '臨時報告書', submitDateTime: '2026-12-18 13:05', currentReportReason: '主要株主の異動' }));
    await p.poll();
    await p.poll();
    expect(published).toHaveLength(2);
    expect(published[1]).toMatchObject({ silent: false, article: { tickers: ['6758.T'], urgency: 'BREAKING', publishedAt: Date.UTC(2026, 11, 18, 4, 5) } });
    expect(published[1]?.article.summaryJa).toContain('提出事由: 主要株主の異動');

    const pdf = await p.fetchPdf('S100AAAA');
    expect(pdf?.headers.get('content-type')).toBe('application/pdf');
    expect(await pdf?.text()).toBe('%PDF-1.4 test');
    expect(await p.fetchPdf('S100ZZZZ')).toBeNull();
    expect(await p.fetchPdf('../../etc/passwd')).toBeNull();
  });

  it('reports an invalid subscription key', async () => {
    const fetch = fakeFetch(() => ({ status: 401, body: { StatusCode: 401, message: 'Access denied due to invalid subscription key.' } }));
    const p = track(new EdinetProvider({ apiKey: 'bad', fetch, publish: () => true }));
    p.start();
    await waitFor(() => p.status().state === 'error');
    expect(p.status().message).toContain('EDINET_API_KEY');
    expect(fetch.calls).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------

describe('provider factory', () => {
  const config = (env: NodeJS.ProcessEnv) => loadConfig({ ATLAS_REAL_DATA: 'on', ...env }).realData;
  const deps: ProviderDeps = { news: { tag: (a) => a, publish: () => true, replace: () => undefined, remove: () => undefined } };
  const messages = (r: ReturnType<typeof buildProviders>) => Object.fromEntries(r.statusOnly.map((p) => [p.id, p.status().message]));

  it('needs no key for Bloomberg and Coinbase, and lists the rest with setup hints', () => {
    const r = buildProviders(config({ FRED_API_KEY: 'k' }), deps);
    expect(r.market.map((p) => p.id)).toEqual(['coinbase', 'fred']);
    expect(r.bloomberg).not.toBeNull();
    expect(r.edinet).toBeNull();
    expect(r.statusOnly.map((p) => [p.id, p.status().state])).toEqual([
      ['bloomberg', 'starting'],
      ['jquants', 'disabled'],
      ['edinet', 'disabled'],
    ]);
    expect(messages(r).jquants).toContain('JQUANTS_API_KEY');
    // S&P 500 などの第三者系列は個人利用として既定で使い、止めることもできる
    expect(r.market[1]?.candidates().has('SPX')).toBe(true);
    expect(buildProviders(config({ FRED_API_KEY: 'k', ATLAS_FRED_PERSONAL_SERIES: 'off' }), deps).market[1]?.candidates().has('SPX')).toBe(false);
  });

  it('can switch keyless sources off', () => {
    const r = buildProviders(config({ ATLAS_COINBASE: 'off', ATLAS_BLOOMBERG_RSS: 'off' }), deps);
    expect(r.market).toEqual([]);
    expect(r.bloomberg).toBeNull();
    expect(messages(r)).toMatchObject({ bloomberg: 'ATLAS_BLOOMBERG_RSS=off のため無効', coinbase: 'ATLAS_COINBASE=off のため無効' });
  });

  it('keeps everything simulated unless real data is switched on for a private server', () => {
    const keys = { JQUANTS_API_KEY: 'k', FRED_API_KEY: 'k', EDINET_API_KEY: 'k' };
    for (const [env, hint] of [
      [{ ...keys, ATLAS_REAL_DATA: 'off' }, 'ATLAS_REAL_DATA=on'],
      [{ ...keys, HOST: '0.0.0.0' }, 'ATLAS_PASSWORD'],
    ] as const) {
      const r = buildProviders(config(env), deps);
      expect(r.market).toEqual([]);
      expect([r.bloomberg, r.edinet]).toEqual([null, null]);
      expect(r.statusOnly.every((p) => p instanceof DisabledProvider)).toBe(true);
      for (const m of Object.values(messages(r))) expect(m).toContain(hint);
    }
  });
});
