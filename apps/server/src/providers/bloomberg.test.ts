import { afterEach, describe, expect, it } from 'vitest';
import { INSTRUMENTS, type NewsArticle } from '@atlas/shared';
import { HeuristicEnricher } from '../news/enrich';
import { BLOOMBERG_SECTIONS, bloombergArticleId, BloombergProvider, bloombergUrl, type BloombergOptions } from './bloomberg';
import { bloombergFeed, fakeFetch, waitFor, type FakeRoute, type FeedItem } from './testing';

const NOW = Date.UTC(2026, 11, 27, 9, 30);
const HOUR = 3_600_000;
const at = (hoursAgo: number) => new Date(NOW - hoursAgo * HOUR).toUTCString();
const enricher = new HeuristicEnricher(INSTRUMENTS);

const running: BloombergProvider[] = [];
afterEach(() => {
  for (const p of running.splice(0)) p.stop();
});

/** 提供元と、配信された記事の記録 */
function setup(route: FakeRoute, opts: Partial<BloombergOptions> = {}) {
  const store = new Map<string, NewsArticle>();
  const log: Array<[kind: 'new' | 'silent' | 'replace' | 'remove', id: string]> = [];
  const clock = { now: NOW };
  const fetch = fakeFetch(route);
  const provider = new BloombergProvider({
    sections: ['markets'],
    tag: (a) => enricher.enrich(a),
    publish: (a, { silent }) => {
      store.set(a.id, a);
      log.push([silent ? 'silent' : 'new', a.id]);
      return true;
    },
    replace: (a) => {
      store.set(a.id, a);
      log.push(['replace', a.id]);
    },
    remove: (id) => {
      store.delete(id);
      log.push(['remove', id]);
    },
    fetch,
    minIntervalMs: 0,
    pollMs: 60_000,
    now: () => clock.now,
    ...opts,
  });
  running.push(provider);
  return { provider, fetch, store, log, clock };
}

const xml = (items: FeedItem[], headers: Record<string, string> = {}) => ({ body: bloombergFeed(items), headers: { 'content-type': 'text/xml', ...headers } });

