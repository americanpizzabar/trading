import type { Bar, BarInterval, Instrument, InstrumentSource, Quote } from '@atlas/shared';
import { background, type Timer } from '../lib/timers';
import { MarketProvider } from './base';
import { buildQuote, IntervalBars } from './barstore';
import { errorMessage, getJson, HttpError, RequestQueue, type FetchFn } from './http';

// Coinbase Exchange の公開マーケットデータ（認証不要）
// REST: https://api.exchange.coinbase.com  /products/{id}/candles, /stats, /ticker
// WebSocket: wss://ws-feed.exchange.coinbase.com  ticker チャネル

export const COINBASE_PRODUCTS: Record<string, string> = {
  BTCUSD: 'BTC-USD',
  ETHUSD: 'ETH-USD',
  SOLUSD: 'SOL-USD',
  XRPUSD: 'XRP-USD',
};

const GRANULARITY: Array<[BarInterval, number]> = [
  ['1m', 60],
  ['5m', 300],
  ['15m', 900],
  ['1h', 3600],
  ['1d', 86400],
];

/** [time, low, high, open, close, volume]（新しい順） */
type Candle = [number, number, number, number, number, number];

interface Stats {
  open: string;
  high: string;
  low: string;
  last: string;
  volume: string;
}

interface RestTicker {
  price: string;
  bid: string;
  ask: string;
  volume: string;
  size: string;
  time: string;
}

interface WsTicker {
  type: 'ticker';
  product_id: string;
  price: string;
  open_24h: string;
  volume_24h: string;
  low_24h: string;
  high_24h: string;
  best_bid: string;
  best_ask: string;
  time: string;
  last_size?: string;
}

interface ProductState {
  inst: Instrument;
  product: string;
  bars: IntervalBars;
  quote: Quote | null;
  open24: number | null;
  high24: number | null;
  low24: number | null;
  volume24: number;
}

/** WebSocket のうち、ここで使う部分（ブラウザーの WebSocket と Node.js の ws の両方に合う） */
export interface SocketLike {
  addEventListener(type: 'open' | 'close' | 'error', fn: () => void): void;
  addEventListener(type: 'message', fn: (ev: { data: unknown }) => void): void;
  send(data: string): void;
  close(): void;
}

export interface CoinbaseOptions {
  fetch?: FetchFn;
  restBase?: string;
  wsUrl?: string;
  /** WebSocket 未接続時の REST ポーリング間隔 */
  pollMs?: number;
  /** 1 分足の再同期間隔 */
  resyncMs?: number;
  now?: () => number;
  /** WebSocket の開き方（省略時は標準の WebSocket） */
  openSocket?: (url: string) => SocketLike;
  /** REST のリクエスト間隔（公開 API の上限は 1 秒あたり 10 回程度） */
  minIntervalMs?: number;
}

