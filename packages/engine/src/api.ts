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
  type Region,
  type ScreenerCondition,
  type ScreenerRow,
} from '@atlas/shared';
import { AlertValidationError, validateCondition } from './alerts/engine';
import type { Engine } from './engine';

// 画面が使う API（/v1/...）の中身。サーバーでは Fastify に登録し、ブラウザーの中では createApiRouter で直接呼ぶ

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'ApiError';
  }
}

export interface ApiRequest {
  params: Record<string, string>;
  query: Record<string, string | undefined>;
  body: unknown;
  /** 端末ごとの利用者 ID（アラートの持ち主） */
  userId: string | null;
  /** 回数制限の単位（利用者 ID か接続元） */
  client: string;
}

export interface ApiRoute {
  method: 'GET' | 'POST' | 'DELETE';
  /** 例: /v1/bars/:id */
  path: string;
  /** 成功時のステータス。省略時は 200（戻り値がなければ 204） */
  status?: number;
  handler: (req: ApiRequest) => unknown;
}

const badRequest = (message: string) => new ApiError(400, message);
const notFound = (message = 'not found') => new ApiError(404, message);

const optNum = (v: unknown): number | undefined => {
  if (v === undefined || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

const userOf = (req: ApiRequest): string => {
  if (!req.userId) throw badRequest('x-atlas-user ヘッダーが必要です');
  return req.userId;
};

/** 簡易レート制限（利用者ごと・1 分あたり） */
function rateLimiter(perMinute: number) {
  const hits = new Map<string, number[]>();
  return (key: string): boolean => {
    const now = Date.now();
    const arr = (hits.get(key) ?? []).filter((t) => now - t < 60_000);
    const ok = arr.length < perMinute;
    if (ok) arr.push(now);
    hits.set(key, arr);
    return ok;
  };
}

export function apiRoutes(e: Engine): ApiRoute[] {
  const assistantLimit = rateLimiter(10);
  return [
    // ---- データソース（実データ / シミュレーション） ----
    { method: 'GET', path: '/v1/sources', handler: () => e.sources() },

    // ---- 銘柄・価格 ----
    { method: 'GET', path: '/v1/instruments', handler: () => INSTRUMENTS },
    {
      method: 'GET',
      path: '/v1/instruments/search',
      handler: ({ query }) => searchInstruments(query.q ?? '', Math.min(optNum(query.limit) ?? 10, 50)).map((h) => h.instrument),
    },
    {
      method: 'GET',
      path: '/v1/instruments/:id',
      handler: ({ params }) => {
        const id = params.id ?? '';
        const instrument = getInstrument(id);
        if (!instrument) throw notFound(`unknown instrument: ${id}`);
        return { instrument, quote: e.market.getQuote(id) ?? null, source: e.market.sourceOf(id), fundamentals: e.analytics.fundamentals(id) };
      },
    },
    {
      method: 'GET',
      path: '/v1/quotes',
      handler: ({ query }) => {
        if (!query.ids) return e.market.getAllQuotes();
        return query.ids
          .split(',')
          .map((id) => e.market.getQuote(id.trim()))
          .filter((q) => q != null);
      },
    },
    {
      method: 'GET',
      path: '/v1/bars/:id',
      handler: ({ params, query }) => {
        const id = params.id ?? '';
        const interval = (query.interval ?? '1d') as BarInterval;
        if (!Object.hasOwn(BAR_INTERVAL_SECONDS, interval)) throw badRequest(`invalid interval: ${interval}`);
        if (!getInstrument(id)) throw notFound(`unknown instrument: ${id}`);
        const limit = Math.max(1, Math.min(optNum(query.limit) ?? 500, 5000));
        return e.market.getBars(id, interval, limit);
      },
    },

    // ---- ニュース ----
    {
      method: 'GET',
      path: '/v1/news',
      handler: ({ query }) =>
        e.newsStore.query({
          instrumentId: query.instrument || undefined,
          region: (query.region || undefined) as Region | undefined,
          minImpact: optNum(query.minImpact),
          q: query.q || undefined,
          before: optNum(query.before),
          limit: optNum(query.limit) ?? 100,
        }),
    },
    {
      method: 'GET',
      path: '/v1/news/:id',
      handler: ({ params }) => {
        const article = e.newsStore.get(params.id ?? '');
        if (!article) throw notFound();
        return article;
      },
    },

    // ---- カレンダー ----
    { method: 'GET', path: '/v1/calendar/economic', handler: ({ query }) => e.calendar.getEconomic(optNum(query.from), optNum(query.to), query.country || undefined) },
    { method: 'GET', path: '/v1/calendar/earnings', handler: ({ query }) => e.calendar.getEarnings(optNum(query.from), optNum(query.to)) },

    // ---- マーケット概況 ----
    {
      method: 'GET',
      path: '/v1/market/heatmap',
      handler: ({ query }) => {
        const region = (query.region ?? 'US').toUpperCase();
        if (region !== 'US' && region !== 'JP') throw badRequest('region は US または JP です');
        return e.analytics.heatmap(region);
      },
    },
    { method: 'GET', path: '/v1/market/world', handler: () => e.analytics.world() },
    { method: 'GET', path: '/v1/market/sentiment', handler: () => e.analytics.sentiment() },

    // ---- スクリーナー ----
    { method: 'GET', path: '/v1/screener/presets', handler: () => SCREENER_PRESETS },
    {
      method: 'POST',
      path: '/v1/screener/run',
      handler: (req) => {
        const body = (req.body ?? {}) as { expression?: string; preset?: string; sort?: { field: keyof ScreenerRow; dir: 'asc' | 'desc' }; limit?: number };
        let conditions: ScreenerCondition[];
        let sort = body.sort;
        try {
          if (body.preset) {
            const preset = SCREENER_PRESETS.find((p) => p.id === body.preset);
            if (!preset) throw badRequest(`unknown preset: ${body.preset}`);
            conditions = parseScreenerExpression(preset.expression);
            sort ??= preset.sort;
          } else {
            conditions = parseScreenerExpression(body.expression ?? '');
          }
        } catch (err) {
          if (err instanceof ScreenerParseError) throw badRequest(err.message);
          throw err;
        }
        return { conditions, rows: e.analytics.screen(conditions, sort ?? { field: 'changePct', dir: 'desc' }, Math.min(body.limit ?? 100, 200)) };
      },
    },

    // ---- アラート ----
    { method: 'GET', path: '/v1/alerts', handler: (req) => e.alerts.list(userOf(req)) },
    {
      method: 'POST',
      path: '/v1/alerts',
      status: 201,
      handler: (req) => {
        const userId = userOf(req);
        const body = (req.body ?? {}) as { condition?: unknown; repeat?: unknown; note?: unknown };
        try {
          const condition = validateCondition(body.condition);
          const alert = e.alerts.create(userId, condition, {
            repeat: typeof body.repeat === 'boolean' ? body.repeat : undefined,
            note: typeof body.note === 'string' ? body.note.slice(0, 200) : undefined,
          });
          // 作成時点で条件を満たしているかを即評価
          if (condition.kind !== 'news') {
            const q = e.market.getQuote(condition.instrumentId);
            if (q) e.alerts.onQuotes([q]);
          }
          return alert;
        } catch (err) {
          if (err instanceof AlertValidationError) throw badRequest(err.message);
          throw err;
        }
      },
    },
    {
      method: 'DELETE',
      path: '/v1/alerts/:id',
      status: 204,
      handler: (req) => {
        if (!e.alerts.delete(userOf(req), req.params.id ?? '')) throw notFound();
      },
    },

    // ---- AI アシスタント ----
    {
      method: 'POST',
      path: '/v1/assistant/chat',
      handler: async (req) => {
        const body = (req.body ?? {}) as { messages?: unknown };
        const messages = Array.isArray(body.messages) ? body.messages : null;
        if (!messages || messages.length === 0) throw badRequest('messages が必要です');
        const history: AssistantMessage[] = [];
        for (const m of messages) {
          const o = (m ?? {}) as Record<string, unknown>;
          if ((o.role !== 'user' && o.role !== 'assistant') || typeof o.content !== 'string' || o.content.length > 4000) throw badRequest('messages の形式が不正です');
          history.push({ role: o.role, content: o.content });
        }
        if (history[history.length - 1]?.role !== 'user') throw badRequest('最後のメッセージはユーザーの質問である必要があります');
        if (!assistantLimit(req.client)) throw new ApiError(429, '質問の回数が多すぎます。1 分ほど待ってから再度お試しください。');
        try {
          return await e.assistant.chat(history);
        } catch (err) {
          throw new ApiError(502, 'AI アシスタントの応答に失敗しました', { cause: err });
        }
      },
    },
  ];
}

export interface ApiResult {
  status: number;
  body: unknown;
}

function matchPath(pattern: string[], actual: string[]): Record<string, string> | null {
  if (pattern.length !== actual.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < pattern.length; i++) {
    const p = pattern[i] as string;
    const a = actual[i] as string;
    if (!p.startsWith(':')) {
      if (p !== a) return null;
      continue;
    }
    try {
      params[p.slice(1)] = decodeURIComponent(a);
    } catch {
      return null;
    }
  }
  return params;
}

/** HTTP サーバーを通さずに API を呼ぶ（ブラウザーの中で動かすとき用） */
export function createApiRouter(routes: ApiRoute[]): (method: string, url: string, init?: { body?: unknown; userId?: string | null }) => Promise<ApiResult> {
  const table = routes.map((r) => ({ route: r, pattern: r.path.split('/') }));
  return async (method, url, init = {}) => {
    const u = new URL(url, 'http://engine.invalid');
    const actual = u.pathname.split('/');
    for (const { route, pattern } of table) {
      if (route.method !== method) continue;
      const params = matchPath(pattern, actual);
      if (!params) continue;
      const userId = init.userId ?? null;
      try {
        const body = await route.handler({ params, query: Object.fromEntries(u.searchParams), body: init.body, userId, client: userId ?? 'local' });
        return { status: route.status ?? (body === undefined ? 204 : 200), body: body ?? null };
      } catch (err) {
        if (err instanceof ApiError) return { status: err.status, body: { error: err.message } };
        throw err;
      }
    }
    return { status: 404, body: { error: 'not found' } };
  };
}
