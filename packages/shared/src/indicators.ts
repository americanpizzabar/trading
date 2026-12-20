import type { Bar } from './types';

// テクニカル指標ライブラリ（仕様書 4.3）
// すべての関数は入力と同じ長さの配列を返し、計算できない位置は null とする。

export type Series = Array<number | null>;

const nulls = (n: number): Series => new Array<number | null>(n).fill(null);

const closes = (bars: Bar[]) => bars.map((b) => b.close);
const highs = (bars: Bar[]) => bars.map((b) => b.high);
const lows = (bars: Bar[]) => bars.map((b) => b.low);

// ---------------- 移動平均系 ----------------

export function sma(values: Series, period: number): Series {
  const out = nulls(values.length);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v == null) {
      sum = 0;
      count = 0;
      continue;
    }
    sum += v;
    count++;
    if (count > period) {
      sum -= values[i - period] as number;
      count = period;
    }
    if (count === period) out[i] = sum / period;
  }
  return out;
}

/** 指数平滑移動平均。先頭の null をスキップし、最初の period 本の SMA を種にする。 */
export function ema(values: Series, period: number): Series {
  const out = nulls(values.length);
  const k = 2 / (period + 1);
  let prev: number | null = null;
  let seedSum = 0;
  let seedCount = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v == null) continue;
    if (prev == null) {
      seedSum += v;
      seedCount++;
      if (seedCount === period) {
        prev = seedSum / period;
        out[i] = prev;
      }
      continue;
    }
    prev = v * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** Wilder の平滑化（RMA）。RSI・ATR・ADX で使用。 */
export function rma(values: Series, period: number): Series {
  const out = nulls(values.length);
  let prev: number | null = null;
  let seedSum = 0;
  let seedCount = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v == null) continue;
    if (prev == null) {
      seedSum += v;
      seedCount++;
      if (seedCount === period) {
        prev = seedSum / period;
        out[i] = prev;
      }
      continue;
    }
    prev = (prev * (period - 1) + v) / period;
    out[i] = prev;
  }
  return out;
}

export function wma(values: Series, period: number): Series {
  const out = nulls(values.length);
  const denom = (period * (period + 1)) / 2;
  for (let i = period - 1; i < values.length; i++) {
    let acc = 0;
    let ok = true;
    for (let j = 0; j < period; j++) {
      const v = values[i - j];
      if (v == null) {
        ok = false;
        break;
      }
      acc += v * (period - j);
    }
    if (ok) out[i] = acc / denom;
  }
  return out;
}

const combine = (a: Series, b: Series, fn: (x: number, y: number) => number): Series =>
  a.map((x, i) => {
    const y = b[i];
    return x == null || y == null ? null : fn(x, y);
  });

export function dema(values: Series, period: number): Series {
  const e1 = ema(values, period);
  const e2 = ema(e1, period);
  return combine(e1, e2, (a, b) => 2 * a - b);
}

export function tema(values: Series, period: number): Series {
  const e1 = ema(values, period);
  const e2 = ema(e1, period);
  const e3 = ema(e2, period);
  return e1.map((a, i) => {
    const b = e2[i];
    const c = e3[i];
    return a == null || b == null || c == null ? null : 3 * a - 3 * b + c;
  });
}

/** ハル移動平均 */
export function hma(values: Series, period: number): Series {
  const half = wma(values, Math.max(1, Math.floor(period / 2)));
  const full = wma(values, period);
  const diff = combine(half, full, (a, b) => 2 * a - b);
  return wma(diff, Math.max(1, Math.round(Math.sqrt(period))));
}

export function stddev(values: Series, period: number): Series {
  const mean = sma(values, period);
  return values.map((_, i) => {
    const m = mean[i];
    if (m == null) return null;
    let acc = 0;
    for (let j = 0; j < period; j++) acc += ((values[i - j] as number) - m) ** 2;
    return Math.sqrt(acc / period);
  });
}

