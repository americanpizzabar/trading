import { INSTRUMENTS, type Bar, type Instrument, type InstrumentSource } from '@atlas/shared';
import { DailyProvider, parseDate, ymd, type DailyProviderOptions } from './daily';
import { getJson, HttpError, RequestQueue, type FetchFn } from './http';
import { UPSTREAM_URLS } from './urls';

interface FredObservation {
  date: string;
  value: string;
}

interface FredObservations {
  observations?: FredObservation[];
}

/** 銘柄 ID と FRED の系列の対応。cross は「系列 × 系列」で求めるクロス円 */
interface SeriesMap {
  series: string;
  cross?: string;
  /** 取引終了時刻の目安（UTC 時） */
  closeHourUtc: number;
  note?: string;
}

const PERSONAL_NOTE = '第三者が権利を持つ系列のため個人利用に限る（FRED 利用規約）';

/** 公共データ（米連邦準備制度・米エネルギー情報局など）の系列 */
export const FRED_SERIES: Record<string, SeriesMap> = {
  USDJPY: { series: 'DEXJPUS', closeHourUtc: 17 },
  EURUSD: { series: 'DEXUSEU', closeHourUtc: 17 },
  GBPUSD: { series: 'DEXUSUK', closeHourUtc: 17 },
  AUDUSD: { series: 'DEXUSAL', closeHourUtc: 17 },
  EURJPY: { series: 'DEXUSEU', cross: 'DEXJPUS', closeHourUtc: 17 },
  GBPJPY: { series: 'DEXUSUK', cross: 'DEXJPUS', closeHourUtc: 17 },
  AUDJPY: { series: 'DEXUSAL', cross: 'DEXJPUS', closeHourUtc: 17 },
  US10Y: { series: 'DGS10', closeHourUtc: 21 },
  US2Y: { series: 'DGS2', closeHourUtc: 21 },
  WTI: { series: 'DCOILWTICO', closeHourUtc: 19 },
  BRENT: { series: 'DCOILBRENTEU', closeHourUtc: 19 },
  NATGAS: { series: 'DHHNGSP', closeHourUtc: 19 },
};

/** 第三者の著作物を含む系列（個人利用に限る。ATLAS_FRED_PERSONAL_SERIES=off で使わない） */
export const FRED_PERSONAL_SERIES: Record<string, SeriesMap> = {
  SPX: { series: 'SP500', closeHourUtc: 21, note: PERSONAL_NOTE },
  DJI: { series: 'DJIA', closeHourUtc: 21, note: PERSONAL_NOTE },
  NDX: { series: 'NASDAQ100', closeHourUtc: 21, note: PERSONAL_NOTE },
  NKY: { series: 'NIKKEI225', closeHourUtc: 6.5, note: PERSONAL_NOTE },
};

export interface FredOptions extends DailyProviderOptions {
  apiKey: string;
  personalSeries?: boolean;
  fetch?: FetchFn;
  baseUrl?: string;
  minIntervalMs?: number;
  /** 初回取得の期間（日） */
  historyDays?: number;
  now?: () => number;
}

/** 観測値を終値のみの日足に変換する（"." は欠損） */
export function observationsToCloses(obs: FredObservation[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const o of obs) {
    const t = parseDate(o.date);
    const v = Number(o.value);
    if (t == null || o.value === '.' || o.value === '' || !Number.isFinite(v)) continue;
    out.set(t, v);
  }
  return out;
}

const closeBar = (time: number, close: number): Bar => ({ time, open: close, high: close, low: close, close, volume: 0 });

/**
 * FRED（セントルイス連邦準備銀行）: 為替（ニューヨーク正午レート）、米国債利回り、原油・天然ガスのスポット価格。
 * 日次・終値のみで、公表まで数日の遅れがある。
 */
