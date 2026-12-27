import { existsSync } from 'node:fs';
import path from 'node:path';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import {
  BAR_INTERVAL_SECONDS,
  getInstrument,
  INSTRUMENTS,
  parseScreenerExpression,
  SCREENER_PRESETS,
  ScreenerParseError,
  searchInstruments,
  type AssistantMessage,
  type BarInterval,
  type DataSourcesInfo,
  type Region,
  type ScreenerCondition,
  type ScreenerRow,
} from '@atlas/shared';
import { installAccessControl, isLoopbackOrigin } from './access';
import { createClaudeClient } from './ai/claude';
import { AlertEngine, AlertValidationError, validateCondition } from './alerts/engine';
import { Assistant } from './assistant/assistant';
import { CalendarService } from './calendar/calendar';
import type { Config } from './config';
import { Rng } from './lib/rng';
import { MarketAnalytics } from './market/analytics';
import { HybridMarketData } from './market/hybrid';
import { MarketSimulator } from './market/simulator';
import { HeuristicEnricher } from './news/enrich';
import { DemoNewsGenerator } from './news/generator';
import { ClaudeEnricher } from './news/llm-enricher';
import { NewsService, type NewsEvent } from './news/service';
import { NewsStore } from './news/store';
import type { MarketProvider, ProviderBase } from './providers/base';
import type { BloombergProvider } from './providers/bloomberg';
import type { EdinetProvider } from './providers/edinet';
import type { FetchFn } from './providers/http';
import { buildProviders, type NewsSink } from './providers/index';
import { WsHub } from './ws/hub';

export interface Services {
  /** 実データとシミュレーションを銘柄ごとに切り替えるマーケットデータ */
  market: HybridMarketData;
  bloomberg: BloombergProvider | null;
  edinet: EdinetProvider | null;
  newsStore: NewsStore;
  news: NewsService;
  calendar: CalendarService;
  analytics: MarketAnalytics;
  alerts: AlertEngine;
  assistant: Assistant;
  hub: WsHub;
  llmEnabled: boolean;
  demoNews: boolean;
  /** データの出所と提供元の状態 */
  sources: () => DataSourcesInfo;
  startedAt: number;
}

export interface ServiceOverrides {
  /** 外部 API 呼び出し（テスト用） */
  fetch?: FetchFn;
  /** 価格データの提供元を差し替える（テスト用） */
  marketProviders?: MarketProvider[];
}

