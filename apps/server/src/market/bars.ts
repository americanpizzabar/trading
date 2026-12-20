import { BAR_INTERVAL_SECONDS, type Bar, type BarInterval } from '@atlas/shared';

const DAY = 86400;
const MAX_MINUTE_BARS = 60 * 24 * 4; // 4 日分

export const dayStart = (sec: number) => Math.floor(sec / DAY) * DAY;

/** 週の開始（月曜 00:00 UTC） */
export const weekStart = (sec: number) => {
  const d = dayStart(sec);
  const dow = new Date(d * 1000).getUTCDay(); // 0=日
  return d - ((dow + 6) % 7) * DAY;
};

/**
 * 1 分足と日足を保持し、ティックで更新する。
 * 5m/15m/1h は 1 分足から、週足は日足から集約する。
 */
export class BarSeries {
  readonly minute: Bar[] = [];
  readonly daily: Bar[] = [];

  /** 価格・出来高増分をバーに反映する */
  apply(tsMs: number, price: number, volumeDelta: number): void {
    const sec = Math.floor(tsMs / 1000);
    upsert(this.minute, Math.floor(sec / 60) * 60, price, volumeDelta);
    upsert(this.daily, dayStart(sec), price, volumeDelta);
    if (this.minute.length > MAX_MINUTE_BARS) this.minute.splice(0, this.minute.length - MAX_MINUTE_BARS);
  }

  get(interval: BarInterval, limit = 500): Bar[] {
    let out: Bar[];
    switch (interval) {
      case '1m':
        out = this.minute;
        break;
      case '5m':
      case '15m':
      case '1h':
        out = aggregate(this.minute, (t) => Math.floor(t / BAR_INTERVAL_SECONDS[interval]) * BAR_INTERVAL_SECONDS[interval]);
        break;
      case '1d':
        out = this.daily;
        break;
      case '1w':
        out = aggregate(this.daily, weekStart);
        break;
    }
    return out.slice(-limit).map((b) => ({ ...b, volume: Math.round(b.volume) }));
  }

  /** 当日の日足（なければ undefined） */
  today(nowMs: number): Bar | undefined {
    const last = this.daily[this.daily.length - 1];
    return last && last.time === dayStart(Math.floor(nowMs / 1000)) ? last : undefined;
  }

  /** 前日終値 */
  prevClose(nowMs: number): number | undefined {
    const today = this.today(nowMs);
    const idx = this.daily.length - (today ? 2 : 1);
    return this.daily[idx]?.close;
  }
}

/**
 * 最新の足を更新するか、新しい足を追加する。
 * openFromPrevClose=true（シミュレーター）では新しい足を前の足の終値から始め、
 * false（実データの約定）では最初の約定価格から始める。
 */
export function upsert(bars: Bar[], bucket: number, price: number, volumeDelta: number, openFromPrevClose = true): void {
  const last = bars[bars.length - 1];
  if (last && last.time === bucket) {
    last.close = price;
    if (price > last.high) last.high = price;
    if (price < last.low) last.low = price;
    last.volume += volumeDelta;
  } else if (!last || bucket > last.time) {
    const open = last && openFromPrevClose ? last.close : price;
    bars.push({
      time: bucket,
      open,
      high: Math.max(open, price),
      low: Math.min(open, price),
      close: price,
      volume: volumeDelta,
    });
  }
}

export function aggregate(bars: Bar[], bucketOf: (time: number) => number): Bar[] {
  const out: Bar[] = [];
  for (const b of bars) {
    const t = bucketOf(b.time);
    const last = out[out.length - 1];
    if (last && last.time === t) {
      last.high = Math.max(last.high, b.high);
      last.low = Math.min(last.low, b.low);
      last.close = b.close;
      last.volume += b.volume;
    } else {
      out.push({ ...b, time: t });
    }
  }
  return out;
}