describe('Bloomberg provider', () => {
  it('shows headline, summary, link and copyright, tagged locally and kept away from external AI', async () => {
    const { provider, fetch, store, log } = setup(() =>
      xml([
        { guid: 'TESTAAA1', title: 'Toyota Shares Jump as Yen Weakens', description: 'Toyota Motor Corp. rose in Tokyo trading.', pubDate: at(2) },
        { guid: 'TESTAAA2', title: 'Watch: Markets Wrap', link: 'https://www.bloomberg.com/news/videos/2026-12-27/wrap', pubDate: at(1) },
        { guid: 'TESTAAA3', title: 'Old Story From a Stale Feed', pubDate: at(24 * 30) },
      ]),
    );
    provider.start();
    await waitFor(() => provider.status().state === 'ok');

    // 起動時の取り込みは新着として扱わない。古すぎる記事は取り込まない
    expect(log).toEqual([
      ['silent', 'bbg:TESTAAA1'],
      ['silent', 'bbg:TESTAAA2'],
    ]);
    expect(store.get('bbg:TESTAAA1')).toMatchObject({
      source: 'Bloomberg',
      language: 'en',
      headline: 'Toyota Shares Jump as Yen Weakens',
      body: 'Toyota Motor Corp. rose in Tokyo trading.',
      url: 'https://www.bloomberg.com/news/articles/2026-12-27/testaaa1',
      publishedAt: NOW - 2 * HOUR,
      headlineJa: null,
      demo: false,
      noAi: true,
      rights: 'Copyright 2026 BLOOMBERG L.P. ALL RIGHTS RESERVED',
      regions: ['JP'],
      tickers: expect.arrayContaining(['7203.T', 'USDJPY']),
      topics: expect.arrayContaining(['市場']),
    });
    expect(store.get('bbg:TESTAAA2')?.topics).toContain('動画');
    expect(provider.status().message).toContain('2 件');

    // 公式 RSS の URL を、アプリ自身の User-Agent で取得する。記事ページは取得しない
    expect(fetch.calls.map((c) => c.url)).toEqual(['https://www.bloomberg.com/feeds/markets/news.rss']);
    expect(fetch.calls[0]?.headers['user-agent']).toMatch(/^atlas-terminal\//);
  });

  it('polls conditionally, delivers only new items and applies revised headlines', async () => {
    const items: FeedItem[] = [{ guid: 'TESTBBB1', title: 'Oil Slips', pubDate: at(3) }];
    let version = 1;
    const { provider, fetch, store, log } = setup((_url, init) => {
      const etag = `W/"v${version}"`;
      if ((init?.headers as Record<string, string>)['if-none-match'] === etag) return { status: 304, body: null };
      return xml(items, { etag });
    });
    provider.start();
    await waitFor(() => provider.status().state === 'ok');
    expect(fetch.calls[0]?.headers['if-none-match']).toBeUndefined();

    await provider.poll();
    expect(fetch.calls[1]?.headers['if-none-match']).toBe('W/"v1"');
    expect(log).toEqual([['silent', 'bbg:TESTBBB1']]);
    expect(provider.status().state).toBe('ok');

    items[0] = { ...(items[0] as FeedItem), title: 'Oil Slides on Supply Glut' };
    items.unshift({ guid: 'TESTBBB2', title: 'Gold Climbs', pubDate: at(0) });
    version = 2;
    await provider.poll();
    expect(log.slice(1)).toEqual([
      ['replace', 'bbg:TESTBBB1'],
      ['new', 'bbg:TESTBBB2'],
    ]);
    expect(store.get('bbg:TESTBBB1')?.headline).toBe('Oil Slides on Supply Glut');
  });

  it('merges the same story from several sections and keeps going when one section is missing', async () => {
    const story = { guid: 'TESTCCC1', title: 'Fed Holds Rates', pubDate: at(1) };
    const { provider, fetch, store, log } = setup(
      (url) => {
        if (url.pathname === '/feeds/economics/news.rss') return xml([story]);
        if (url.pathname === '/feeds/markets/news.rss') return xml([story]);
        return undefined; // 404
      },
      { sections: ['markets', 'crypto', 'economics', '../../secret'] },
    );
    provider.start();
    await waitFor(() => provider.status().state !== 'starting');
    expect(fetch.calls).toHaveLength(3);
    expect(store.size).toBe(1);
    expect(store.get('bbg:TESTCCC1')?.topics).toEqual(expect.arrayContaining(['市場', '経済']));
    expect(log).toEqual([
      ['silent', 'bbg:TESTCCC1'],
      ['replace', 'bbg:TESTCCC1'],
    ]);
    expect(provider.status()).toMatchObject({ state: 'degraded', message: expect.stringContaining('暗号資産（HTTP 404）') });

    // ない分野は二度と取りに行かない
    await provider.poll();
    expect(fetch.calls).toHaveLength(5);
  });

  it('says which sections have no recent stories', async () => {
    const { provider } = setup((url) => xml([{ guid: `TEST${url.pathname.split('/')[2]}`, title: 'Story', pubDate: at(url.pathname.includes('/industries/') ? 100 : 1) }]), {
      sections: ['markets', 'industries'],
    });
    provider.start();
    await waitFor(() => provider.status().state !== 'starting');
    expect(provider.status()).toMatchObject({ state: 'ok', message: '1 件を表示中（市場）。直近 72 時間の記事がない分野: 産業' });
  });

  it('stops the round and backs off for hours when Bloomberg refuses access', async () => {
    const { provider, fetch } = setup(() => ({ status: 403, body: 'Are you a robot?' }), { sections: Object.keys(BLOOMBERG_SECTIONS), pollMs: 20 });
    provider.start();
    await waitFor(() => provider.status().state === 'error');
    expect(provider.status().message).toContain('HTTP 403');
    expect(provider.status().message).toContain('6 時間後');
    await new Promise((r) => setTimeout(r, 120));
    expect(fetch.calls).toHaveLength(1);
  });

  it('honours Retry-After and does not follow redirects to other pages', async () => {
    const limited = setup(() => ({ status: 429, body: '', headers: { 'retry-after': '7200' } }));
    limited.provider.start();
    await waitFor(() => limited.provider.status().state === 'error');
    expect(limited.provider.status().message).toContain('2 時間後');

    let redirect: string | undefined;
    const moved = setup((_url, init) => {
      redirect = init?.redirect;
      return { status: 302, body: '', headers: { location: 'https://www.bloomberg.com/tosv2.html' } };
    });
    moved.provider.start();
    await waitFor(() => moved.provider.status().state === 'error');
    expect(redirect).toBe('manual');
    expect(moved.provider.status().message).toContain('HTTP 302');
    expect(moved.fetch.calls).toHaveLength(1);
  });

  it('treats an HTML page as a failure and keeps earlier articles', async () => {
    let broken = false;
    const { provider, store } = setup(() => (broken ? { body: '<!DOCTYPE html><html><body>Checking your browser</body></html>' } : xml([{ guid: 'TESTDDD1', title: 'Copper Gains', pubDate: at(1) }])));
    provider.start();
    await waitFor(() => provider.status().state === 'ok');
    broken = true;
    await provider.poll();
    expect(provider.status().state).toBe('degraded');
    expect(store.size).toBe(1);
  });

  it('drops articles a day after they leave the feed instead of building up an archive', async () => {
    const items: FeedItem[] = [{ guid: 'TESTEEE1', title: 'Morning Story', pubDate: at(5) }];
    const { provider, store, clock } = setup(() => xml(items));
    provider.start();
    await waitFor(() => provider.status().state === 'ok');
    clock.now += 23 * HOUR;
    await provider.poll();
    expect(store.has('bbg:TESTEEE1')).toBe(true);

    items[0] = { guid: 'TESTEEE2', title: 'Next Story', pubDate: new Date(clock.now).toUTCString() };
    clock.now += 23 * HOUR;
    await provider.poll();
    expect([...store.keys()]).toEqual(['bbg:TESTEEE1', 'bbg:TESTEEE2']);
    clock.now += 2 * HOUR;
    await provider.poll();
    expect([...store.keys()]).toEqual(['bbg:TESTEEE2']);
  });

  it('rests while nobody is watching and resumes when a screen connects', async () => {
    let viewers = 0;
    const { provider, fetch } = setup(() => xml([{ guid: 'TESTFFF1', title: 'Story', pubDate: at(1) }]), { hasViewers: () => viewers > 0, pollMs: 15 });
    provider.start();
    await waitFor(() => provider.status().state === 'ok');
    await new Promise((r) => setTimeout(r, 100));
    expect(fetch.calls).toHaveLength(1);
    viewers = 1;
    provider.wake();
    provider.wake();
    await waitFor(() => fetch.calls.length >= 3);
  });

  it('accepts only bloomberg.com links and builds safe article ids', () => {
    expect(bloombergUrl('https://www.bloomberg.com/news/articles/x')).toBe('https://www.bloomberg.com/news/articles/x');
    expect(bloombergUrl('http://www.bloomberg.com/news/articles/x')).toBeNull();
    expect(bloombergUrl('https://bloomberg.com.example.net/x')).toBeNull();
    expect(bloombergUrl('javascript:alert(1)')).toBeNull();
    expect(bloombergArticleId('TESTGGG1')).toBe('bbg:TESTGGG1');
    expect(bloombergArticleId('https://example.com/a b')).toMatch(/^bbg:[0-9a-f]{24}$/);
  });
});