// ---------------- バンド・チャネル系 ----------------

export function bollinger(values: Series, period = 20, mult = 2) {
  const middle = sma(values, period);
  const sd = stddev(values, period);
  return {
    middle,
    upper: combine(middle, sd, (m, s) => m + mult * s),
    lower: combine(middle, sd, (m, s) => m - mult * s),
  };
}

export function envelope(values: Series, period = 20, pct = 2.5) {
  const middle = sma(values, period);
  return {
    middle,
    upper: middle.map((m) => (m == null ? null : m * (1 + pct / 100))),
    lower: middle.map((m) => (m == null ? null : m * (1 - pct / 100))),
  };
}

export function trueRange(bars: Bar[]): Series {
  return bars.map((b, i) => {
    if (i === 0) return b.high - b.low;
    const pc = (bars[i - 1] as Bar).close;
    return Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc));
  });
}

export function atr(bars: Bar[], period = 14): Series {
  return rma(trueRange(bars), period);
}

export function keltner(bars: Bar[], period = 20, mult = 2, atrPeriod = 10) {
  const middle = ema(closes(bars), period);
  const a = atr(bars, atrPeriod);
  return {
    middle,
    upper: combine(middle, a, (m, x) => m + mult * x),
    lower: combine(middle, a, (m, x) => m - mult * x),
  };
}

function rollingMax(values: number[], period: number): Series {
  return values.map((_, i) => (i < period - 1 ? null : Math.max(...values.slice(i - period + 1, i + 1))));
}
function rollingMin(values: number[], period: number): Series {
  return values.map((_, i) => (i < period - 1 ? null : Math.min(...values.slice(i - period + 1, i + 1))));
}

export function donchian(bars: Bar[], period = 20) {
  const upper = rollingMax(highs(bars), period);
  const lower = rollingMin(lows(bars), period);
  return { upper, lower, middle: combine(upper, lower, (u, l) => (u + l) / 2) };
}

// ---------------- トレンド系 ----------------

/** 出来高加重平均価格。sessionKey が変わるたびにリセットする（既定: UTC 日付）。 */
export function vwap(bars: Bar[], sessionKey: (time: number) => number = (t) => Math.floor(t / 86400)): Series {
  let pv = 0;
  let vol = 0;
  let key: number | null = null;
  return bars.map((b) => {
    const k = sessionKey(b.time);
    if (k !== key) {
      key = k;
      pv = 0;
      vol = 0;
    }
    const tp = (b.high + b.low + b.close) / 3;
    pv += tp * b.volume;
    vol += b.volume;
    return vol === 0 ? tp : pv / vol;
  });
}

/** 一目均衡表。先行スパンは 26 本前の値を現在位置に表示する形で返す。 */
export function ichimoku(bars: Bar[], conv = 9, base = 26, spanB = 52, shift = 26) {
  const h = highs(bars);
  const l = lows(bars);
  const mid = (p: number) => combine(rollingMax(h, p), rollingMin(l, p), (a, b) => (a + b) / 2);
  const tenkan = mid(conv);
  const kijun = mid(base);
  const spanARaw = combine(tenkan, kijun, (a, b) => (a + b) / 2);
  const spanBRaw = mid(spanB);
  const shiftFwd = (s: Series): Series => s.map((_, i) => (i - shift >= 0 ? (s[i - shift] ?? null) : null));
  const c = closes(bars);
  return {
    tenkan,
    kijun,
    senkouA: shiftFwd(spanARaw),
    senkouB: shiftFwd(spanBRaw),
    chikou: c.map((_, i) => (i + shift < c.length ? (c[i + shift] as number) : null)),
  };
}

