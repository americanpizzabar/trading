import { Emitter } from '../lib/emitter';
import type { EarningsEvent, EconomicEvent, Instrument } from '@atlas/shared';
import { newId, type Rng } from '../lib/rng';
import { background, type Timer } from '../lib/timers';
import type { GeneratedNews, PriceEffect } from '../news/generator';
import type { DemoNewsGenerator } from '../news/generator';

// 経済指標カレンダー・決算カレンダー（仕様書 4.1.4）
// デモ用に予定を生成し、発表時刻になったら結果を確定させてイベントとニュースを出す。

interface IndicatorDef {
  country: string;
  name: string;
  importance: 1 | 2 | 3;
  unit: string;
  base: number;
  sd: number;
  /** 発表時刻（UTC 時:分） */
  utc: [number, number];
  /** 予想を上回った場合の価格インパクト（pct） */
  effects: Array<[string, number]>;
  headline: (actual: string, forecast: string) => string;
}

const INDICATORS: IndicatorDef[] = [
  { country: 'US', name: '消費者物価指数 (CPI) 前年比', importance: 3, unit: '%', base: 2.9, sd: 0.15, utc: [13, 30], effects: [['US10Y', 1.5], ['SPX', -0.6], ['USDJPY', 0.5]], headline: (a, f) => `米CPI、前年比${a}%（予想${f}%）` },
  { country: 'US', name: '非農業部門雇用者数', importance: 3, unit: '千人', base: 160, sd: 40, utc: [13, 30], effects: [['US10Y', 1.2], ['USDJPY', 0.5]], headline: (a, f) => `米雇用者数、${a}千人増（予想${f}千人）` },
  { country: 'US', name: 'FOMC 政策金利', importance: 3, unit: '%', base: 4.0, sd: 0, utc: [19, 0], effects: [['SPX', -0.5], ['US10Y', 1.0]], headline: (a) => `FOMC、政策金利を${a}%に決定` },
  { country: 'US', name: '小売売上高 前月比', importance: 2, unit: '%', base: 0.3, sd: 0.3, utc: [13, 30], effects: [['SPX', 0.3], ['US10Y', 0.5]], headline: (a, f) => `米小売売上高、前月比${a}%（予想${f}%）` },
  { country: 'US', name: 'ISM 製造業景況指数', importance: 2, unit: 'pt', base: 49.5, sd: 1.2, utc: [15, 0], effects: [['SPX', 0.4], ['COPPER', 0.5]], headline: (a, f) => `米ISM製造業、${a}（予想${f}）` },
  { country: 'US', name: '新規失業保険申請件数', importance: 2, unit: '千件', base: 225, sd: 12, utc: [13, 30], effects: [['US10Y', -0.6]], headline: (a, f) => `米新規失業保険申請、${a}千件（予想${f}千件）` },
  { country: 'JP', name: '日銀 政策金利', importance: 3, unit: '%', base: 0.75, sd: 0, utc: [3, 0], effects: [['USDJPY', -0.5], ['8306.T', 1.0]], headline: (a) => `日銀、政策金利を${a}%に決定` },
  { country: 'JP', name: '全国消費者物価指数 (コア)', importance: 2, unit: '%', base: 2.4, sd: 0.15, utc: [23, 30], effects: [['JP10Y', 1.0], ['USDJPY', -0.3]], headline: (a, f) => `全国コアCPI、${a}%（予想${f}%）` },
  { country: 'JP', name: '日銀短観 大企業製造業', importance: 3, unit: 'pt', base: 13, sd: 2, utc: [23, 50], effects: [['NKY', 0.5]], headline: (a, f) => `日銀短観、大企業製造業DIは${a}（予想${f}）` },
  { country: 'JP', name: '貿易収支', importance: 1, unit: '億円', base: -3500, sd: 1500, utc: [23, 50], effects: [['USDJPY', -0.2]], headline: (a, f) => `貿易収支、${a}億円（予想${f}億円）` },
  { country: 'EU', name: 'ECB 政策金利', importance: 3, unit: '%', base: 2.0, sd: 0, utc: [12, 15], effects: [['EURUSD', 0.5], ['DAX', -0.4]], headline: (a) => `ECB、政策金利を${a}%に決定` },
  { country: 'EU', name: 'ユーロ圏 HICP 前年比', importance: 2, unit: '%', base: 2.1, sd: 0.1, utc: [10, 0], effects: [['EURUSD', 0.3], ['DE10Y', 1.0]], headline: (a, f) => `ユーロ圏HICP、${a}%（予想${f}%）` },
  { country: 'CN', name: '製造業 PMI', importance: 2, unit: 'pt', base: 49.8, sd: 0.6, utc: [1, 30], effects: [['HSI', 0.8], ['COPPER', 0.8]], headline: (a, f) => `中国製造業PMI、${a}（予想${f}）` },
  { country: 'GB', name: '英 消費者物価指数 前年比', importance: 2, unit: '%', base: 2.8, sd: 0.15, utc: [7, 0], effects: [['GBPUSD', 0.4]], headline: (a, f) => `英CPI、${a}%（予想${f}%）` },
];

