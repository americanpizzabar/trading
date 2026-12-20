import { describe, expect, it } from 'vitest';
import {
  INDICATORS,
  adx,
  atr,
  bollinger,
  defaultParams,
  ema,
  heikinAshi,
  ichimoku,
  macd,
  obv,
  psar,
  rsi,
  sma,
  stochastic,
  wma,
} from './indicators';
import type { Bar } from './types';

function makeBars(closes: number[]): Bar[] {
  return closes.map((c, i) => ({
    time: 1_700_000_000 + i * 86400,
    open: i === 0 ? c : (closes[i - 1] as number),
    high: Math.max(c, i === 0 ? c : (closes[i - 1] as number)) + 1,
    low: Math.min(c, i === 0 ? c : (closes[i - 1] as number)) - 1,
    close: c,
    volume: 1000 + i * 10,
  }));
}

// Wilder の RSI 原典で広く使われるサンプル系列
const WILDER = [
  44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.0,
  46.03, 46.41, 46.22, 45.64, 46.21,
];

describe('moving averages', () => {
  it('sma computes trailing mean and nulls warm-up', () => {
    expect(sma([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
  });

  it('ema seeds with SMA then smooths', () => {
    const out = ema([1, 2, 3, 4, 5], 3);
    expect(out[0]).toBeNull();
    expect(out[2]).toBeCloseTo(2);
    expect(out[3]).toBeCloseTo(3); // 4*0.5 + 2*0.5
    expect(out[4]).toBeCloseTo(4);
  });

  it('ema skips leading nulls', () => {
    const out = ema([null, null, 2, 4, 6, 8], 2);
    expect(out.slice(0, 3)).toEqual([null, null, null]);
    expect(out[3]).toBeCloseTo(3);
  });

  it('wma weights recent values more', () => {
    expect(wma([1, 2, 3], 3)[2]).toBeCloseTo((1 * 1 + 2 * 2 + 3 * 3) / 6);
  });
});

describe('oscillators', () => {
  it('rsi matches Wilder reference value', () => {
    const out = rsi(WILDER, 14);
    expect(out[13]).toBeNull();
    expect(out[14]).toBeCloseTo(70.46, 1);
    for (const v of out) if (v != null) expect(v).toBeGreaterThanOrEqual(0);
  });

  it('rsi is 100 for monotonically rising series', () => {
    const out = rsi([1, 2, 3, 4, 5, 6], 3);
    expect(out[5]).toBe(100);
  });

  it('macd histogram equals macd minus signal', () => {
    const closes = Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i / 5) * 10);
    const { macd: line, signal, histogram } = macd(closes);
    const i = 59;
    expect(histogram[i]).toBeCloseTo((line[i] as number) - (signal[i] as number));
    expect(signal[33]).not.toBeNull(); // 26 + 9 - 2
    expect(signal[32]).toBeNull();
  });

  it('stochastic stays within 0..100', () => {
    const bars = makeBars(Array.from({ length: 50 }, (_, i) => 100 + Math.cos(i / 3) * 5));
    const { k, d } = stochastic(bars);
    for (const v of [...k, ...d]) {
      if (v == null) continue;
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(100);
    }
  });
});

describe('volatility & trend', () => {
  it('bollinger bands are symmetric around the middle', () => {
    const closes = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const { middle, upper, lower } = bollinger(closes, 5, 2);
    const i = 9;
    expect((upper[i] as number) - (middle[i] as number)).toBeCloseTo((middle[i] as number) - (lower[i] as number));
    expect(middle[i]).toBeCloseTo(8);
  });

  it('atr is positive once warmed up', () => {
    const bars = makeBars(Array.from({ length: 30 }, (_, i) => 100 + i));
    const out = atr(bars, 14);
    expect(out[12]).toBeNull();
    expect(out[13]).toBeGreaterThan(0);
  });

  it('adx shows strong trend for linear series', () => {
    const bars = makeBars(Array.from({ length: 80 }, (_, i) => 100 + i * 2));
    const { adx: a, plusDI, minusDI } = adx(bars, 14);
    expect(a[79]).toBeGreaterThan(25);
    expect(plusDI[79] as number).toBeGreaterThan(minusDI[79] as number);
  });

  it('psar stays below price in an uptrend', () => {
    const bars = makeBars(Array.from({ length: 40 }, (_, i) => 100 + i));
    const out = psar(bars);
    expect(out[39] as number).toBeLessThan((bars[39] as Bar).low);
  });

  it('ichimoku shifts senkou spans forward and chikou backward', () => {
    const bars = makeBars(Array.from({ length: 120 }, (_, i) => 100 + Math.sin(i / 7) * 10));
    const r = ichimoku(bars);
    expect(r.senkouA[50]).toBeNull(); // tenkan/kijun ready at 25, + 26 shift = 51
    expect(r.senkouA[51]).not.toBeNull();
    expect(r.chikou[0]).toBe((bars[26] as Bar).close);
    expect(r.chikou[119]).toBeNull();
  });
});

describe('volume & transforms', () => {
  it('obv accumulates volume by direction', () => {
    const bars = makeBars([10, 11, 10, 10]);
    expect(obv(bars)).toEqual([0, 1010, 1010 - 1020, 1010 - 1020]);
  });

  it('heikinAshi keeps highs/lows enveloping open/close', () => {
    const ha = heikinAshi(makeBars([10, 12, 11, 13, 15]));
    for (const b of ha) {
      expect(b.high).toBeGreaterThanOrEqual(Math.max(b.open, b.close));
      expect(b.low).toBeLessThanOrEqual(Math.min(b.open, b.close));
    }
  });
});

describe('registry', () => {
  it('provides at least 30 indicators, each computing aligned output', () => {
    expect(INDICATORS.length).toBeGreaterThanOrEqual(30);
    const bars = makeBars(Array.from({ length: 150 }, (_, i) => 100 + Math.sin(i / 6) * 8 + i * 0.1));
    for (const def of INDICATORS) {
      const out = def.compute(bars, defaultParams(def));
      for (const [name, series] of Object.entries(out)) {
        expect(series.length, `${def.id}.${name}`).toBe(bars.length);
        expect(series.some((v) => v != null && Number.isFinite(v)), `${def.id}.${name} has values`).toBe(true);
      }
    }
  });

  it('has unique ids', () => {
    expect(new Set(INDICATORS.map((d) => d.id)).size).toBe(INDICATORS.length);
  });
});
