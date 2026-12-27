// テスト用の偽 fetch（外部 API の代わりに固定のレスポンスを返す）
import type { FetchFn } from './http';

export interface FakeResponse {
  status?: number;
  body: unknown;
  headers?: Record<string, string>;
}

export type FakeRoute = (url: URL, init?: RequestInit) => FakeResponse | undefined;

export interface FakeFetch extends FetchFn {
  calls: Array<{ url: string; headers: Record<string, string> }>;
}

export function fakeFetch(route: FakeRoute): FakeFetch {
  const calls: FakeFetch['calls'] = [];
  const fn = async (input: string, init?: RequestInit) => {
    calls.push({ url: input, headers: { ...(init?.headers as Record<string, string> | undefined) } });
    const r = route(new URL(input), init) ?? { status: 404, body: { message: 'NotFound' } };
    // 本文のない応答（304 など）は null のまま渡す
    const body = r.body === null || typeof r.body === 'string' || r.body instanceof Uint8Array ? r.body : JSON.stringify(r.body);
    return new Response(body as ConstructorParameters<typeof Response>[0], { status: r.status ?? 200, headers: r.headers ?? { 'content-type': 'application/json' } });
  };
  return Object.assign(fn, { calls });
}

export async function waitFor(cond: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor: timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}

export interface FeedItem {
  guid: string;
  title: string;
  description?: string;
  link?: string;
  pubDate: string;
}

/** Bloomberg の RSS と同じ形式の XML を作る（内容は架空） */
export function bloombergFeed(items: FeedItem[], title = 'Bloomberg Markets'): string {
  const item = (i: FeedItem) => `<item>
<title><![CDATA[${i.title}]]></title>
<description><![CDATA[${i.description ?? ''}]]></description>
<link>${i.link ?? `https://www.bloomberg.com/news/articles/2026-12-27/${i.guid.toLowerCase()}`}</link>
<guid isPermaLink="false">${i.guid}</guid>
<dc:creator><![CDATA[Test Writer]]></dc:creator>
<pubDate>${i.pubDate}</pubDate>
</item>`;
  return `<?xml version="1.0" encoding="UTF-8"?><rss xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:atom="http://www.w3.org/2005/Atom" version="2.0" xmlns:media="http://search.yahoo.com/mrss/">
<channel>
<title><![CDATA[${title}]]></title>
<description><![CDATA[Test feed]]></description>
<link>https://www.bloomberg.com/</link>
<image><url>https://www.bloomberg.com/logo.png</url><title>Bloomberg logo</title><link>https://www.bloomberg.com/</link></image>
<atom:link href="https://www.bloomberg.com/feeds/markets/news.rss" rel="self" type="application/rss+xml"/>
<copyright><![CDATA[Copyright 2026 BLOOMBERG L.P. ALL RIGHTS RESERVED]]></copyright>
<language><![CDATA[en]]></language>
${items.map(item).join('\n')}
</channel>
</rss>`;
}