const round1 = (v: number) => Math.round(v * 10) / 10;

export interface CalendarDeps {
  rng: Rng;
  instruments: Instrument[];
  generator: DemoNewsGenerator;
  /** 発表時にニュースと価格インパクトを出すためのコールバック */
  publish: (news: GeneratedNews) => void;
  now?: () => number;
}

export class CalendarService extends Emitter {
  private economic: EconomicEvent[] = [];
  private earnings: EarningsEvent[] = [];
  private readonly defs = new Map<string, IndicatorDef>();
  private timer: Timer | null = null;
  private readonly now: () => number;

  constructor(private readonly deps: CalendarDeps) {
    super();
    this.now = deps.now ?? Date.now;
    this.generate();
  }

  private generate(): void {
    const { rng } = this.deps;
    const now = this.now();
    const dayMs = 86_400_000;
    const today = Math.floor(now / dayMs) * dayMs;

    // 過去 3 日〜7 日先まで、1 日 4〜6 件の指標
    for (let d = -3; d <= 7; d++) {
      const dayStart = today + d * dayMs;
      const dow = new Date(dayStart).getUTCDay();
      if (dow === 0 || dow === 6) continue;
      const picks = new Set<number>();
      const n = rng.int(4, 6);
      while (picks.size < n) picks.add(rng.int(0, INDICATORS.length - 1));
      for (const idx of picks) this.addEvent(INDICATORS[idx] as IndicatorDef, dayStart + ((INDICATORS[idx] as IndicatorDef).utc[0] * 60 + (INDICATORS[idx] as IndicatorDef).utc[1]) * 60_000, now);
    }
    // デモ：起動後数分以内に発表される指標（発表時のアニメーション確認用）
    for (const [i, minutes] of [[0, 1.5], [1, 4], [3, 7]] as const) {
      this.addEvent(INDICATORS[i] as IndicatorDef, now + minutes * 60_000, now);
    }
    this.economic.sort((a, b) => a.scheduledAt - b.scheduledAt);

    // 決算カレンダー：各銘柄 -10〜+20 日
    for (const inst of this.deps.instruments.filter((i) => i.assetClass === 'equity')) {
      const scheduledAt = today + rng.int(-10, 20) * dayMs + (inst.region === 'JP' ? 6 : 21) * 3_600_000;
      this.addEarnings(inst, scheduledAt, now);
    }
    // デモ：起動後数分以内の決算発表
    const demoEarnings = this.deps.instruments.filter((i) => ['NVDA.US', '7203.T'].includes(i.id));
    demoEarnings.forEach((inst, k) => {
      this.earnings = this.earnings.filter((e) => e.instrumentId !== inst.id);
      this.addEarnings(inst, now + (2.5 + k * 3) * 60_000, now);
    });
    this.earnings.sort((a, b) => a.scheduledAt - b.scheduledAt);
  }

  private addEvent(def: IndicatorDef, scheduledAt: number, now: number): void {
    const { rng } = this.deps;
    const decimals = def.unit === '千人' || def.unit === '千件' || def.unit === '億円' ? 0 : def.unit === 'pt' ? 1 : 1;
    const r = (v: number) => (decimals === 0 ? Math.round(v) : round1(v));
    const forecast = r(def.base + rng.normal() * def.sd * 0.5);
    const previous = r(def.base + rng.normal() * def.sd);
    const ev: EconomicEvent = {
      id: newId('eco'),
      country: def.country,
      name: def.name,
      importance: def.importance,
      scheduledAt,
      unit: def.unit,
      forecast,
      previous,
      actual: scheduledAt <= now ? r(forecast + rng.normal() * def.sd) : null,
    };
    this.defs.set(ev.id, def);
    this.economic.push(ev);
  }

