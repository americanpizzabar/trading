import { EventEmitter } from 'node:events';
import type { Bar, BarInterval, DataSourcesInfo, Instrument, InstrumentSource, ProviderStatus, Quote } from '@atlas/shared';
import type { MarketProvider, ProviderBase } from '../providers/base';
import type { MarketDataSource, MarketSimulator } from './simulator';

export const SIM_SOURCE: InstrumentSource = { provider: 'sim', kind: 'sim', dailyOnly: false, closeOnly: false };

const SIM_STATUS: ProviderStatus = {
  id: 'sim',
  name: 'シミュレーション',
  description: '実データのない銘柄・ニュース・カレンダー（DEMO）',
  state: 'ok',
  message: null,
  lastUpdate: null,
  instruments: [],
  attribution: null,
  termsUrl: null,
};

/**
 * 実データの提供元とシミュレーターを銘柄ごとに切り替えるマーケットデータ。
 * - 実データの提供元が担当する銘柄は、その提供元の価格・足を返す（初回取得前は価格なし）
 * - 担当外・提供不可（release）になった銘柄はシミュレーターが受け持つ
 * - seq は全銘柄共通で単調増加するよう振り直す（サーバー再起動後も前回より大きくなる）
 */
export class HybridMarketData extends EventEmitter implements MarketDataSource {
  readonly instruments: Instrument[];
  private readonly latest = new Map<string, Quote>();
  private seq: number;

  constructor(
    readonly sim: MarketSimulator,
    private readonly providers: MarketProvider[],
    /** 状態表示だけを行う提供元（開示ニュースなど。起動・停止は呼び出し側） */
    private readonly extraStatus: ProviderBase[] = [],
    now: () => number = Date.now,
  ) {
    super();
    this.instruments = sim.instruments;
    this.seq = now() * 1000;

    for (const q of sim.getAllQuotes()) if (!this.owner(q.id)) this.store(q);

    sim.on('quotes', (qs: Quote[]) => {
      const out: Quote[] = [];
      for (const q of qs) if (!this.owner(q.id)) out.push(this.store(q));
      if (out.length > 0) this.emit('quotes', out);
    });

    for (const p of providers) {
      p.on('quotes', (qs: Quote[]) => {
        const out: Quote[] = [];
        for (const q of qs) if (this.owner(q.id) === p) out.push(this.store(q));
        if (out.length > 0) this.emit('quotes', out);
      });
      p.on('released', (ids: string[]) => {
        // 提供できなくなった銘柄はシミュレーターの価格に切り替える
        const out: Quote[] = [];
        for (const id of ids) {
          if (this.owner(id)) continue;
          const q = sim.getQuote(id);
          if (q) out.push(this.store(q));
        }
        if (out.length > 0) this.emit('quotes', out);
        this.emit('sources');
      });
      p.on('status', () => this.emit('sources'));
    }
    for (const p of extraStatus) p.on('status', () => this.emit('sources'));
  }

  /** 銘柄を担当する実データの提供元（なければシミュレーター担当） */
  owner(id: string): MarketProvider | null {
    for (const p of this.providers) if (p.candidates().has(id) && !p.isReleased(id)) return p;
    return null;
  }

  private store(q: Quote): Quote {
    const stamped = { ...q, seq: ++this.seq };
    this.latest.set(q.id, stamped);
    return stamped;
  }

  getQuote(id: string): Quote | undefined {
    const p = this.owner(id);
    if (p && !p.isReady(id)) return undefined;
    return this.latest.get(id);
  }

  getAllQuotes(): Quote[] {
    const out: Quote[] = [];
    for (const inst of this.instruments) {
      const q = this.getQuote(inst.id);
      if (q) out.push(q);
    }
    return out;
  }

  getBars(id: string, interval: BarInterval, limit = 500): Bar[] {
    const p = this.owner(id);
    return p ? p.getBars(id, interval, limit) : this.sim.getBars(id, interval, limit);
  }

  applyImpulse(id: string, pct: number, durationSec?: number): void {
    // 実データの銘柄はデモニュースで動かさない
    if (!this.owner(id)) this.sim.applyImpulse(id, pct, durationSec);
  }

  averageDailyVolume(id: string): number | null {
    if (!this.owner(id)) return this.sim.averageDailyVolume(id);
    const past = this.getBars(id, '1d', 21).slice(0, -1);
    if (past.length === 0) return null;
    const avg = past.reduce((a, b) => a + b.volume, 0) / past.length;
    return avg > 0 ? avg : null;
  }

  volumeFraction(id: string): number {
    return this.owner(id) ? 1 : this.sim.dayFraction();
  }

  sourceOf(id: string): InstrumentSource {
    return this.owner(id)?.candidates().get(id) ?? SIM_SOURCE;
  }

  dataSources(): DataSourcesInfo {
    const instruments: Record<string, InstrumentSource> = {};
    for (const p of this.providers) {
      for (const [id, src] of p.candidates()) if (!p.isReleased(id)) instruments[id] ??= src;
    }
    const providers = [...this.providers, ...this.extraStatus].map((p) => p.status());
    return {
      realData: providers.some((p) => p.state !== 'disabled'),
      providers: [...providers, { ...SIM_STATUS, instruments: this.instruments.filter((i) => !this.owner(i.id)).map((i) => i.id) }],
      instruments,
    };
  }

  /** テスト用: シミュレーターを 1 ステップ進める */
  step(): Quote[] {
    return this.sim.step();
  }

  start(): void {
    this.sim.start();
    for (const p of this.providers) p.start();
  }

  stop(): void {
    this.sim.stop();
    for (const p of this.providers) p.stop();
  }
}
