import { describe, expect, it, vi } from 'vitest';
import { INSTRUMENTS, type Bar, type BarInterval, type InstrumentSource, type Quote } from '@atlas/shared';
import { DisabledProvider, MarketProvider } from '../providers/base';
import { buildQuote } from '../providers/barstore';
import { HybridMarketData } from './hybrid';
import { MarketSimulator } from './simulator';

class FakeProvider extends MarketProvider {
  readonly id = 'coinbase' as const;
  readonly name = 'Fake';
  readonly description = 'fake';
  private readonly src = new Map<string, InstrumentSource>(
    ['BTCUSD', 'ETHUSD'].map((id) => [id, { provider: 'coinbase', kind: 'realtime', dailyOnly: false, closeOnly: false, ref: id }]),
  );
  private readonly quotes = new Map<string, Quote>();

  candidates() {
    return this.src;
  }
  isReady(id: string) {
    return this.quotes.has(id);
  }
  getQuote(id: string) {
    return this.quotes.get(id);
  }
  getBars(_id: string, interval: BarInterval): Bar[] {
    if (interval !== '1d') return [];
    return [100, 300, 999].map((volume, i) => ({ time: i * 86_400, open: 1, high: 1, low: 1, close: 1, volume }));
  }
  start() {
    this.setState('ok');
  }
  stop() {}
  push(id: string, last: number) {
    const q = buildQuote({ id, decimals: 2, ts: Date.now(), last, prevClose: last - 1 });
    this.quotes.set(id, q);
    this.emit('quotes', [q]);
  }
  drop(id: string) {
    this.release([id], 'gone');
  }
}

function setup() {
  const sim = new MarketSimulator(INSTRUMENTS, { seed: 7, speed: 10, historyDays: 30, now: () => Date.UTC(2026, 11, 18, 2) });
  const provider = new FakeProvider();
  const hybrid = new HybridMarketData(sim, [provider], [], () => 1_000);
  const emitted: Quote[] = [];
  hybrid.on('quotes', (qs: Quote[]) => emitted.push(...qs));
  return { sim, provider, hybrid, emitted };
}

describe('HybridMarketData', () => {
  it('hides real instruments until their provider has data and keeps simulated ones flowing', () => {
    const { hybrid, emitted } = setup();
    expect(hybrid.getQuote('BTCUSD')).toBeUndefined();
    expect(hybrid.getQuote('USDJPY')).toBeDefined();
    expect(hybrid.getAllQuotes().some((q) => q.id === 'BTCUSD')).toBe(false);
    hybrid.step();
    expect(emitted.length).toBeGreaterThan(0);
    expect(emitted.some((q) => q.id === 'BTCUSD' || q.id === 'ETHUSD')).toBe(false);
  });

  it('routes provider quotes with a single increasing sequence', () => {
    const { hybrid, provider, emitted } = setup();
    hybrid.step();
    provider.push('BTCUSD', 47_000);
    hybrid.step();
    const btc = hybrid.getQuote('BTCUSD');
    expect(btc).toMatchObject({ last: 47_000, prevClose: 46_999 });
    expect(btc!.seq).toBeGreaterThan(1_000_000);
    const seqs = emitted.map((q) => q.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(new Set(seqs).size).toBe(seqs.length);
    expect(hybrid.sourceOf('BTCUSD')).toMatchObject({ provider: 'coinbase', kind: 'realtime' });
    expect(hybrid.sourceOf('USDJPY')).toMatchObject({ provider: 'sim' });
  });

  it('hands released instruments back to the simulator', () => {
    const { hybrid, provider } = setup();
    const onSources = vi.fn();
    hybrid.on('sources', onSources);
    provider.drop('ETHUSD');
    expect(onSources).toHaveBeenCalled();
    expect(hybrid.owner('ETHUSD')).toBeNull();
    expect(hybrid.getQuote('ETHUSD')).toBeDefined();
    const info = hybrid.dataSources();
    expect(Object.keys(info.instruments)).toEqual(['BTCUSD']);
    expect(info.providers.find((p) => p.id === 'sim')?.instruments).toContain('ETHUSD');
  });

  it('does not move real instruments with demo impulses and uses daily bars for volume stats', () => {
    const { hybrid, sim } = setup();
    const impulse = vi.spyOn(sim, 'applyImpulse');
    hybrid.applyImpulse('BTCUSD', 2);
    hybrid.applyImpulse('USDJPY', 2);
    expect(impulse).toHaveBeenCalledTimes(1);
    expect(impulse).toHaveBeenCalledWith('USDJPY', 2, undefined);
    expect(hybrid.averageDailyVolume('BTCUSD')).toBe(200);
    expect(hybrid.volumeFraction('BTCUSD')).toBe(1);
    expect(hybrid.getBars('BTCUSD', '1m', 10)).toEqual([]);
  });

  it('reports real data only when a provider is enabled', () => {
    const sim = new MarketSimulator(INSTRUMENTS, { seed: 1, speed: 10, historyDays: 5 });
    const off = new HybridMarketData(sim, [], [new DisabledProvider('fred', 'FRED', 'x', 'FRED_API_KEY を設定')]);
    const info = off.dataSources();
    expect(info.realData).toBe(false);
    expect(info.providers.map((p) => [p.id, p.state])).toEqual([
      ['fred', 'disabled'],
      ['sim', 'ok'],
    ]);
    expect(setup().hybrid.dataSources().realData).toBe(true);
  });
});
