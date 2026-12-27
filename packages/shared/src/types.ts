// ドメイン型定義（仕様書 10 章「データモデル」に対応）

export type AssetClass = 'equity' | 'index' | 'fx' | 'crypto' | 'commodity' | 'rate';
export type Region = 'JP' | 'US' | 'EU' | 'ASIA' | 'AMERICAS' | 'OCEANIA' | 'GLOBAL';

/** 取引所の立会時間（現地時刻、HH:MM）。休憩がある場合は複数セッション。 */
export interface TradingSession {
  timeZone: string;
  sessions: Array<[open: string, close: string]>;
}

export interface Instrument {
  /** 一意な ID。例: 7203.T / AAPL.US / USDJPY / NKY */
  id: string;
  symbol: string;
  exchange: string;
  nameJa: string;
  nameEn: string;
  assetClass: AssetClass;
  currency: string;
  /** ISO 3166-1 alpha-2 */
  country: string;
  region: Region;
  sector?: string;
  /** シミュレーション初期価格 */
  basePrice: number;
  /** 年率ボラティリティ（シミュレーション用） */
  volatility: number;
  decimals: number;
  /** 時価総額（十億米ドル換算） */
  marketCapUsdBn?: number;
  per?: number | null;
  pbr?: number | null;
  dividendYield?: number | null;
  /** ニュースの銘柄タグ付けに使う別名・キーワード */
  aliases?: string[];
  /** 世界地図表示用（指数のみ） */
  geo?: { lat: number; lon: number; isoNumeric: string };
  hours?: TradingSession;
}

export interface Quote {
  id: string;
  seq: number;
  ts: number;
  last: number;
  bid: number;
  ask: number;
  open: number;
  high: number;
  low: number;
  prevClose: number;
  change: number;
  changePct: number;
  volume: number;
}

export type BarInterval = '1m' | '5m' | '15m' | '1h' | '1d' | '1w';

export const BAR_INTERVAL_SECONDS: Record<BarInterval, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '1d': 86400,
  '1w': 604800,
};

