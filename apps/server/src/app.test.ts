import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import { WebSocket } from 'ws';
import type { ServerMessage } from '@atlas/shared';
import { buildApp, createServices, stopServices, type Services } from './app';
import { Assistant } from './assistant/assistant';
import { loadConfig } from './config';
import { HeuristicEnricher } from './news/enrich';
import { INSTRUMENTS } from '@atlas/shared';

process.env.NODE_ENV = 'test';

const config = loadConfig({ ATLAS_SEED: '123', ATLAS_LLM: 'off', ATLAS_STATIC_DIR: '/nonexistent' });
let services: Services;
let app: Awaited<ReturnType<typeof buildApp>>;

beforeAll(async () => {
  services = createServices(config);
  app = await buildApp(config, services);
});

afterAll(async () => {
  stopServices(services);
  await app.close();
});

describe('REST API', () => {
  it('health reports demo mode and LLM status', async () => {
    const res = await app.inject('/v1/health');
    expect(res.json()).toMatchObject({ ok: true, demo: true, llm: false });
  });

  it('returns instruments, search results and details', async () => {
    expect((await app.inject('/v1/instruments')).json().length).toBe(INSTRUMENTS.length);
    expect((await app.inject('/v1/instruments/search?q=ソニー')).json()[0].id).toBe('6758.T');
    const detail = (await app.inject('/v1/instruments/7203.T')).json();
    expect(detail.quote.id).toBe('7203.T');
    expect(detail.fundamentals.financials).toHaveLength(10);
    expect((await app.inject('/v1/instruments/NOPE')).statusCode).toBe(404);
  });

  it('serves bars with validation', async () => {
    const bars = (await app.inject('/v1/bars/AAPL.US?interval=1h&limit=10')).json();
    expect(bars).toHaveLength(10);
    expect((await app.inject('/v1/bars/AAPL.US?interval=2h')).statusCode).toBe(400);
  });

  it('serves seeded news with filters', async () => {
    const news = (await app.inject('/v1/news?limit=5')).json();
    expect(news.length).toBe(5);
    expect(news[0].publishedAt).toBeGreaterThanOrEqual(news[4].publishedAt);
    expect((await app.inject(`/v1/news/${news[0].id}`)).json().id).toBe(news[0].id);
  });

  it('runs the screener with presets and expressions', async () => {
    const preset = await app.inject({ method: 'POST', url: '/v1/screener/run', payload: { preset: 'losers', limit: 5 } });
    const rows = preset.json().rows;
    expect(rows.length).toBeLessThanOrEqual(5);
    for (let i = 1; i < rows.length; i++) expect(rows[i].changePct).toBeGreaterThanOrEqual(rows[i - 1].changePct);
    const expr = await app.inject({ method: 'POST', url: '/v1/screener/run', payload: { expression: 'REGION=JP PER<12' } });
    for (const r of expr.json().rows) expect(r.region === 'JP' && r.per < 12).toBe(true);
    const bad = await app.inject({ method: 'POST', url: '/v1/screener/run', payload: { expression: 'FOO<1' } });
    expect(bad.statusCode).toBe(400);
  });

  it('provides market overview endpoints', async () => {
    expect((await app.inject('/v1/market/heatmap?region=JP')).json().children.length).toBeGreaterThan(5);
    expect((await app.inject('/v1/market/heatmap?region=XX')).statusCode).toBe(400);
    expect((await app.inject('/v1/market/world')).json().length).toBeGreaterThan(10);
    const s = (await app.inject('/v1/market/sentiment')).json();
    expect(s.score).toBeGreaterThanOrEqual(0);
    expect(s.score).toBeLessThanOrEqual(100);
  });

  it('manages alerts per user', async () => {
    const headers = { 'x-atlas-user': 'test-user-01' };
    expect((await app.inject({ method: 'GET', url: '/v1/alerts' })).statusCode).toBe(400);
    const created = await app.inject({
      method: 'POST',
      url: '/v1/alerts',
      headers,
      payload: { condition: { kind: 'price', instrumentId: 'USDJPY', op: 'above', value: 9999 } },
    });
    expect(created.statusCode).toBe(201);
    const list = (await app.inject({ method: 'GET', url: '/v1/alerts', headers })).json();
    expect(list).toHaveLength(1);
    const del = await app.inject({ method: 'DELETE', url: `/v1/alerts/${list[0].id}`, headers });
    expect(del.statusCode).toBe(204);
    const bad = await app.inject({ method: 'POST', url: '/v1/alerts', headers, payload: { condition: { kind: 'price' } } });
    expect(bad.statusCode).toBe(400);
  });

  it('answers with the rule-based assistant when no LLM is configured', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/assistant/chat', payload: { messages: [{ role: 'user', content: '日経平均はなぜ下落した？' }] } });
    const body = res.json();
    expect(body.engine).toBe('rule');
    expect(body.answer).toContain('日経平均株価');
    expect((await app.inject({ method: 'POST', url: '/v1/assistant/chat', payload: { messages: [] } })).statusCode).toBe(400);
  });
});

