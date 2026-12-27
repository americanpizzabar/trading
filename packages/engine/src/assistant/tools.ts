import { getInstrument, searchInstruments, type AssetClass, type InstrumentSource, type Region } from '@atlas/shared';
import type { CalendarService } from '../calendar/calendar';
import type { MarketAnalytics } from '../market/analytics';
import type { MarketDataSource } from '../market/simulator';
import type { NewsStore } from '../news/store';

// AI アシスタントが使うデータ取得ツール。
// 数値は必ずここから取得し、LLM に生成させない（仕様書 8.4 ハルシネーション対策）。

export interface ToolContext {
  market: MarketDataSource;
  news: NewsStore;
  calendar: CalendarService;
  analytics: MarketAnalytics;
  now: () => number;
  /** 銘柄の価格データの提供元（省略時はすべてシミュレーションとして扱う） */
  sourceOf?: (id: string) => InstrumentSource;
}

/** 値の出所。simulated は動作確認用の架空の値 */
export type DataKind = 'simulated' | 'realtime' | 'end_of_day';

function dataKind(ctx: ToolContext, id: string): DataKind {
  const kind = ctx.sourceOf?.(id).kind ?? 'sim';
  return kind === 'sim' ? 'simulated' : kind === 'eod' ? 'end_of_day' : 'realtime';
}

const MAJOR_INDICES = ['NKY', 'TPX', 'SPX', 'NDX', 'DJI', 'DAX', 'HSI', 'USDJPY', 'US10Y', 'BTCUSD', 'WTI', 'GOLD'];

const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