/** パラボリック SAR */
export function psar(bars: Bar[], step = 0.02, max = 0.2): Series {
  const out = nulls(bars.length);
  if (bars.length < 2) return out;
  const b0 = bars[0] as Bar;
  const b1 = bars[1] as Bar;
  let up = b1.close >= b0.close;
  let sar = up ? b0.low : b0.high;
  let ep = up ? b1.high : b1.low;
  let af = step;
  out[1] = sar;
  for (let i = 2; i < bars.length; i++) {
    const b = bars[i] as Bar;
    const p1 = bars[i - 1] as Bar;
    const p2 = bars[i - 2] as Bar;
    sar = sar + af * (ep - sar);
    if (up) {
      sar = Math.min(sar, p1.low, p2.low);
      if (b.low < sar) {
        up = false;
        sar = ep;
        ep = b.low;
        af = step;
      } else if (b.high > ep) {
        ep = b.high;
        af = Math.min(af + step, max);
      }
    } else {
      sar = Math.max(sar, p1.high, p2.high);
      if (b.high > sar) {
        up = true;
        sar = ep;
        ep = b.high;
        af = step;
      } else if (b.low < ep) {
        ep = b.low;
        af = Math.min(af + step, max);
      }
    }
    out[i] = sar;
  }
  return out;
}

/** スーパートレンド。direction: 1=上昇, -1=下降 */
export function supertrend(bars: Bar[], period = 10, mult = 3) {
  const a = atr(bars, period);
  const line = nulls(bars.length);
  const direction = nulls(bars.length);
  let finalUpper = 0;
  let finalLower = 0;
  let dir = 1;
  let started = false;
  for (let i = 0; i < bars.length; i++) {
    const x = a[i];
    const b = bars[i] as Bar;
    if (x == null) continue;
    const hl2 = (b.high + b.low) / 2;
    const basicUpper = hl2 + mult * x;
    const basicLower = hl2 - mult * x;
    if (!started) {
      finalUpper = basicUpper;
      finalLower = basicLower;
      dir = b.close >= hl2 ? 1 : -1;
      started = true;
    } else {
      const prevClose = (bars[i - 1] as Bar).close;
      finalUpper = basicUpper < finalUpper || prevClose > finalUpper ? basicUpper : finalUpper;
      finalLower = basicLower > finalLower || prevClose < finalLower ? basicLower : finalLower;
      if (dir === 1 && b.close < finalLower) dir = -1;
      else if (dir === -1 && b.close > finalUpper) dir = 1;
    }
    line[i] = dir === 1 ? finalLower : finalUpper;
    direction[i] = dir;
  }
  return { line, direction };
}

export function adx(bars: Bar[], period = 14) {
  const plusDM: Series = [null];
  const minusDM: Series = [null];
  const tr: Series = [null];
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i] as Bar;
    const p = bars[i - 1] as Bar;
    const upMove = b.high - p.high;
    const downMove = p.low - b.low;
    plusDM.push(upMove > downMove && upMove > 0 ? upMove : 0);
    minusDM.push(downMove > upMove && downMove > 0 ? downMove : 0);
    tr.push(Math.max(b.high - b.low, Math.abs(b.high - p.close), Math.abs(b.low - p.close)));
  }
  const sTR = rma(tr, period);
  const sPlus = rma(plusDM, period);
  const sMinus = rma(minusDM, period);
  const plusDI = combine(sPlus, sTR, (a, t) => (t === 0 ? 0 : (100 * a) / t));
  const minusDI = combine(sMinus, sTR, (a, t) => (t === 0 ? 0 : (100 * a) / t));
  const dx = combine(plusDI, minusDI, (p, m) => (p + m === 0 ? 0 : (100 * Math.abs(p - m)) / (p + m)));
  return { adx: rma(dx, period), plusDI, minusDI };
}

export function aroon(bars: Bar[], period = 25) {
  const up = nulls(bars.length);
  const down = nulls(bars.length);
  for (let i = period; i < bars.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    let hiIdx = i;
    let loIdx = i;
    for (let j = i - period; j <= i; j++) {
      const b = bars[j] as Bar;
      if (b.high >= hi) {
        hi = b.high;
        hiIdx = j;
      }
      if (b.low <= lo) {
        lo = b.low;
        loIdx = j;
      }
    }
    up[i] = (100 * (period - (i - hiIdx))) / period;
    down[i] = (100 * (period - (i - loIdx))) / period;
  }
  return { up, down };
}

