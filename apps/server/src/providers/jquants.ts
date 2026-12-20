import { INSTRUMENTS, type Bar, type Instrument, type InstrumentSource } from '@atlas/shared';
import { DailyProvider, parseDate, ymd, type DailyProviderOptions } from './daily';
import { getJson, HttpError, RequestQueue, type FetchFn } from './http';

/** J-Quants API v2 の日足レコード（必要な項目のみ） */
interface JQBar {
  Date: string;
  Code?: string;
  O: number | null;
  H: number | null;
  L: number | null;
  C: number | null;
  Vo?: number | null;
  AdjO?: number | null;
  AdjH?: number | null;
  AdjL?: number | null;
  AdjC?: number | null;
  AdjVo?: number | null;
}

interface JQPage<T> {
  data?: T[];
  pagination_key?: string;
  message?: string;
}

export interface JQuantsOptions extends DailyProviderOptions {
  apiKey: string;
  fetch?: FetchFn;
  baseUrl?: string;
  /** リクエスト間隔（プランごとのレート制限対策） */
  minIntervalMs?: number;
  /** 429 を受けたときの待ち時間 */
  rateLimitWaitMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const MAX_PAGES = 20;

/** 銘柄 ID → J-Quants の 5 桁コード（例: 7203.T → 72030） */
export function jquantsCode(inst: Instrument): string | null {
  if (inst.exchange !== 'TSE' || inst.assetClass !== 'equity') return null;
  return `${inst.symbol}0`;
}

/** 調整後の値があれば優先し、なければ調整前の値を使う */
export function toBar(r: JQBar): Bar | null {
  const time = parseDate(r.Date);
  const close = r.AdjC ?? r.C;
  if (time == null || close == null) return null;
  const open = r.AdjO ?? r.O ?? close;
  const high = r.AdjH ?? r.H ?? Math.max(open, close);
  const low = r.AdjL ?? r.L ?? Math.min(open, close);
  return { time, open, high, low, close, volume: r.AdjVo ?? r.Vo ?? 0 };
}

/**
 * J-Quants（日本取引所グループ）: 日本株の日足と TOPIX。
 * 契約プランにより提供期間・遅延（無料プランは約 12 週間遅れ）が異なるため、
 * 画面では「終値（日付）」として表示する。
 */
export class JQuantsProvider extends DailyProvider {
  readonly id = 'jquants' as const;
  readonly name = 'J-Quants';
  readonly description = '日本株・TOPIX（日次、契約プランにより遅延あり）';
  override readonly attribution = '株価データ: J-Quants API（株式会社 JPX 総研）。契約プランの利用条件に従って利用してください。';
  override readonly termsUrl = 'https://jpx-jquants.com/';

  private readonly apiKey: string;
  private readonly fetchFn: FetchFn;
  private readonly baseUrl: string;
  private readonly queue: RequestQueue;
  private readonly rateLimitWaitMs: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(opts: JQuantsOptions) {
    super(opts);
    this.apiKey = opts.apiKey;
    this.fetchFn = opts.fetch ?? ((u, i) => fetch(u, i));
    this.baseUrl = (opts.baseUrl ?? 'https://api.jquants.com/v2').replace(/\/$/, '');
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.queue = new RequestQueue(opts.minIntervalMs ?? 1000, this.sleep);
    this.rateLimitWaitMs = opts.rateLimitWaitMs ?? 30_000;

    const tpx = INSTRUMENTS.find((i) => i.id === 'TPX');
    if (tpx) this.add(tpx, { provider: 'jquants', kind: 'eod', dailyOnly: true, closeOnly: false, ref: 'TOPIX' });
    for (const inst of INSTRUMENTS) {
      const code = jquantsCode(inst);
      if (code) this.add(inst, { provider: 'jquants', kind: 'eod', dailyOnly: true, closeOnly: false, ref: code });
    }
  }

  protected closeTimeOf(dayStartSec: number): number {
    // 東証の大引け 15:30 JST = 06:30 UTC
    return (dayStartSec + 6.5 * 3600) * 1000;
  }

  protected async fetchDaily(_inst: Instrument, source: InstrumentSource, since: number | null): Promise<Bar[]> {
    const params = new URLSearchParams();
    // 初回は期間を指定しない（契約プランで取得できる全期間が返る。範囲外の日付指定はエラーになるため）
    if (since != null) params.set('from', ymd(since, ''));
    let path: string;
    if (source.ref === 'TOPIX') path = '/indices/bars/daily/topix';
    else {
      path = '/equities/bars/daily';
      params.set('code', source.ref ?? '');
    }
    const rows = await this.fetchAll<JQBar>(path, params);
    return rows.map(toBar).filter((b): b is Bar => b !== null);
  }

  private async fetchAll<T>(path: string, params: URLSearchParams): Promise<T[]> {
    const out: T[] = [];
    let key: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const p = new URLSearchParams(params);
      if (key) p.set('pagination_key', key);
      const qs = p.toString();
      const res = await this.request<JQPage<T>>(`${this.baseUrl}${path}${qs ? `?${qs}` : ''}`);
      out.push(...(res.data ?? []));
      key = res.pagination_key;
      if (!key) break;
    }
    return out;
  }

  private async request<T>(url: string, attempt = 0): Promise<T> {
    try {
      return await this.queue.run(() => getJson<T>(this.fetchFn, url, { headers: { 'x-api-key': this.apiKey } }));
    } catch (err) {
      if (err instanceof HttpError && err.status === 429 && attempt < 2) {
        await this.sleep(this.rateLimitWaitMs * (attempt + 1));
        return this.request<T>(url, attempt + 1);
      }
      throw err;
    }
  }
}
