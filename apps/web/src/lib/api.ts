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
import { getUserId } from './user';

/**
 * API サーバーの URL。フロントエンドとサーバーを別の場所に置く場合（例: フロントは Vercel）に
 * ビルド時の環境変数 VITE_ATLAS_API_URL で指定する。未設定なら同じオリジン。
 */
export const API_BASE = (import.meta.env.VITE_ATLAS_API_URL ?? '').trim().replace(/\/+$/, '');

/** サーバー内のパス（/v1/...）を API サーバーの URL に変換する。外部 URL はそのまま */
export const apiUrl = (path: string) => (path.startsWith('/v1/') ? `${API_BASE}${path}` : path);

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('x-atlas-user', getUserId());
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  const res = await fetch(apiUrl(path), { ...init, headers });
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
  if (!res.ok) {
    const msg =
      (data && typeof data === 'object' && ('error' in data || 'message' in data)
        ? String((data as { error?: unknown; message?: unknown }).error ?? (data as { message?: unknown }).message)
        : null) ?? `HTTP ${res.status}`;
    throw new ApiError(msg, res.status);
  }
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
  health: () => request<{ ok: boolean; demo: boolean; llm: boolean; connections: number; uptimeSec: number }>('/v1/health'),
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
    request<{ conditions: ScreenerCondition[]; rows: ScreenerRow[] }>('/v1/screener/run', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  alerts: () => request<Alert[]>('/v1/alerts'),
  createAlert: (condition: AlertCondition, opts: { repeat?: boolean; note?: string } = {}) =>
    request<Alert>('/v1/alerts', { method: 'POST', body: JSON.stringify({ condition, ...opts }) }),
  deleteAlert: (id: string) => request<void>(`/v1/alerts/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  chat: (messages: AssistantMessage[]) =>
    request<AssistantResponse>('/v1/assistant/chat', { method: 'POST', body: JSON.stringify({ messages }) }),
};