function fmtTime(ms: number): string {
  return new Date(ms).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function quoteSummary(ctx: ToolContext, id: string) {
  const inst = getInstrument(id);
  const q = ctx.market.getQuote(id);
  if (!inst || !q) return null;
  return {
    id,
    name: inst.nameJa,
    last: q.last,
    change: q.change,
    changePct: q.changePct,
    high: q.high,
    low: q.low,
    prevClose: q.prevClose,
    currency: inst.currency,
    data: dataKind(ctx, id),
    asOf: fmtTime(q.ts),
  };
}

export interface NewsSearch {
  query?: string;
  instrumentId?: string;
  hours?: number;
  limit?: number;
  minImpact?: number;
  /** 外部の AI に渡す場合は true（提供元の利用条件で渡せない記事を除く） */
  forAi?: boolean;
}

export function newsSummary(ctx: ToolContext, opts: NewsSearch) {
  const items = ctx.news.query({
    q: opts.query,
    instrumentId: opts.instrumentId,
    sinceMs: ctx.now() - (opts.hours ?? 24) * 3_600_000,
    minImpact: opts.minImpact,
    limit: opts.limit ?? 8,
    forAi: opts.forAi,
  });
  return items.map((a) => ({
    id: a.id,
    time: fmtTime(a.publishedAt),
    headline: a.headlineJa ?? a.headline,
    summary: a.summaryJa?.join(' ') ?? a.body.slice(0, 200),
    sentiment: a.sentiment,
    impact: a.impact,
    tickers: a.tickers,
    source: a.source,
    ...(a.demo ? { data: 'simulated' as const } : {}),
  }));
}

export function topMovers(ctx: ToolContext, opts: { region?: Region; assetClass?: AssetClass; direction: 'up' | 'down'; limit?: number }) {
  const rows = ctx.analytics
    .screenerRows()
    .filter((r) => (!opts.region || r.region === opts.region) && (!opts.assetClass || r.assetClass === opts.assetClass));
  rows.sort((a, b) => (opts.direction === 'up' ? b.changePct - a.changePct : a.changePct - b.changePct));
  return rows
    .slice(0, opts.limit ?? 5)
    .map((r) => ({ id: r.instrumentId, name: r.nameJa, last: r.last, changePct: r.changePct, sector: r.sector, data: dataKind(ctx, r.instrumentId) }));
}

export function economicCalendar(ctx: ToolContext, opts: { country?: string; daysBack?: number; daysAhead?: number; minImportance?: number }) {
  const now = ctx.now();
  return ctx.calendar
    .getEconomic(now - (opts.daysBack ?? 1) * 86_400_000, now + (opts.daysAhead ?? 2) * 86_400_000, opts.country)
    .filter((e) => e.importance >= (opts.minImportance ?? 2))
    .map((e) => ({ id: e.id, time: fmtTime(e.scheduledAt), country: e.country, name: e.name, importance: e.importance, forecast: e.forecast, previous: e.previous, actual: e.actual, unit: e.unit, data: 'simulated' as const }));
}

export function marketOverview(ctx: ToolContext) {
  return {
    indices: MAJOR_INDICES.map((id) => quoteSummary(ctx, id)).filter((x) => x != null),
    sentiment: ctx.analytics.sentiment(),
  };
}

// ---------------- LLM 向けツール定義 ----------------

export const TOOL_DEFS = [
  {
    name: 'get_quotes',
    description: '銘柄 ID のリストを受け取り、最新価格・前日比・高値・安値を返す。価格や騰落率に触れるときは必ずこのツールで取得すること。',
    input_schema: {
      type: 'object' as const,
      properties: { instrument_ids: { type: 'array', items: { type: 'string' }, description: '例: ["7203.T", "AAPL.US", "USDJPY", "NKY"]' } },
      required: ['instrument_ids'],
      additionalProperties: false,
    },
  },
  {
    name: 'search_instruments',
    description: '銘柄名・コード・キーワードから銘柄 ID を検索する。銘柄 ID が分からないときに使う。',
    input_schema: {
      type: 'object' as const,
      properties: { query: { type: 'string', description: '例: トヨタ, NVIDIA, ドル円' } },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'search_news',
    description:
      'ニュースと開示書類を検索する。結果の id を回答中で [n:ID] の形で引用すること。Bloomberg の記事は利用条件のため結果に含まれない（利用者は画面のニュース一覧で読める）。',
    input_schema: {
      type: 'object' as const,
      properties: {
        query: { type: 'string', description: 'キーワード（省略可）' },
        instrument_id: { type: 'string', description: '関連銘柄 ID で絞り込み（省略可）' },
        hours: { type: 'number', description: '何時間前までを対象にするか（既定 24）' },
        min_impact: { type: 'number', description: '最低インパクト 0〜100（省略可）' },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'top_movers',
    description: '値上がり・値下がり上位の銘柄を返す。',
    input_schema: {
      type: 'object' as const,
      properties: {
        direction: { type: 'string', enum: ['up', 'down'] },
        region: { type: 'string', enum: ['JP', 'US', 'EU', 'ASIA', 'AMERICAS', 'OCEANIA', 'GLOBAL'] },
        asset_class: { type: 'string', enum: ['equity', 'index', 'fx', 'crypto', 'commodity', 'rate'] },
        limit: { type: 'number' },
      },
      required: ['direction'],
      additionalProperties: false,
    },
  },
  {
    name: 'economic_calendar',
    description: '経済指標の予定と結果（予想・前回・結果）を返す。',
    input_schema: {
      type: 'object' as const,
      properties: {
        country: { type: 'string', description: 'US / JP / EU / CN / GB（省略可）' },
        days_back: { type: 'number' },
        days_ahead: { type: 'number' },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'market_overview',
    description: '主要指数・為替・金利・商品の現状と、市場センチメント指数を返す。',
    input_schema: { type: 'object' as const, properties: {}, required: [], additionalProperties: false },
  },
];

/** ツールを実行して JSON 文字列を返す。不正な入力はエラーとして投げる。 */
export function runTool(ctx: ToolContext, name: string, input: unknown): unknown {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  switch (name) {
    case 'get_quotes': {
      const ids = Array.isArray(o.instrument_ids) ? o.instrument_ids.filter((x): x is string => typeof x === 'string') : null;
      if (!ids) throw new Error('instrument_ids は文字列の配列です');
      return ids.slice(0, 20).map((id) => quoteSummary(ctx, id) ?? { id, error: '不明な銘柄 ID' });
    }
    case 'search_instruments': {
      const q = str(o.query);
      if (!q) throw new Error('query が必要です');
      return searchInstruments(q, 5).map((h) => ({ id: h.instrument.id, name: h.instrument.nameJa, nameEn: h.instrument.nameEn, assetClass: h.instrument.assetClass }));
    }
    case 'search_news':
      return newsSummary(ctx, { query: str(o.query), instrumentId: str(o.instrument_id), hours: num(o.hours), minImpact: num(o.min_impact), forAi: true });
    case 'top_movers': {
      const direction = o.direction === 'down' ? 'down' : o.direction === 'up' ? 'up' : null;
      if (!direction) throw new Error('direction は up / down です');
      return topMovers(ctx, { direction, region: str(o.region) as Region | undefined, assetClass: str(o.asset_class) as AssetClass | undefined, limit: num(o.limit) });
    }
    case 'economic_calendar':
      return economicCalendar(ctx, { country: str(o.country), daysBack: num(o.days_back), daysAhead: num(o.days_ahead) });
    case 'market_overview':
      return marketOverview(ctx);
    default:
      throw new Error(`不明なツール: ${name}`);
  }
}
