import type {
  Alert,
  AlertCondition,
  AssistantMessage,
  AssistantResponse,
  Bar,
  BarInterval,
  DataSourcesInfo,
  EarningsEvent,
  EconomicEvent,
  Fundamentals,
  HeatmapNode,
  Instrument,
  InstrumentSource,
  MarketSentiment,
  NewsArticle,
  Quote,
  ScreenerCondition,
  ScreenerRow,
  WorldMarket,
} from '@atlas/shared';
import { currentEngine } from './backend';
import { API_BASE, apiUrl } from './base';
import { getUserId } from './user';

export { apiUrl };

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'DELETE';
  body?: unknown;
}

/** エラー応答の説明（{ error } か { message }） */
function reasonOf(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const { error, message } = data as { error?: unknown; message?: unknown };
  const text = error ?? message;
  return text == null ? null : String(text);
}

async function request<T>(path: string, { method = 'GET', body }: RequestOptions = {}): Promise<T> {
  // サーバーがない場所では、画面の中のエンジンが同じ API に答える
  const engine = await currentEngine();
  if (engine) {
    const res = await engine.request(method, path, body);
    if (res.status >= 400) throw new ApiError(reasonOf(res.body) ?? `HTTP ${res.status}`, res.status);
    return res.body as T;
  }

  const res = await fetch(apiUrl(path), {
    method,
    headers: { 'x-atlas-user': getUserId(), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (res.status === 401) {
    // パスワード制のサーバーでログインの期限が切れた。同じサーバーならログイン画面へ移る
    if (!API_BASE) location.assign('/login');
    throw new ApiError(API_BASE ? 'サーバーがパスワードで保護されています。サーバーの URL を直接開いてログインしてください' : 'ログインが必要です', 401);
  }
  if (!res.ok) throw new ApiError(reasonOf(data) ?? `HTTP ${res.status}`, res.status);
  return data as T;
}

const qs = (params: Record<string, string | number | undefined | null>) => {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v != null && v !== '') sp.set(k, String(v));
  const s = sp.toString();
  return s ? `?${s}` : '';
};

export interface NewsQuery {
  instrument?: string;
  region?: string;
  minImpact?: number;
  q?: string;
  before?: number;
  limit?: number;
}

export const api = {
  quotes: (ids?: string[]) => request<Quote[]>(`/v1/quotes${qs({ ids: ids?.join(',') })}`),
  bars: (id: string, interval: BarInterval, limit = 500) =>
    request<Bar[]>(`/v1/bars/${encodeURIComponent(id)}${qs({ interval, limit })}`),
  sources: () => request<DataSourcesInfo>('/v1/sources'),
  instrument: (id: string) =>
    request<{ instrument: Instrument; quote: Quote | null; source?: InstrumentSource; fundamentals: Fundamentals | null }>(
      `/v1/instruments/${encodeURIComponent(id)}`,
    ),
  news: (q: NewsQuery = {}) => request<NewsArticle[]>(`/v1/news${qs({ ...q })}`),
  article: (id: string) => request<NewsArticle>(`/v1/news/${encodeURIComponent(id)}`),
  economic: (from?: number, to?: number, country?: string) =>
    request<EconomicEvent[]>(`/v1/calendar/economic${qs({ from, to, country })}`),
  earnings: (from?: number, to?: number) => request<EarningsEvent[]>(`/v1/calendar/earnings${qs({ from, to })}`),
  heatmap: (region: 'US' | 'JP') => request<HeatmapNode>(`/v1/market/heatmap${qs({ region })}`),
  world: () => request<WorldMarket[]>('/v1/market/world'),
  sentiment: () => request<MarketSentiment>('/v1/market/sentiment'),
  screen: (body: { expression?: string; preset?: string; sort?: { field: keyof ScreenerRow; dir: 'asc' | 'desc' }; limit?: number }) =>
    request<{ conditions: ScreenerCondition[]; rows: ScreenerRow[] }>('/v1/screener/run', { method: 'POST', body }),
  alerts: () => request<Alert[]>('/v1/alerts'),
  createAlert: (condition: AlertCondition, opts: { repeat?: boolean; note?: string } = {}) =>
    request<Alert>('/v1/alerts', { method: 'POST', body: { condition, ...opts } }),
  deleteAlert: (id: string) => request<void>(`/v1/alerts/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  chat: (messages: AssistantMessage[]) =>
    request<AssistantResponse>('/v1/assistant/chat', { method: 'POST', body: { messages } }),
};
