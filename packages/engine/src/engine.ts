import { INSTRUMENTS, type AccessMode, type AssistantMessage, type AssistantResponse, type DataSourcesInfo, type Quote, type ServerMessage } from '@atlas/shared';
import { AlertEngine } from './alerts/engine';
import { answerByRules } from './assistant/rules';
import type { ToolContext } from './assistant/tools';
import { CalendarService } from './calendar/calendar';
import { Rng } from './lib/rng';
import { MarketAnalytics } from './market/analytics';
import { HybridMarketData } from './market/hybrid';
import { MarketSimulator } from './market/simulator';
import { HeuristicEnricher } from './news/enrich';
import { DemoNewsGenerator } from './news/generator';
import { NewsService, type LlmEnricher, type NewsEvent } from './news/service';
import { NewsStore } from './news/store';
import type { MarketProvider, ProviderBase } from './providers/base';
import type { BloombergProvider } from './providers/bloomberg';
import type { EdinetProvider } from './providers/edinet';
import { buildProviders, type NewsSink, type ProviderDeps } from './providers/index';
import type { EngineSettings } from './settings';

// 価格・ニュース・カレンダー・アラートなどをまとめた計算部分。
// サーバー（全員に WebSocket で配信）と、ブラウザーの中（サーバーがないとき・中継サーバーだけのとき）の両方で動く。

/** 画面への配信先 */
export interface EngineOutput {
  publishQuotes(quotes: Quote[]): void;
  broadcast(channel: string, msg: ServerMessage): void;
  sendToUser(userId: string, msg: ServerMessage): void;
}

export interface AssistantLike {
  chat(history: AssistantMessage[]): Promise<AssistantResponse>;
}

export interface EngineDeps extends Pick<ProviderDeps, 'fetch' | 'hasViewers' | 'openSocket' | 'baseUrls' | 'dailyCache' | 'backoff'> {
  output: EngineOutput;
  access: AccessMode;
  now?: () => number;
  /** 価格データの提供元を差し替える（テスト用） */
  marketProviders?: MarketProvider[];
  llm?: LlmEnricher | null;
  /** AI アシスタント（省略時はルールベース） */
  assistant?: (ctx: ToolContext, heuristic: HeuristicEnricher) => AssistantLike;
}

export interface Engine {
  /** 実データとシミュレーションを銘柄ごとに切り替えるマーケットデータ */
  market: HybridMarketData;
  bloomberg: BloombergProvider | null;
  edinet: EdinetProvider | null;
  newsStore: NewsStore;
  news: NewsService;
  calendar: CalendarService;
  analytics: MarketAnalytics;
  alerts: AlertEngine;
  assistant: AssistantLike;
  demoNews: boolean;
  /** データの出所と提供元の状態 */
  sources: () => DataSourcesInfo;
  startedAt: number;
}

export function createEngine(settings: EngineSettings, deps: EngineDeps): Engine {
  const now = deps.now ?? Date.now;
  const { output } = deps;
  const rng = new Rng(settings.seed);
  const sim = new MarketSimulator(INSTRUMENTS, {
    seed: settings.seed,
    speed: settings.simSpeed,
    respectMarketHours: settings.respectMarketHours,
    now,
  });
  const newsStore = new NewsStore();
  const heuristic = new HeuristicEnricher(INSTRUMENTS);
  // NewsService は価格データを必要とするため後で作る。提供元が動き出すのは startEngine のあと
  const sink: NewsSink = {
    tag: (a) => heuristic.enrich(a),
    publish: (a, o) => news.publishExternal(a, o),
    replace: (a) => news.replaceExternal(a),
    remove: (id) => newsStore.remove(id),
  };
  const real = buildProviders(settings.realData, {
    news: sink,
    ...(deps.hasViewers ? { hasViewers: deps.hasViewers } : {}),
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
    ...(deps.openSocket ? { openSocket: deps.openSocket } : {}),
    ...(deps.baseUrls ? { baseUrls: deps.baseUrls } : {}),
    ...(deps.dailyCache ? { dailyCache: deps.dailyCache } : {}),
    ...(deps.backoff ? { backoff: deps.backoff } : {}),
  });
  const marketProviders = deps.marketProviders ?? real.market;
  const statusOnly: ProviderBase[] = deps.marketProviders ? real.statusOnly.filter((p) => p.id === 'edinet' || p.id === 'bloomberg') : real.statusOnly;
  const market = new HybridMarketData(sim, marketProviders, statusOnly, now);
  const generator = new DemoNewsGenerator(new Rng(settings.seed + 1), INSTRUMENTS, now);
  const news = new NewsService({
    store: newsStore,
    heuristic,
    llm: deps.llm ?? null,
    generator,
    market,
    rng: new Rng(settings.seed + 2),
    intervalMs: settings.newsIntervalMs,
  });
  if (settings.demoNews) news.seedHistory(40, 12, now());
  const calendar = new CalendarService({
    rng: new Rng(settings.seed + 3),
    instruments: INSTRUMENTS,
    generator,
    // デモ記事を流さないときは、架空の指標・決算の発表も記事にしない（シミュレーションの価格だけを動かす）
    publish: (n) => (settings.demoNews ? void news.publish(n) : news.applyEffects(n.effects)),
    now,
  });
  const analytics = new MarketAnalytics(market, newsStore, now);
  const alerts = new AlertEngine(now);
  const ctx: ToolContext = { market, news: newsStore, calendar, analytics, now, sourceOf: (id) => market.sourceOf(id) };
  const assistant = deps.assistant?.(ctx, heuristic) ?? {
    chat: async (history: AssistantMessage[]) => answerByRules(ctx, heuristic, history[history.length - 1]?.content ?? ''),
  };

  const sources = (): DataSourcesInfo => ({ ...market.dataSources(), demoNews: settings.demoNews, access: deps.access });

  // イベント配線
  market.on('quotes', (qs: Quote[]) => {
    output.publishQuotes(qs);
    alerts.onQuotes(qs);
  });
  // 価格の送信はまとめて遅らせるため、出所の変更が必ず先に届く（シミュレーションの価格を実データと表示しない）
  market.on('sources', () => output.broadcast('sources', { type: 'sources', info: sources() }));
  news.on('news', (ev: NewsEvent) => {
    output.broadcast('news', { type: 'news', event: ev.event, article: ev.article });
    if (ev.event === 'new') alerts.onNews(ev.article);
  });
  calendar.on('economic', (event) => output.broadcast('calendar', { type: 'calendar', event }));
  calendar.on('earnings', (event) => output.broadcast('calendar', { type: 'earnings', event }));
  alerts.on('fire', (f) => output.sendToUser(f.userId, { type: 'alert', trigger: f.trigger }));

  return { market, bloomberg: real.bloomberg, edinet: real.edinet, newsStore, news, calendar, analytics, alerts, assistant, demoNews: settings.demoNews, sources, startedAt: now() };
}

export function startEngine(e: Engine): void {
  e.market.start();
  e.bloomberg?.start();
  e.edinet?.start();
  if (e.demoNews) e.news.start();
  e.calendar.start();
}

export function stopEngine(e: Engine): void {
  e.market.stop();
  e.bloomberg?.stop();
  e.edinet?.stop();
  e.news.stop();
  e.calendar.stop();
}