  private addEarnings(inst: Instrument, scheduledAt: number, now: number): void {
    const { rng } = this.deps;
    const eps = inst.per ? inst.basePrice / inst.per / 4 : inst.basePrice * 0.005;
    const epsEstimate = Math.round(eps * 100) / 100;
    const shares = ((inst.marketCapUsdBn ?? 10) * 1e9 * (inst.currency === 'JPY' ? 152 : 1)) / inst.basePrice;
    const revenueEstimate = Math.round((eps * shares) / 0.1 / 1e8) * 1e8;
    const released = scheduledAt <= now;
    const surprise = rng.normal() * 8;
    this.earnings.push({
      id: newId('ern'),
      instrumentId: inst.id,
      scheduledAt,
      fiscalPeriod: rng.pick(['Q1', 'Q2', 'Q3', 'Q4']),
      epsEstimate,
      epsActual: released ? Math.round(epsEstimate * (1 + surprise / 100) * 100) / 100 : null,
      revenueEstimate,
      revenueActual: released ? Math.round(revenueEstimate * (1 + surprise / 300)) : null,
      surprisePct: released ? Math.round(surprise * 10) / 10 : null,
    });
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), 1_000);
    background(this.timer);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** 発表時刻を過ぎた予定を確定させる（テストから呼べるよう public） */
  tick(): void {
    const now = this.now();
    for (const ev of this.economic) {
      if (ev.actual !== null || ev.scheduledAt > now) continue;
      this.releaseEconomic(ev);
    }
    for (const ev of this.earnings) {
      if (ev.epsActual !== null || ev.scheduledAt > now) continue;
      this.releaseEarnings(ev);
    }
  }

  private releaseEconomic(ev: EconomicEvent): void {
    const def = this.defs.get(ev.id);
    const { rng } = this.deps;
    const sd = def?.sd ?? 0.1;
    const forecast = ev.forecast ?? 0;
    const raw = forecast + rng.normal() * sd;
    ev.actual = ev.unit === '千人' || ev.unit === '千件' || ev.unit === '億円' ? Math.round(raw) : round1(raw);
    this.emit('economic', { ...ev });
    if (!def) return;
    const surprise = sd === 0 ? 0 : (ev.actual - forecast) / sd;
    const effects: PriceEffect[] = def.effects.map(([id, pct]) => ({ instrumentId: id, pct: pct * Math.max(-2, Math.min(2, surprise)) }));
    const headline = def.headline(String(ev.actual), String(forecast));
    const tone = surprise > 0.3 ? '市場予想を上回った。' : surprise < -0.3 ? '市場予想を下回った。' : 'ほぼ市場予想通りとなった。';
    const article = this.deps.generator.makeArticle(
      'ja',
      headline,
      `${ev.name}が発表され、結果は${ev.actual}${ev.unit}となった。予想は${forecast}${ev.unit}、前回は${ev.previous}${ev.unit}。${tone}`,
      ev.importance === 3 ? 'FLASH' : 'BREAKING',
      ['経済指標'],
      [ev.country === 'US' ? 'US' : ev.country === 'JP' ? 'JP' : ev.country === 'CN' ? 'ASIA' : 'EU'],
    );
    this.deps.publish({ article, effects });
  }

  private releaseEarnings(ev: EarningsEvent): void {
    const inst = this.deps.instruments.find((i) => i.id === ev.instrumentId);
    const { rng } = this.deps;
    const surprise = Math.round(rng.normal() * 80) / 10;
    ev.surprisePct = surprise;
    ev.epsActual = Math.round(ev.epsEstimate * (1 + surprise / 100) * 100) / 100;
    ev.revenueActual = Math.round(ev.revenueEstimate * (1 + surprise / 300));
    this.emit('earnings', { ...ev });
    if (!inst) return;
    const beat = surprise >= 0;
    const article = this.deps.generator.makeArticle(
      'ja',
      `${inst.nameJa}、${ev.fiscalPeriod}決算 EPSは${ev.epsActual}（予想${ev.epsEstimate}）${beat ? ' 市場予想を上回る' : ' 市場予想を下回る'}`,
      `${inst.nameJa}（${inst.symbol}）は${ev.fiscalPeriod}決算を発表した。1株利益は${ev.epsActual}で、市場予想の${ev.epsEstimate}を${beat ? '上回った' : '下回った'}。サプライズ率は${surprise}%。`,
      Math.abs(surprise) > 5 ? 'BREAKING' : 'NORMAL',
      ['決算'],
      [inst.region],
    );
    this.deps.publish({ article, effects: [{ instrumentId: inst.id, pct: surprise * 0.5 * (inst.volatility / 0.3) }] });
  }

  getEconomic(from?: number, to?: number, country?: string): EconomicEvent[] {
    return this.economic.filter(
      (e) => (from === undefined || e.scheduledAt >= from) && (to === undefined || e.scheduledAt <= to) && (!country || e.country === country),
    );
  }

  getEarnings(from?: number, to?: number): EarningsEvent[] {
    return this.earnings.filter((e) => (from === undefined || e.scheduledAt >= from) && (to === undefined || e.scheduledAt <= to));
  }
}