export function createServices(config: Config, now: () => number = Date.now, overrides: ServiceOverrides = {}): Services {
  const rng = new Rng(config.seed);
  const sim = new MarketSimulator(INSTRUMENTS, {
    seed: config.seed,
    speed: config.simSpeed,
    respectMarketHours: config.respectMarketHours,
    now,
  });
  const newsStore = new NewsStore();
  const heuristic = new HeuristicEnricher(INSTRUMENTS);
  // NewsService は価格データを必要とするため後で作る。提供元が動き出すのは startServices のあと
  const sink: NewsSink = {
    tag: (a) => heuristic.enrich(a),
    publish: (a, o) => news.publishExternal(a, o),
    replace: (a) => news.replaceExternal(a),
    remove: (id) => newsStore.remove(id),
  };
  const real = buildProviders(config.realData, {
    news: sink,
    hasViewers: () => hub.connectionCount > 0,
    ...(overrides.fetch ? { fetch: overrides.fetch } : {}),
  });
  const marketProviders = overrides.marketProviders ?? real.market;
  const statusOnly: ProviderBase[] = overrides.marketProviders ? real.statusOnly.filter((p) => p.id === 'edinet' || p.id === 'bloomberg') : real.statusOnly;
  const market = new HybridMarketData(sim, marketProviders, statusOnly, now);
  const claude = createClaudeClient(config.llm);
  const generator = new DemoNewsGenerator(new Rng(config.seed + 1), INSTRUMENTS, now);
  const news = new NewsService({
    store: newsStore,
    heuristic,
    llm: claude ? new ClaudeEnricher(claude, config.llm.enrichModel, INSTRUMENTS) : null,
    generator,
    market,
    rng: new Rng(config.seed + 2),
    intervalMs: config.newsIntervalMs,
  });
  if (config.demoNews) news.seedHistory(40, 12, now());
  const calendar = new CalendarService({
    rng: new Rng(config.seed + 3),
    instruments: INSTRUMENTS,
    generator,
    // デモ記事を流さないときは、架空の指標・決算の発表も記事にしない（シミュレーションの価格だけを動かす）
    publish: (n) => (config.demoNews ? void news.publish(n) : news.applyEffects(n.effects)),
    now,
  });
  const analytics = new MarketAnalytics(market, newsStore, now);
  const alerts = new AlertEngine(now);
  const sourceOf = (id: string) => market.sourceOf(id);
  const assistant = new Assistant({ market, news: newsStore, calendar, analytics, now, sourceOf }, heuristic, claude, config.llm.assistantModel);
  const hub: WsHub = new WsHub({
    welcome: () => ({ type: 'welcome', serverTime: now(), demo: !market.dataSources().realData, llm: claude !== null }),
    snapshot: (id) => market.getQuote(id),
    allQuoteIds: () => INSTRUMENTS.map((i) => i.id),
    onConnect: () => real.bloomberg?.wake(),
  });

  const sources = (): DataSourcesInfo => ({ ...market.dataSources(), demoNews: config.demoNews, access: config.access.mode });

  // イベント配線
  market.on('quotes', (qs) => {
    hub.publishQuotes(qs);
    alerts.onQuotes(qs);
  });
  // 価格の送信はまとめて遅らせるため、出所の変更が必ず先に届く（シミュレーションの価格を実データと表示しない）
  market.on('sources', () => hub.broadcast('sources', { type: 'sources', info: sources() }));
  news.on('news', (ev: NewsEvent) => {
    hub.broadcast('news', { type: 'news', event: ev.event, article: ev.article });
    if (ev.event === 'new') alerts.onNews(ev.article);
  });
  calendar.on('economic', (event) => hub.broadcast('calendar', { type: 'calendar', event }));
  calendar.on('earnings', (event) => hub.broadcast('calendar', { type: 'earnings', event }));
  alerts.on('fire', (f) => hub.sendToUser(f.userId, { type: 'alert', trigger: f.trigger }));

  return {
    market,
    bloomberg: real.bloomberg,
    edinet: real.edinet,
    newsStore,
    news,
    calendar,
    analytics,
    alerts,
    assistant,
    hub,
    llmEnabled: claude !== null,
    demoNews: config.demoNews,
    sources,
    startedAt: now(),
  };
}

export function startServices(s: Services): void {
  s.market.start();
  s.bloomberg?.start();
  s.edinet?.start();
  if (s.demoNews) s.news.start();
  s.calendar.start();
}

export function stopServices(s: Services): void {
  s.market.stop();
  s.bloomberg?.stop();
  s.edinet?.stop();
  s.news.stop();
  s.calendar.stop();
  s.hub.close();
}

// ---------------------------------------------------------------------------

const USER_RE = /^[\w-]{8,64}$/;

function userIdOf(req: FastifyRequest): string | null {
  const h = req.headers['x-atlas-user'];
  const v = Array.isArray(h) ? h[0] : h;
  return v && USER_RE.test(v) ? v : null;
}

const badRequest = (reply: FastifyReply, message: string) => reply.code(400).send({ error: message });
const notFound = (reply: FastifyReply, message = 'not found') => reply.code(404).send({ error: message });