describe('WebSocket', () => {
  it('sends welcome, snapshot and conflated quotes; broadcasts news', async () => {
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address() as AddressInfo;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const messages: ServerMessage[] = [];
    ws.on('message', (d) => messages.push(JSON.parse(d.toString()) as ServerMessage));
    await new Promise<void>((resolve) => ws.on('open', () => resolve()));
    ws.send(JSON.stringify({ op: 'hello', userId: 'ws-user-0001' }));
    ws.send(JSON.stringify({ op: 'subscribe', channels: ['quote:7203.T', 'news'] }));

    const waitFor = async (pred: (m: ServerMessage) => boolean) => {
      for (let i = 0; i < 100; i++) {
        const hit = messages.find(pred);
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error('timeout');
    };

    expect(await waitFor((m) => m.type === 'welcome')).toMatchObject({ demo: true });
    const snap = await waitFor((m) => m.type === 'quotes');
    expect(snap.type === 'quotes' && snap.data[0]?.id).toBe('7203.T');

    // ライブ更新はコンフレーションされ、購読銘柄だけが届く
    services.market.step();
    await new Promise((r) => setTimeout(r, 300));
    const quoteMsgs = messages.filter((m) => m.type === 'quotes');
    for (const m of quoteMsgs) if (m.type === 'quotes') expect(m.data.every((q) => q.id === '7203.T')).toBe(true);

    // ニュース配信
    services.news.publish({
      article: { ...services.newsStore.query({ limit: 1 })[0]!, id: 'n_test', publishedAt: Date.now() },
      effects: [],
    });
    const news = await waitFor((m) => m.type === 'news');
    expect(news.type === 'news' && news.article.id).toBe('n_test');

    ws.close();
  });
});

describe('Assistant with Claude (mocked client)', () => {
  it('runs the tool loop and converts [n:ID] citations', async () => {
    const articleId = services.newsStore.query({ limit: 1 })[0]!.id;
    const create = vi
      .fn()
      .mockResolvedValueOnce({
        stop_reason: 'tool_use',
        content: [
          { type: 'tool_use', id: 'tu_1', name: 'get_quotes', input: { instrument_ids: ['NKY'] } },
          { type: 'tool_use', id: 'tu_2', name: 'search_news', input: { hours: 48 } },
        ],
      })
      .mockResolvedValueOnce({
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: `日経平均は軟調です [n:${articleId}]。不明な引用 [n:n_unknown]。` }],
      });
    const client = { beta: { messages: { create } } } as unknown as Anthropic;
    const ctx = { market: services.market, news: services.newsStore, calendar: services.calendar, analytics: services.analytics, now: Date.now };
    const assistant = new Assistant(ctx, new HeuristicEnricher(INSTRUMENTS), client, 'claude-opus-5-5');

    const res = await assistant.chat([{ role: 'user', content: '日経平均の状況は？' }]);
    expect(res.engine).toBe('llm');
    expect(res.answer).toContain('日経平均は軟調です [1]');
    expect(res.answer).not.toContain('n_unknown');
    expect(res.citations).toEqual([expect.objectContaining({ kind: 'news', id: articleId })]);

    // 2 回目の呼び出しには、両方のツール結果が 1 つのユーザーメッセージで渡される
    // （messages 配列は参照で記録されるため、tool_result を含むユーザーメッセージを探す）
    const second = create.mock.calls[1]![0];
    const lastMsg = second.messages.find(
      (m: { role: string; content: unknown }) => m.role === 'user' && Array.isArray(m.content),
    );
    expect(lastMsg).toBeDefined();
    expect(lastMsg.content.map((b: { tool_use_id: string }) => b.tool_use_id)).toEqual(['tu_1', 'tu_2']);
    const quotesResult = JSON.parse(lastMsg.content[0].content);
    expect(quotesResult[0].id).toBe('NKY');
  });
});