// ---------------- オシレーター系 ----------------

export function rsi(values: Series, period = 14): Series {
  const gains: Series = [null];
  const losses: Series = [null];
  for (let i = 1; i < values.length; i++) {
    const v = values[i];
    const p = values[i - 1];
    if (v == null || p == null) {
      gains.push(null);
      losses.push(null);
      continue;
    }
    const d = v - p;
    gains.push(d > 0 ? d : 0);
    losses.push(d < 0 ? -d : 0);
  }
  const ag = rma(gains, period);
  const al = rma(losses, period);
  return combine(ag, al, (g, l) => (l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l)));
}

export function macd(values: Series, fast = 12, slow = 26, signal = 9) {
  const line = combine(ema(values, fast), ema(values, slow), (a, b) => a - b);
  const sig = ema(line, signal);
  return { macd: line, signal: sig, histogram: combine(line, sig, (a, b) => a - b) };
}

export function stochastic(bars: Bar[], kPeriod = 14, dPeriod = 3, smooth = 3) {
  const hh = rollingMax(highs(bars), kPeriod);
  const ll = rollingMin(lows(bars), kPeriod);
  const raw = bars.map((b, i) => {
    const h = hh[i];
    const l = ll[i];
    if (h == null || l == null) return null;
    return h === l ? 50 : (100 * (b.close - l)) / (h - l);
  });
  const k = sma(raw, smooth);
  return { k, d: sma(k, dPeriod) };
}

export function stochRsi(values: Series, rsiPeriod = 14, stochPeriod = 14, kSmooth = 3, dSmooth = 3) {
  const r = rsi(values, rsiPeriod);
  const raw = r.map((v, i) => {
    if (v == null || i < stochPeriod - 1) return null;
    const win = r.slice(i - stochPeriod + 1, i + 1);
    if (win.some((x) => x == null)) return null;
    const nums = win as number[];
    const hi = Math.max(...nums);
    const lo = Math.min(...nums);
    return hi === lo ? 50 : (100 * (v - lo)) / (hi - lo);
  });
  const k = sma(raw, kSmooth);
  return { k, d: sma(k, dSmooth) };
}

export function cci(bars: Bar[], period = 20): Series {
  const tp = bars.map((b) => (b.high + b.low + b.close) / 3);
  const ma = sma(tp, period);
  return tp.map((v, i) => {
    const m = ma[i];
    if (m == null) return null;
    let md = 0;
    for (let j = 0; j < period; j++) md += Math.abs((tp[i - j] as number) - m);
    md /= period;
    return md === 0 ? 0 : (v - m) / (0.015 * md);
  });
}

export function williamsR(bars: Bar[], period = 14): Series {
  const hh = rollingMax(highs(bars), period);
  const ll = rollingMin(lows(bars), period);
  return bars.map((b, i) => {
    const h = hh[i];
    const l = ll[i];
    if (h == null || l == null) return null;
    return h === l ? -50 : (-100 * (h - b.close)) / (h - l);
  });
}

export function roc(values: Series, period = 12): Series {
  return values.map((v, i) => {
    const p = i >= period ? values[i - period] : null;
    return v == null || p == null || p === 0 ? null : (100 * (v - p)) / p;
  });
}

export function momentum(values: Series, period = 10): Series {
  return values.map((v, i) => {
    const p = i >= period ? values[i - period] : null;
    return v == null || p == null ? null : v - p;
  });
}

export function trix(values: Series, period = 15): Series {
  const e3 = ema(ema(ema(values, period), period), period);
  return e3.map((v, i) => {
    const p = i > 0 ? e3[i - 1] : null;
    return v == null || p == null || p === 0 ? null : (100 * (v - p)) / p;
  });
}