const optNum = (v: unknown): number | undefined => {
  if (v === undefined || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

/** 簡易レート制限（ユーザーごと・1 分あたり） */
function rateLimiter(perMinute: number) {
  const hits = new Map<string, number[]>();
  return (key: string): boolean => {
    const now = Date.now();
    const arr = (hits.get(key) ?? []).filter((t) => now - t < 60_000);
    if (arr.length >= perMinute) {
      hits.set(key, arr);
      return false;
    }
    arr.push(now);
    hits.set(key, arr);
    return true;
  };
}

type Q = Record<string, string | undefined>;

export async function buildApp(config: Config, s: Services): Promise<FastifyInstance> {
  const app = Fastify({
    logger: process.env.NODE_ENV === 'test' ? false : { level: 'info' },
    // ログイン失敗の回数制限に使う接続元を、同じ機械のプロキシと Cloud Run の入口（リンクローカルアドレス）からだけ受け取る
    trustProxy: config.access.mode === 'password' ? 'loopback, linklocal' : false,
  });
  const access = installAccessControl(app, config.access);
  // パスワード制では他サイトからの利用を認めない。loopback ではこのパソコンのページ（Vite の開発サーバーなど）だけ
  if (access.mode === 'public') await app.register(cors, { origin: true });
  if (access.mode === 'loopback') await app.register(cors, { origin: (origin, cb) => cb(null, !origin || isLoopbackOrigin(origin)) });
  const assistantLimit = rateLimiter(10);

  app.server.on('upgrade', (req, socket, head) => {
    if (!req.url?.startsWith('/ws')) return socket.destroy();
    if (!access.allowUpgrade(req)) return socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    s.hub.handleUpgrade(req, socket, head);
  });

  app.get('/v1/health', async () => ({
    ok: true,
    demo: !s.market.dataSources().realData,
    llm: s.llmEnabled,
    connections: s.hub.connectionCount,
    uptimeSec: Math.round((Date.now() - s.startedAt) / 1000),
  }));

  // ---- データソース（実データ / シミュレーション） ----
  app.get('/v1/sources', async () => s.sources());

  // ---- 銘柄・価格 ----
  app.get('/v1/instruments', async () => INSTRUMENTS);

  app.get('/v1/instruments/search', async (req) => {
    const q = (req.query as Q).q ?? '';
    const limit = Math.min(optNum((req.query as Q).limit) ?? 10, 50);
    return searchInstruments(q, limit).map((h) => h.instrument);
  });

  app.get('/v1/instruments/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const instrument = getInstrument(id);
    if (!instrument) return notFound(reply, `unknown instrument: ${id}`);
    return { instrument, quote: s.market.getQuote(id) ?? null, source: s.market.sourceOf(id), fundamentals: s.analytics.fundamentals(id) };
  });

  app.get('/v1/quotes', async (req) => {
    const ids = (req.query as Q).ids;
    if (!ids) return s.market.getAllQuotes();
    return ids
      .split(',')
      .map((id) => s.market.getQuote(id.trim()))
      .filter((q) => q != null);
  });

  app.get('/v1/bars/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = req.query as Q;
    const interval = (q.interval ?? '1d') as BarInterval;
    if (!(interval in BAR_INTERVAL_SECONDS)) return badRequest(reply, `invalid interval: ${interval}`);
    if (!getInstrument(id)) return notFound(reply, `unknown instrument: ${id}`);
    const limit = Math.max(1, Math.min(optNum(q.limit) ?? 500, 5000));
    return s.market.getBars(id, interval, limit);
  });

  // ---- ニュース ----
  app.get('/v1/news', async (req) => {
    const q = req.query as Q;
    return s.newsStore.query({
      instrumentId: q.instrument || undefined,
      region: (q.region || undefined) as Region | undefined,
      minImpact: optNum(q.minImpact),
      q: q.q || undefined,
      before: optNum(q.before),
      limit: optNum(q.limit) ?? 100,
    });
  });

  app.get('/v1/news/:id', async (req, reply) => {
    const article = s.newsStore.get((req.params as { id: string }).id);
    return article ?? notFound(reply);
  });

  // ---- 開示書類（EDINET）: API キーをサーバー内に留めて PDF を中継する ----
  app.get('/v1/disclosures/:docID/pdf', async (req, reply) => {
    const { docID } = req.params as { docID: string };
    if (!s.edinet) return notFound(reply, '開示書類の取得は無効です');
    try {
      const res = await s.edinet.fetchPdf(docID);
      if (!res) return notFound(reply, `書類が見つかりません: ${docID}`);
      const body = Buffer.from(await res.arrayBuffer());
      return reply
        .header('content-type', 'application/pdf')
        .header('content-disposition', `inline; filename="${docID}.pdf"`)
        .header('cache-control', 'private, max-age=86400')
        .send(body);
    } catch (err) {
      req.log.warn({ err: err instanceof Error ? err.message : String(err) }, 'edinet pdf failed');
      return reply.code(502).send({ error: '書類の取得に失敗しました' });
    }
  });

  // ---- カレンダー ----
  app.get('/v1/calendar/economic', async (req) => {
    const q = req.query as Q;
    return s.calendar.getEconomic(optNum(q.from), optNum(q.to), q.country || undefined);
  });

  app.get('/v1/calendar/earnings', async (req) => {
    const q = req.query as Q;
    return s.calendar.getEarnings(optNum(q.from), optNum(q.to));
  });

  // ---- マーケット概況 ----
  app.get('/v1/market/heatmap', async (req, reply) => {
    const region = ((req.query as Q).region ?? 'US').toUpperCase();
    if (region !== 'US' && region !== 'JP') return badRequest(reply, 'region は US または JP です');
    return s.analytics.heatmap(region);
  });

  app.get('/v1/market/world', async () => s.analytics.world());
  app.get('/v1/market/sentiment', async () => s.analytics.sentiment());

  // ---- スクリーナー ----
  app.get('/v1/screener/presets', async () => SCREENER_PRESETS);

  app.post('/v1/screener/run', async (req, reply) => {
    const body = (req.body ?? {}) as { expression?: string; preset?: string; sort?: { field: keyof ScreenerRow; dir: 'asc' | 'desc' }; limit?: number };
    let conditions: ScreenerCondition[];
    let sort = body.sort;
    try {
      if (body.preset) {
        const preset = SCREENER_PRESETS.find((p) => p.id === body.preset);
        if (!preset) return badRequest(reply, `unknown preset: ${body.preset}`);
        conditions = parseScreenerExpression(preset.expression);
        sort ??= preset.sort;
      } else {
        conditions = parseScreenerExpression(body.expression ?? '');
      }
    } catch (err) {
      if (err instanceof ScreenerParseError) return badRequest(reply, err.message);
      throw err;
    }
    return { conditions, rows: s.analytics.screen(conditions, sort ?? { field: 'changePct', dir: 'desc' }, Math.min(body.limit ?? 100, 200)) };
  });

  // ---- アラート ----
  app.get('/v1/alerts', async (req, reply) => {
    const userId = userIdOf(req);
    if (!userId) return badRequest(reply, 'x-atlas-user ヘッダーが必要です');
    return s.alerts.list(userId);
  });

  app.post('/v1/alerts', async (req, reply) => {
    const userId = userIdOf(req);
    if (!userId) return badRequest(reply, 'x-atlas-user ヘッダーが必要です');
    const body = (req.body ?? {}) as { condition?: unknown; repeat?: unknown; note?: unknown };
    try {
      const condition = validateCondition(body.condition);
      const alert = s.alerts.create(userId, condition, {
        repeat: typeof body.repeat === 'boolean' ? body.repeat : undefined,
        note: typeof body.note === 'string' ? body.note.slice(0, 200) : undefined,
      });
      // 作成時点で条件を満たしているかを即評価
      if (condition.kind !== 'news') {
        const q = s.market.getQuote(condition.instrumentId);
        if (q) s.alerts.onQuotes([q]);
      }
      return reply.code(201).send(alert);
    } catch (err) {
      if (err instanceof AlertValidationError) return badRequest(reply, err.message);
      throw err;
    }
  });

  app.delete('/v1/alerts/:id', async (req, reply) => {
    const userId = userIdOf(req);
    if (!userId) return badRequest(reply, 'x-atlas-user ヘッダーが必要です');
    const ok = s.alerts.delete(userId, (req.params as { id: string }).id);
    return ok ? reply.code(204).send() : notFound(reply);
  });

  // ---- AI アシスタント ----
  app.post('/v1/assistant/chat', async (req, reply) => {
    const body = (req.body ?? {}) as { messages?: unknown };
    const messages = Array.isArray(body.messages) ? body.messages : null;
    if (!messages || messages.length === 0) return badRequest(reply, 'messages が必要です');
    const history: AssistantMessage[] = [];
    for (const m of messages) {
      const o = m as Record<string, unknown>;
      if ((o.role !== 'user' && o.role !== 'assistant') || typeof o.content !== 'string' || o.content.length > 4000) {
        return badRequest(reply, 'messages の形式が不正です');
      }
      history.push({ role: o.role, content: o.content });
    }
    if (history[history.length - 1]?.role !== 'user') return badRequest(reply, '最後のメッセージはユーザーの質問である必要があります');
    const key = userIdOf(req) ?? req.ip;
    if (!assistantLimit(key)) return reply.code(429).send({ error: '質問の回数が多すぎます。1 分ほど待ってから再度お試しください。' });
    try {
      return await s.assistant.chat(history);
    } catch (err) {
      req.log.error({ err }, 'assistant failed');
      return reply.code(502).send({ error: 'AI アシスタントの応答に失敗しました' });
    }
  });

  // ---- フロントエンド配信（ビルド済みの場合） ----
  const staticDir = config.staticDir ?? path.resolve(process.cwd(), '../web/dist');
  if (existsSync(path.join(staticDir, 'index.html'))) {
    await app.register(fastifyStatic, { root: staticDir });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/v1/')) return reply.sendFile('index.html');
      return notFound(reply);
    });
  }

  return app;
}