export class FredProvider extends DailyProvider {
  readonly id = 'fred' as const;
  readonly name = 'FRED';
  readonly description = '為替・米国債利回り・原油・主要指数（日次、終値のみ）';
  override readonly attribution =
    'This product uses the FRED® API but is not endorsed or certified by the Federal Reserve Bank of St. Louis.';
  override readonly termsUrl = 'https://fred.stlouisfed.org/docs/api/terms_of_use.html';

  private readonly apiKey: string;
  private readonly fetchFn: FetchFn;
  private readonly baseUrl: string;
  private readonly queue: RequestQueue;
  private readonly historyDays: number;
  private readonly now: () => number;
  private readonly map = new Map<string, SeriesMap>();
  /** 同じ取得サイクル内でクロス円の計算に再利用する系列 */
  private readonly cache = new Map<string, { at: number; closes: Map<number, number> }>();

  constructor(opts: FredOptions) {
    super(opts);
    this.apiKey = opts.apiKey;
    this.fetchFn = opts.fetch ?? ((u, i) => fetch(u, i));
    this.baseUrl = (opts.baseUrl ?? UPSTREAM_URLS.fred).replace(/\/$/, '');
    this.queue = new RequestQueue(opts.minIntervalMs ?? 600);
    this.historyDays = opts.historyDays ?? 730;
    this.now = opts.now ?? Date.now;

    const table = { ...FRED_SERIES, ...(opts.personalSeries ? FRED_PERSONAL_SERIES : {}) };
    for (const inst of INSTRUMENTS) {
      const m = table[inst.id];
      if (!m) continue;
      this.map.set(inst.id, m);
      const source: InstrumentSource = {
        provider: 'fred',
        kind: 'eod',
        dailyOnly: true,
        closeOnly: true,
        ref: m.cross ? `${m.series}×${m.cross}` : m.series,
      };
      if (m.note) source.note = m.note;
      this.add(inst, source);
    }
  }

  protected closeTimeOf(dayStartSec: number, inst: Instrument): number {
    const hour = this.map.get(inst.id)?.closeHourUtc ?? 21;
    return (dayStartSec + hour * 3600) * 1000;
  }

  protected async fetchDaily(inst: Instrument, _source: InstrumentSource, since: number | null): Promise<Bar[]> {
    const m = this.map.get(inst.id);
    if (!m) return [];
    const start = since ?? Math.floor(this.now() / 1000) - this.historyDays * 86_400;
    const base = await this.series(m.series, start);
    if (!m.cross) return [...base].map(([t, v]) => closeBar(t, v));
    const cross = await this.series(m.cross, start);
    const out: Bar[] = [];
    for (const [t, v] of base) {
      const c = cross.get(t);
      if (c != null) out.push(closeBar(t, v * c));
    }
    return out;
  }

  private async series(id: string, startSec: number): Promise<Map<number, number>> {
    const key = `${id}|${ymd(startSec)}`;
    const hit = this.cache.get(key);
    if (hit && this.now() - hit.at < 10 * 60_000) return hit.closes;
    const qs = new URLSearchParams({
      series_id: id,
      api_key: this.apiKey,
      file_type: 'json',
      observation_start: ymd(startSec),
    });
    const url = `${this.baseUrl}/series/observations?${qs.toString()}`;
    let res: FredObservations;
    try {
      res = await this.queue.run(() => getJson<FredObservations>(this.fetchFn, url));
    } catch (err) {
      // FRED はキーの誤りも 400 で返すため、認証エラーとして扱う（全系列の取得を打ち切る）
      if (err instanceof HttpError && err.status === 400 && /api_key/i.test(err.body)) {
        throw new HttpError(401, err.url, err.body);
      }
      throw err;
    }
    const closes = observationsToCloses(res.observations ?? []);
    this.cache.set(key, { at: this.now(), closes });
    for (const [k, v] of this.cache) if (this.now() - v.at >= 10 * 60_000) this.cache.delete(k);
    return closes;
  }
}