export function ultimateOscillator(bars: Bar[], p1 = 7, p2 = 14, p3 = 28): Series {
  const bp: number[] = [];
  const tr: number[] = [];
  bars.forEach((b, i) => {
    const pc = i > 0 ? (bars[i - 1] as Bar).close : b.close;
    bp.push(b.close - Math.min(b.low, pc));
    tr.push(Math.max(b.high, pc) - Math.min(b.low, pc));
  });
  const avg = (i: number, p: number) => {
    let s = 0;
    let t = 0;
    for (let j = i - p + 1; j <= i; j++) {
      s += bp[j] as number;
      t += tr[j] as number;
    }
    return t === 0 ? 0 : s / t;
  };
  return bars.map((_, i) => (i < p3 ? null : (100 * (4 * avg(i, p1) + 2 * avg(i, p2) + avg(i, p3))) / 7));
}

// ---------------- 出来高系 ----------------

export function obv(bars: Bar[]): Series {
  let acc = 0;
  return bars.map((b, i) => {
    if (i > 0) {
      const pc = (bars[i - 1] as Bar).close;
      if (b.close > pc) acc += b.volume;
      else if (b.close < pc) acc -= b.volume;
    }
    return acc;
  });
}

export function mfi(bars: Bar[], period = 14): Series {
  const tp = bars.map((b) => (b.high + b.low + b.close) / 3);
  return bars.map((_, i) => {
    if (i < period) return null;
    let pos = 0;
    let neg = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const flow = (tp[j] as number) * (bars[j] as Bar).volume;
      if ((tp[j] as number) > (tp[j - 1] as number)) pos += flow;
      else if ((tp[j] as number) < (tp[j - 1] as number)) neg += flow;
    }
    return neg === 0 ? 100 : 100 - 100 / (1 + pos / neg);
  });
}

const moneyFlowMultiplier = (b: Bar) => (b.high === b.low ? 0 : (b.close - b.low - (b.high - b.close)) / (b.high - b.low));

/** Accumulation/Distribution ライン */
export function adLine(bars: Bar[]): Series {
  let acc = 0;
  return bars.map((b) => {
    acc += moneyFlowMultiplier(b) * b.volume;
    return acc;
  });
}

/** チャイキン・マネーフロー */
export function cmf(bars: Bar[], period = 20): Series {
  return bars.map((_, i) => {
    if (i < period - 1) return null;
    let mfv = 0;
    let vol = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const b = bars[j] as Bar;
      mfv += moneyFlowMultiplier(b) * b.volume;
      vol += b.volume;
    }
    return vol === 0 ? 0 : mfv / vol;
  });
}

// ---------------- 変換 ----------------

/** 平均足（Heikin-Ashi）への変換 */
export function heikinAshi(bars: Bar[]): Bar[] {
  const out: Bar[] = [];
  bars.forEach((b, i) => {
    const close = (b.open + b.high + b.low + b.close) / 4;
    const prev = out[i - 1];
    const open = prev ? (prev.open + prev.close) / 2 : (b.open + b.close) / 2;
    out.push({ time: b.time, open, close, high: Math.max(b.high, open, close), low: Math.min(b.low, open, close), volume: b.volume });
  });
  return out;
}

// ---------------- レジストリ ----------------

export type IndicatorPlacement = 'overlay' | 'pane';

export interface IndicatorParam {
  key: string;
  label: string;
  default: number;
}

export interface IndicatorDef {
  id: string;
  name: string;
  placement: IndicatorPlacement;
  params: IndicatorParam[];
  /** 出力系列名 → 計算結果 */
  compute: (bars: Bar[], p: Record<string, number>) => Record<string, Series>;
  /** ペイン表示時の基準線（RSI の 30/70 など） */
  levels?: number[];
}

const P = (key: string, label: string, def: number): IndicatorParam => ({ key, label, default: def });
const num = (p: Record<string, number>, k: string) => p[k] as number;