export interface Bar {
  /** バー開始時刻（UNIX 秒, UTC） */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

// ---------- データソース（実データ / シミュレーション） ----------

export type DataProviderId = 'sim' | 'coinbase' | 'jquants' | 'fred' | 'edinet' | 'bloomberg';

/** 価格データの種類: sim = シミュレーション, realtime = リアルタイム, eod = 日次（終値ベース・遅延あり） */
export type QuoteSourceKind = 'sim' | 'realtime' | 'eod';

export interface InstrumentSource {
  provider: DataProviderId;
  kind: QuoteSourceKind;
  /** 日足のみ提供（分足なし） */
  dailyOnly: boolean;
  /** 終値のみ（始値・高値・安値・出来高なし） */
  closeOnly: boolean;
  /** 提供元での識別子（系列 ID・銘柄コードなど） */
  ref?: string;
  /** 利用条件などの注記（例: 個人利用に限る） */
  note?: string;
}

export type ProviderState = 'disabled' | 'starting' | 'ok' | 'degraded' | 'error';

export interface ProviderStatus {
  id: DataProviderId;
  name: string;
  description: string;
  state: ProviderState;
  /** 状態の補足（エラー内容など） */
  message: string | null;
  lastUpdate: number | null;
  /** 実データで配信中の銘柄 ID */
  instruments: string[];
  /** 画面に表示が必要な出典・注記 */
  attribution: string | null;
  termsUrl: string | null;
}

/** サーバーを使える人の範囲（loopback: このパソコンだけ / password: パスワードが必要 / public: 誰でも） */
export type AccessMode = 'loopback' | 'password' | 'public';

export interface DataSourcesInfo {
  /** 実データの提供元が 1 つでも有効か */
  realData: boolean;
  /** シミュレーションで生成した記事を流しているか */
  demoNews?: boolean;
  access?: AccessMode;
  providers: ProviderStatus[];
  /** シミュレーション以外の銘柄の提供元（記載のない銘柄はシミュレーション） */
  instruments: Record<string, InstrumentSource>;
}

/**
 * 中継サーバーの状態。中継サーバーは実データを取りに行くだけで、価格などの計算はブラウザーの中で行う
 * （接続を開いたままにできない無料のホスティング向け。例: Vercel）
 */
export interface RelayInfo {
  /** password: ログインした人だけが実データを使える / public: パスワードが未設定で、実データは使えない */
  access: 'password' | 'public';
  signedIn: boolean;
  /** 設定の誤り。直すまで実データは使えない */
  problem: string | null;
  /** 使える実データ（ログイン済みのときだけ） */
  realData: RelayRealData | null;
}

export interface RelayRealData {
  /** Bloomberg の RSS の分野。空なら使わない */
  bloombergFeeds: string[];
  coinbase: boolean;
  fred: boolean;
  fredPersonalSeries: boolean;
  jquants: boolean;
  jquantsPerMinute: number;
  edinet: boolean;
  /** 本物のニュースに架空の記事を混ぜるか */
  demoNews: boolean;
}

/** GET /v1/health */
export interface HealthInfo {
  ok: boolean;
  demo?: boolean;
  llm?: boolean;
  connections?: number;
  uptimeSec?: number;
  /** 中継サーバーの場合だけ */
  relay?: RelayInfo;
}

export type NewsUrgency = 'FLASH' | 'BREAKING' | 'NORMAL';

export interface NewsArticle {
  id: string;
  source: string;
  publishedAt: number;
  receivedAt: number;
  language: 'ja' | 'en';
  headline: string;
  body: string;
  url?: string | null;
  urgency: NewsUrgency;
  topics: string[];
  regions: Region[];
  /** 関連銘柄 ID（AI/ヒューリスティックで付与） */
  tickers: string[];
  /** -1.0〜+1.0 */
  sentiment: number | null;
  /** 0〜100 */
  impact: number | null;
  headlineJa: string | null;
  summaryJa: string[] | null;
  enrichedBy: 'heuristic' | 'llm' | null;
  /** シミュレーション生成記事かどうか */
  demo: boolean;
  /** 記事と一緒に表示する著作権表示（提供元の指定どおりの文言） */
  rights?: string | null;
  /** true = 提供元の利用条件により、外部の AI（Claude）に渡さない記事 */
  noAi?: boolean;
}

export interface EconomicEvent {
  id: string;
  country: string;
  name: string;
  importance: 1 | 2 | 3;
  scheduledAt: number;
  unit: string;
  forecast: number | null;
  previous: number | null;
  actual: number | null;
}

export interface EarningsEvent {
  id: string;
  instrumentId: string;
  scheduledAt: number;
  fiscalPeriod: string;
  epsEstimate: number;
  epsActual: number | null;
  revenueEstimate: number;
  revenueActual: number | null;
  surprisePct: number | null;
}

export interface FinancialYear {
  year: number;
  revenue: number;
  operatingIncome: number;
  netIncome: number;
}

export interface Fundamentals {
  instrumentId: string;
  currency: string;
  marketCap: number;
  per: number | null;
  pbr: number | null;
  dividendYield: number | null;
  roe: number | null;
  eps: number | null;
  week52High: number;
  week52Low: number;
  financials: FinancialYear[];
}

// ---------- アラート ----------

export type AlertCondition =
  | { kind: 'price'; instrumentId: string; op: 'above' | 'below'; value: number }
  | { kind: 'changePct'; instrumentId: string; op: 'above' | 'below'; value: number }
  | { kind: 'news'; instrumentId?: string; keyword?: string; minImpact?: number };

export interface Alert {
  id: string;
  userId: string;
  condition: AlertCondition;
  createdAt: number;
  status: 'active' | 'triggered';
  triggeredAt: number | null;
  /** true の場合、発火後も有効のまま（再アーム） */
  repeat: boolean;
  note?: string;
}

export interface AlertTrigger {
  alertId: string;
  message: string;
  ts: number;
  instrumentId?: string;
  articleId?: string;
}

// ---------- マーケット概況 ----------

export interface HeatmapNode {
  name: string;
  value: number;
  changePct?: number;
  instrumentId?: string;
  children?: HeatmapNode[];
}

export interface WorldMarket {
  instrumentId: string;
  nameJa: string;
  country: string;
  isoNumeric: string;
  lat: number;
  lon: number;
  last: number;
  changePct: number;
  isOpen: boolean;
}

export interface MarketSentiment {
  /** 0（極度の恐怖）〜100（極度の強欲） */
  score: number;
  label: string;
  components: Array<{ name: string; score: number }>;
}

// ---------- スクリーナー ----------

export type ScreenerField =
  | 'per'
  | 'pbr'
  | 'dividendYield'
  | 'marketCapUsdBn'
  | 'changePct'
  | 'rsi14'
  | 'volumeRatio'
  | 'newsSentiment'
  | 'distFrom52wHigh'
  | 'region'
  | 'sector'
  | 'assetClass';

export type ScreenerOp = '<' | '<=' | '>' | '>=' | '=' | '!=';

export interface ScreenerCondition {
  field: ScreenerField;
  op: ScreenerOp;
  value: number | string;
}

export interface ScreenerRow {
  instrumentId: string;
  symbol: string;
  nameJa: string;
  region: Region;
  sector: string | null;
  assetClass: AssetClass;
  last: number;
  changePct: number;
  per: number | null;
  pbr: number | null;
  dividendYield: number | null;
  marketCapUsdBn: number | null;
  rsi14: number | null;
  volumeRatio: number | null;
  newsSentiment: number | null;
  distFrom52wHigh: number | null;
}

// ---------- AI アシスタント ----------

export interface AssistantMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AssistantCitation {
  kind: 'news' | 'quote' | 'calendar';
  id: string;
  label: string;
}

export interface AssistantResponse {
  answer: string;
  citations: AssistantCitation[];
  engine: 'llm' | 'rule';
}

// ---------- WebSocket プロトコル（仕様書 11.2） ----------

export type ClientMessage =
  | { op: 'hello'; userId: string }
  | { op: 'subscribe'; channels: string[] }
  | { op: 'unsubscribe'; channels: string[] }
  | { op: 'ping'; t: number };

export type ServerMessage =
  | { type: 'welcome'; serverTime: number; demo: boolean; llm: boolean }
  | { type: 'quotes'; data: Quote[] }
  | { type: 'news'; event: 'new' | 'enrich'; article: NewsArticle }
  | { type: 'calendar'; event: EconomicEvent }
  | { type: 'earnings'; event: EarningsEvent }
  | { type: 'alert'; trigger: AlertTrigger }
  | { type: 'sources'; info: DataSourcesInfo }
  | { type: 'pong'; t: number }
  | { type: 'error'; message: string };

/** WebSocket チャネル名 */
export const Channels = {
  quote: (id: string) => `quote:${id}`,
  news: 'news',
  calendar: 'calendar',
  /** データの提供元の状態（実データとシミュレーションの切り替わりなど） */
  sources: 'sources',
} as const;
