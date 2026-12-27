import { describe, expect, it } from 'vitest';
import { INSTRUMENTS } from '@atlas/shared';
import { aggregate, weekStart } from './bars';
import { MarketSimulator } from './simulator';

const NOW = Date.UTC(2026, 11, 21, 3, 15, 30); // 月曜 12:15 JST
const fixedNow = () => NOW;

function sim(seed = 7, now = fixedNow) {
  return new MarketSimulator(INSTRUMENTS, { seed, speed: 10, historyDays: 300, now });
}

describe('MarketSimulator', () => {
  it('is deterministic for a given seed', () => {
    const a = sim(1);
    const b = sim(1);
    expect(a.getQuote('7203.T')).toEqual(b.getQuote('7203.T'));
    expect(a.step()).toEqual(b.step());
    expect(sim(2).getQuote('7203.T')?.last).not.toBe(a.getQuote('7203.T')?.last);
  });

  it('builds history: ~300 daily bars plus intraday minute bars ending now', () => {
    const s = sim();
    const daily = s.getBars('AAPL.US', '1d', 1000);
    expect(daily.length).toBeGreaterThanOrEqual(300);
    const minute = s.getBars('AAPL.US', '1m', 5000);
    const last = minute[minute.length - 1];
    expect(last?.time).toBe(Math.floor(NOW / 60_000) * 60);
    for (const b of daily) {
      expect(b.high).toBeGreaterThanOrEqual(Math.max(b.open, b.close));
      expect(b.low).toBeLessThanOrEqual(Math.min(b.open, b.close));
    }
    // 日足の時刻は昇順
    for (let i = 1; i < daily.length; i++) expect(daily[i]!.time).toBeGreaterThan(daily[i - 1]!.time);
  });

  it('skips weekends for equities but not crypto', () => {
    const s = sim();
    const dow = (t: number) => new Date(t * 1000).getUTCDay();
    const older = s.getBars('7203.T', '1d', 1000).slice(0, -2);
    expect(older.every((b) => dow(b.time) !== 0 && dow(b.time) !== 6)).toBe(true);
    expect(s.getBars('BTCUSD', '1d', 1000).slice(0, -2).some((b) => dow(b.time) === 0)).toBe(true);
  });

  it('quote change is consistent with prevClose', () => {
    const s = sim();
    for (const q of s.getAllQuotes()) {
      expect(q.change).toBeCloseTo(q.last - q.prevClose, 4);
      expect(q.bid).toBeLessThanOrEqual(q.last);
      expect(q.ask).toBeGreaterThanOrEqual(q.last);
    }
  });

  it('step emits updated quotes and updates the current bar', () => {
    let t = NOW;
    const s = sim(3, () => t);
    const received: number[] = [];
    s.on('quotes', (qs) => received.push(qs.length));
    for (let i = 0; i < 10; i++) {
      t += 250;
      s.step();
    }
    expect(received.length).toBe(10);
    const q = s.getQuote('USDJPY')!;
    const lastBar = s.getBars('USDJPY', '1m', 1)[0]!;
    expect(lastBar.close).toBe(q.last);
  });

  it('applyImpulse moves the price in the requested direction', () => {
    let t = NOW;
    const up = sim(5, () => t);
    const before = up.getQuote('NVDA.US')!.last;
    up.applyImpulse('NVDA.US', 10, 5);
    for (let i = 0; i < 20; i++) {
      t += 250;
      up.step();
    }
    expect(up.getQuote('NVDA.US')!.last).toBeGreaterThan(before * 1.05);
  });

  it('averageDailyVolume is positive', () => {
    expect(sim().averageDailyVolume('7203.T')).toBeGreaterThan(0);
  });
});

describe('bar aggregation', () => {
  it('aggregates minute bars into 5-minute bars', () => {
    const minute = Array.from({ length: 10 }, (_, i) => ({ time: 600 + i * 60, open: i, high: i + 1, low: i - 1, close: i + 0.5, volume: 10 }));
    const out = aggregate(minute, (t) => Math.floor(t / 300) * 300);
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual({ time: 600, open: 0, high: 5, low: -1, close: 4.5, volume: 50 });
  });

  it('weekStart returns Monday 00:00 UTC', () => {
    const wed = Date.UTC(2026, 11, 23, 10) / 1000;
    expect(new Date(weekStart(wed) * 1000).toISOString()).toBe('2026-12-21T00:00:00.000Z');
  });
});