export const INDICATORS: IndicatorDef[] = [
  { id: 'sma', name: '単純移動平均 (SMA)', placement: 'overlay', params: [P('period', '期間', 20)], compute: (b, p) => ({ sma: sma(closes(b), num(p, 'period')) }) },
  { id: 'ema', name: '指数平滑移動平均 (EMA)', placement: 'overlay', params: [P('period', '期間', 20)], compute: (b, p) => ({ ema: ema(closes(b), num(p, 'period')) }) },
  { id: 'wma', name: '加重移動平均 (WMA)', placement: 'overlay', params: [P('period', '期間', 20)], compute: (b, p) => ({ wma: wma(closes(b), num(p, 'period')) }) },
  { id: 'dema', name: '二重指数移動平均 (DEMA)', placement: 'overlay', params: [P('period', '期間', 20)], compute: (b, p) => ({ dema: dema(closes(b), num(p, 'period')) }) },
  { id: 'tema', name: '三重指数移動平均 (TEMA)', placement: 'overlay', params: [P('period', '期間', 20)], compute: (b, p) => ({ tema: tema(closes(b), num(p, 'period')) }) },
  { id: 'hma', name: 'ハル移動平均 (HMA)', placement: 'overlay', params: [P('period', '期間', 20)], compute: (b, p) => ({ hma: hma(closes(b), num(p, 'period')) }) },
  { id: 'bb', name: 'ボリンジャーバンド', placement: 'overlay', params: [P('period', '期間', 20), P('mult', 'σ', 2)], compute: (b, p) => bollinger(closes(b), num(p, 'period'), num(p, 'mult')) },
  { id: 'envelope', name: 'エンベロープ', placement: 'overlay', params: [P('period', '期間', 20), P('pct', '乖離率%', 2.5)], compute: (b, p) => envelope(closes(b), num(p, 'period'), num(p, 'pct')) },
  { id: 'keltner', name: 'ケルトナーチャネル', placement: 'overlay', params: [P('period', '期間', 20), P('mult', '倍率', 2)], compute: (b, p) => keltner(b, num(p, 'period'), num(p, 'mult')) },
  { id: 'donchian', name: 'ドンチャンチャネル', placement: 'overlay', params: [P('period', '期間', 20)], compute: (b, p) => donchian(b, num(p, 'period')) },
  { id: 'vwap', name: 'VWAP', placement: 'overlay', params: [], compute: (b) => ({ vwap: vwap(b) }) },
  { id: 'ichimoku', name: '一目均衡表', placement: 'overlay', params: [P('conv', '転換線', 9), P('base', '基準線', 26), P('spanB', '先行スパンB', 52)], compute: (b, p) => ichimoku(b, num(p, 'conv'), num(p, 'base'), num(p, 'spanB'), num(p, 'base')) },
  { id: 'psar', name: 'パラボリック SAR', placement: 'overlay', params: [P('step', 'ステップ', 0.02), P('max', '最大', 0.2)], compute: (b, p) => ({ psar: psar(b, num(p, 'step'), num(p, 'max')) }) },
  { id: 'supertrend', name: 'スーパートレンド', placement: 'overlay', params: [P('period', '期間', 10), P('mult', '倍率', 3)], compute: (b, p) => ({ supertrend: supertrend(b, num(p, 'period'), num(p, 'mult')).line }) },
  { id: 'rsi', name: 'RSI', placement: 'pane', params: [P('period', '期間', 14)], levels: [30, 70], compute: (b, p) => ({ rsi: rsi(closes(b), num(p, 'period')) }) },
  { id: 'macd', name: 'MACD', placement: 'pane', params: [P('fast', '短期', 12), P('slow', '長期', 26), P('signal', 'シグナル', 9)], levels: [0], compute: (b, p) => macd(closes(b), num(p, 'fast'), num(p, 'slow'), num(p, 'signal')) },
  { id: 'stoch', name: 'ストキャスティクス', placement: 'pane', params: [P('k', '%K', 14), P('d', '%D', 3), P('smooth', '平滑化', 3)], levels: [20, 80], compute: (b, p) => stochastic(b, num(p, 'k'), num(p, 'd'), num(p, 'smooth')) },
  { id: 'stochrsi', name: 'ストキャスティクス RSI', placement: 'pane', params: [P('rsi', 'RSI期間', 14), P('stoch', 'ストキャス期間', 14)], levels: [20, 80], compute: (b, p) => stochRsi(closes(b), num(p, 'rsi'), num(p, 'stoch')) },
  { id: 'cci', name: 'CCI', placement: 'pane', params: [P('period', '期間', 20)], levels: [-100, 100], compute: (b, p) => ({ cci: cci(b, num(p, 'period')) }) },
  { id: 'adx', name: 'ADX / DMI', placement: 'pane', params: [P('period', '期間', 14)], levels: [25], compute: (b, p) => adx(b, num(p, 'period')) },
  { id: 'aroon', name: 'アルーン', placement: 'pane', params: [P('period', '期間', 25)], compute: (b, p) => aroon(b, num(p, 'period')) },
  { id: 'atr', name: 'ATR', placement: 'pane', params: [P('period', '期間', 14)], compute: (b, p) => ({ atr: atr(b, num(p, 'period')) }) },
  { id: 'stddev', name: '標準偏差', placement: 'pane', params: [P('period', '期間', 20)], compute: (b, p) => ({ stddev: stddev(closes(b), num(p, 'period')) }) },
  { id: 'willr', name: 'ウィリアムズ %R', placement: 'pane', params: [P('period', '期間', 14)], levels: [-80, -20], compute: (b, p) => ({ willr: williamsR(b, num(p, 'period')) }) },
  { id: 'roc', name: 'ROC（変化率）', placement: 'pane', params: [P('period', '期間', 12)], levels: [0], compute: (b, p) => ({ roc: roc(closes(b), num(p, 'period')) }) },
  { id: 'momentum', name: 'モメンタム', placement: 'pane', params: [P('period', '期間', 10)], levels: [0], compute: (b, p) => ({ momentum: momentum(closes(b), num(p, 'period')) }) },
  { id: 'trix', name: 'TRIX', placement: 'pane', params: [P('period', '期間', 15)], levels: [0], compute: (b, p) => ({ trix: trix(closes(b), num(p, 'period')) }) },
  { id: 'uo', name: 'アルティメット・オシレーター', placement: 'pane', params: [], levels: [30, 70], compute: (b) => ({ uo: ultimateOscillator(b) }) },
  { id: 'obv', name: 'OBV', placement: 'pane', params: [], compute: (b) => ({ obv: obv(b) }) },
  { id: 'mfi', name: 'MFI', placement: 'pane', params: [P('period', '期間', 14)], levels: [20, 80], compute: (b, p) => ({ mfi: mfi(b, num(p, 'period')) }) },
  { id: 'ad', name: 'A/D ライン', placement: 'pane', params: [], compute: (b) => ({ ad: adLine(b) }) },
  { id: 'cmf', name: 'チャイキン・マネーフロー', placement: 'pane', params: [P('period', '期間', 20)], levels: [0], compute: (b, p) => ({ cmf: cmf(b, num(p, 'period')) }) },
  { id: 'volsma', name: '出来高移動平均', placement: 'pane', params: [P('period', '期間', 20)], compute: (b, p) => ({ volume: b.map((x) => x.volume), volsma: sma(b.map((x) => x.volume), num(p, 'period')) }) },
];

export function getIndicator(id: string): IndicatorDef | undefined {
  return INDICATORS.find((d) => d.id === id);
}

export function defaultParams(def: IndicatorDef): Record<string, number> {
  return Object.fromEntries(def.params.map((p) => [p.key, p.default]));
}
