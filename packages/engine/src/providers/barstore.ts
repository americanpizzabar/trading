import { BAR_INTERVAL_SECONDS, type Bar, type BarInterval, type Quote } from '@atlas/shared';
import { aggregate, dayStart, upsert, weekStart } from '../market/bars';

const MAX_BARS = 2000;
const INTRADAY: BarInterval[] = ['1m', '5m', '15m', '1h'];

const bucketOf = (interval: BarInterval, sec: number) =>
  interval === '1d' ? dayStart(sec) : Math.floor(sec / BAR_INTERVAL_SECONDS[interval]) * BAR_INTERVAL_SECONDS[interval];

/**
 * 提供元から取得した足を時間軸ごとにそのまま保持する（実データ用）。
 * 週足は日足から集約する。分足がない提供元（日次データ）では分足は空を返す。
 */
export class IntervalBars {
  private readonly series = new Map<BarInterval, Bar[]>();

  /** 足をまとめて設定する（時刻の昇順に並べ替え、重複は後勝ち） */
  set(interval: BarInterval, bars: Bar[]): void {
    const byTime = new Map<number, Bar>();
    for (const b of bars) byTime.set(b.time, { ...b });
    const sorted = [...byTime.values()].sort((a, b) => a.time - b.time);
    this.series.set(interval, sorted.slice(-MAX_BARS));
  }

  /** 既存の足に新しい足を追加・上書きする */
  merge(interval: BarInterval, bars: Bar[]): void {
    this.set(interval, [...(this.series.get(interval) ?? []), ...bars]);
  }

  has(interval: BarInterval): boolean {
    return (this.series.get(interval)?.length ?? 0) > 0;
  }

  get(interval: BarInterval, limit = 500): Bar[] {
    let out: Bar[];
    if (interval === '1w') out = aggregate(this.series.get('1d') ?? [], weekStart);
    else out = this.series.get(interval) ?? [];
    // 暗号資産の出来高は小数のため、整数に丸めない
    return out.slice(-limit).map((b) => ({ ...b, volume: Math.round(b.volume * 1e4) / 1e4 }));
  }

  last(interval: BarInterval): Bar | undefined {
    const s = this.series.get(interval);
    return s ? s[s.length - 1] : undefined;
  }

  /** 約定ティックを保持中の各時間軸に反映する（リアルタイム提供元用） */
  applyTick(tsMs: number, price: number, volumeDelta: number): void {
    const sec = Math.floor(tsMs / 1000);
    for (const interval of [...INTRADAY, '1d'] as BarInterval[]) {
      const s = this.series.get(interval);
      if (!s) continue;
      upsert(s, bucketOf(interval, sec), price, volumeDelta, false);
      if (s.length > MAX_BARS) s.splice(0, s.length - MAX_BARS);
    }
  }
}

const round = (v: number, decimals: number) => {
  const f = 10 ** decimals;
  return Math.round(v * f) / f;
};

export interface QuoteInput {
  id: string;
  decimals: number;
  ts: number;
  last: number;
  prevClose: number | null;
  open?: number;
  high?: number;
  low?: number;
  volume?: number;
  bid?: number;
  ask?: number;
}

/** 実データから Quote を組み立てる（seq は HybridMarketData が振り直す） */
export function buildQuote(q: QuoteInput): Quote {
  const d = q.decimals;
  const last = round(q.last, d);
  const prev = q.prevClose ?? last;
  return {
    id: q.id,
    seq: 0,
    ts: q.ts,
    last,
    bid: round(q.bid ?? last, d),
    ask: round(q.ask ?? last, d),
    open: round(q.open ?? last, d),
    high: round(q.high ?? last, d),
    low: round(q.low ?? last, d),
    prevClose: round(prev, d),
    change: round(last - prev, d + 2),
    changePct: prev === 0 ? 0 : round(((last - prev) / prev) * 100, 3),
    volume: Math.round(q.volume ?? 0),
  };
}

/** 日足の最後の 2 本から日次の Quote を作る（日次データの提供元用） */
export function quoteFromDaily(id: string, decimals: number, daily: Bar[], tsOf: (bar: Bar) => number): Quote | undefined {
  const last = daily[daily.length - 1];
  if (!last) return undefined;
  const prev = daily[daily.length - 2];
  return buildQuote({
    id,
    decimals,
    ts: tsOf(last),
    last: last.close,
    prevClose: prev?.close ?? null,
    open: last.open,
    high: last.high,
    low: last.low,
    volume: last.volume,
  });
}