const num = (v: string | undefined): number | null => {
  if (v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export class CoinbaseProvider extends MarketProvider {
  readonly id = 'coinbase' as const;
  readonly name = 'Coinbase Exchange';
  readonly description = '暗号資産（リアルタイム）';
  override readonly termsUrl = 'https://www.coinbase.com/legal/user_agreement';

  private readonly states = new Map<string, ProductState>();
  private readonly byProduct = new Map<string, ProductState>();
  private readonly sources = new Map<string, InstrumentSource>();
  private readonly fetchFn: FetchFn;
  private readonly restBase: string;
  private readonly wsUrl: string;
  private readonly pollMs: number;
  private readonly resyncMs: number;
  private readonly now: () => number;
  private readonly openSocket: (url: string) => SocketLike;
  private readonly queue: RequestQueue;

  private ws: SocketLike | null = null;
  private wsLive = false;
  private wsRetry = 0;
  private stopped = true;
  private timers: Timer[] = [];
  private wsTimer: Timer | null = null;
  private pending = new Map<string, Quote>();
  private flushTimer: Timer | null = null;

  constructor(instruments: Instrument[], opts: CoinbaseOptions = {}) {
    super();
    this.fetchFn = opts.fetch ?? ((u, i) => fetch(u, i));
    this.restBase = opts.restBase ?? 'https://api.exchange.coinbase.com';
    this.wsUrl = opts.wsUrl ?? 'wss://ws-feed.exchange.coinbase.com';
    this.pollMs = opts.pollMs ?? 5_000;
    this.resyncMs = opts.resyncMs ?? 10 * 60_000;
    this.now = opts.now ?? Date.now;
    this.openSocket = opts.openSocket ?? ((url) => new WebSocket(url) as SocketLike);
    this.queue = new RequestQueue(opts.minIntervalMs ?? 120);
    for (const inst of instruments) {
      const product = COINBASE_PRODUCTS[inst.id];
      if (!product) continue;
      const st: ProductState = { inst, product, bars: new IntervalBars(), quote: null, open24: null, high24: null, low24: null, volume24: 0 };
      this.states.set(inst.id, st);
      this.byProduct.set(product, st);
      this.sources.set(inst.id, { provider: 'coinbase', kind: 'realtime', dailyOnly: false, closeOnly: false, ref: product });
    }
  }

  candidates(): ReadonlyMap<string, InstrumentSource> {
    return this.sources;
  }

  isReady(id: string): boolean {
    return this.states.get(id)?.quote != null;
  }

  getQuote(id: string): Quote | undefined {
    return this.states.get(id)?.quote ?? undefined;
  }

  getBars(id: string, interval: BarInterval, limit: number): Bar[] {
    return this.states.get(id)?.bars.get(interval, limit) ?? [];
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.setState('starting', '初回データを取得中');
    void this.bootstrap();
    this.timers.push(setInterval(() => void this.pollIfNeeded(), this.pollMs));
    this.timers.push(setInterval(() => void this.resync(), this.resyncMs));
    for (const t of this.timers) background(t);
  }

  stop(): void {
    this.stopped = true;
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    if (this.wsTimer) clearTimeout(this.wsTimer);
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.wsTimer = null;
    this.flushTimer = null;
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    this.wsLive = false;
  }

  // ---------------------------------------------------------------
  // REST
  // ---------------------------------------------------------------

  private get<T>(path: string): Promise<T> {
    return this.queue.run(() => getJson<T>(this.fetchFn, `${this.restBase}${path}`));
  }

  /** 初回: 各時間軸の足と 24 時間統計を取得してから WebSocket に接続する */
  async bootstrap(): Promise<void> {
    const failed: string[] = [];
    for (const st of this.states.values()) {
      try {
        for (const [interval, g] of GRANULARITY) {
          const candles = await this.get<Candle[]>(`/products/${st.product}/candles?granularity=${g}`);
          st.bars.set(interval, candles.map(toBar));
        }
        const stats = await this.get<Stats>(`/products/${st.product}/stats`);
        this.applyStats(st, stats);
      } catch (err) {
        if (err instanceof HttpError && err.status === 404) this.release([st.inst.id], `${st.product} は Coinbase で取り扱いがありません`);
        else failed.push(`${st.product}: ${errorMessage(err)}`);
      }
      if (this.stopped) return;
    }
    if (this.liveInstruments().length === 0) {
      this.setState('error', failed[0] ? `取得に失敗しました（${failed[0]}）` : '取り扱いのある銘柄がありません');
      if (failed.length > 0) {
        // しばらく待ってやり直す
        const t = setTimeout(() => void this.bootstrap(), 30_000);
        background(t);
        this.timers.push(t);
      }
      return;
    }
    this.emitAll();
    this.setState('degraded', failed.length > 0 ? `一部取得に失敗: ${failed[0]}` : 'REST で更新中（WebSocket 接続待ち）');
    this.connect();
  }

  private applyStats(st: ProductState, s: Stats): void {
    st.open24 = num(s.open);
    st.high24 = num(s.high);
    st.low24 = num(s.low);
    st.volume24 = num(s.volume) ?? 0;
    const last = num(s.last);
    if (last !== null) this.updateQuote(st, last, this.now());
  }

  private updateQuote(st: ProductState, last: number, ts: number, bid?: number | null, ask?: number | null): void {
    const prevTs = st.quote?.ts ?? 0;
    st.quote = buildQuote({
      id: st.inst.id,
      decimals: st.inst.decimals,
      ts: Math.max(ts, prevTs),
      last,
      // 暗号資産は 24 時間取引のため、24 時間前比で表示する
      prevClose: st.open24,
      open: st.open24 ?? undefined,
      high: st.high24 !== null ? Math.max(st.high24, last) : undefined,
      low: st.low24 !== null ? Math.min(st.low24, last) : undefined,
      volume: st.volume24,
      bid: bid ?? undefined,
      ask: ask ?? undefined,
    });
    this.touch(ts);
    this.pending.set(st.inst.id, st.quote);
    this.scheduleFlush();
  }

  private scheduleFlush(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      if (this.pending.size === 0) return;
      const qs = [...this.pending.values()];
      this.pending.clear();
      this.emit('quotes', qs);
    }, 250);
    background(this.flushTimer);
  }

  private emitAll(): void {
    const qs = [...this.states.values()].flatMap((s) => (s.quote ? [s.quote] : []));
    if (qs.length > 0) this.emit('quotes', qs);
  }

  /** WebSocket が使えない間は REST の ticker を定期取得する */
  async pollIfNeeded(): Promise<void> {
    if (this.stopped || this.wsLive || this.state === 'starting') return;
    let ok = 0;
    for (const st of this.states.values()) {
      if (this.isReleased(st.inst.id)) continue;
      try {
        const t = await this.get<RestTicker>(`/products/${st.product}/ticker`);
        const price = num(t.price);
        if (price === null) continue;
        const ts = Date.parse(t.time) || this.now();
        st.bars.applyTick(ts, price, 0);
        this.updateQuote(st, price, ts, num(t.bid), num(t.ask));
        ok++;
      } catch {
        // 次回のポーリングで再試行
      }
    }
    if (this.wsLive) return;
    if (ok > 0) this.setState('degraded', 'REST で 5 秒ごとに更新中（WebSocket 未接続）');
    else this.setState('error', 'Coinbase に接続できません');
  }

  /** 1 分足・24 時間統計を定期的に取り直し、ティックから作った足のずれを補正する */
  async resync(): Promise<void> {
    if (this.stopped) return;
    for (const st of this.states.values()) {
      if (this.isReleased(st.inst.id) || !st.quote) continue;
      try {
        const candles = await this.get<Candle[]>(`/products/${st.product}/candles?granularity=60`);
        st.bars.merge('1m', candles.map(toBar));
        this.applyStats(st, await this.get<Stats>(`/products/${st.product}/stats`));
      } catch {
        // 次回に再試行
      }
    }
  }

  // ---------------------------------------------------------------
  // WebSocket
  // ---------------------------------------------------------------

  private connect(): void {
    if (this.stopped) return;
    const products = [...this.states.values()].filter((s) => !this.isReleased(s.inst.id)).map((s) => s.product);
    if (products.length === 0) return;
    let ws: SocketLike;
    try {
      ws = this.openSocket(this.wsUrl);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    // 応答のない接続を待ち続けない（close のあとに再接続する）
    const handshake = background(setTimeout(() => ws.close(), 10_000));
    ws.addEventListener('open', () => {
      clearTimeout(handshake);
      if (this.ws !== ws) return;
      // 接続後 5 秒以内に subscribe しないと切断される
      ws.send(JSON.stringify({ type: 'subscribe', product_ids: products, channels: ['ticker'] }));
    });
    ws.addEventListener('message', (ev) => {
      if (this.ws === ws) this.onMessage(String(ev.data));
    });
    ws.addEventListener('error', () => {
      // close イベントで再接続する
    });
    ws.addEventListener('close', () => {
      clearTimeout(handshake);
      if (this.ws !== ws) return;
      this.ws = null;
      this.wsLive = false;
      if (!this.stopped) {
        this.setState('degraded', 'REST で 5 秒ごとに更新中（WebSocket 再接続待ち）');
        this.scheduleReconnect();
      }
    });
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.wsTimer) return;
    const delay = Math.min(60_000, 1000 * 2 ** this.wsRetry) * (0.75 + Math.random() * 0.5);
    this.wsRetry = Math.min(this.wsRetry + 1, 6);
    this.wsTimer = setTimeout(() => {
      this.wsTimer = null;
      this.connect();
    }, delay);
    background(this.wsTimer);
  }

  onMessage(raw: string): void {
    let msg: Partial<Omit<WsTicker, 'type'>> & { type?: string; message?: string; reason?: string };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.type === 'subscriptions') {
      this.wsLive = true;
      this.wsRetry = 0;
      this.setState('ok', null);
      return;
    }
    if (msg.type === 'error') {
      this.setState('degraded', `WebSocket エラー: ${msg.message ?? ''} ${msg.reason ?? ''}`.trim());
      return;
    }
    if (msg.type !== 'ticker' || !msg.product_id) return;
    const st = this.byProduct.get(msg.product_id);
    const price = num(msg.price);
    if (!st || price === null) return;
    st.open24 = num(msg.open_24h) ?? st.open24;
    st.high24 = num(msg.high_24h) ?? st.high24;
    st.low24 = num(msg.low_24h) ?? st.low24;
    st.volume24 = num(msg.volume_24h) ?? st.volume24;
    const ts = (msg.time && Date.parse(msg.time)) || this.now();
    st.bars.applyTick(ts, price, num(msg.last_size) ?? 0);
    this.updateQuote(st, price, ts, num(msg.best_bid), num(msg.best_ask));
  }
}

function toBar(c: Candle): Bar {
  const [time, low, high, open, close, volume] = c;
  return { time, open, high, low, close, volume };
}
