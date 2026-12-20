import {
  getInstrument,
  isMarketOpen,
  matchesConditions,
  rsi,
  type Fundamentals,
  type HeatmapNode,
  type Instrument,
  type MarketSentiment,
  type Region,
  type ScreenerCondition,
  type ScreenerRow,
  type WorldMarket,
} from '@atlas/shared';
import { Rng } from '../lib/rng';
import type { NewsStore } from '../news/store';
import type { MarketDataSource } from './simulator';

// マーケット分析（ヒートマップ、世界市場、センチメント、スクリーナー、ファンダメンタルズ）

const NET_MARGIN: Record<string, number> = {
  情報技術: 0.25,
  コミュニケーション: 0.22,
  金融: 0.2,
  銀行業: 0.2,
  ヘルスケア: 0.15,
  医薬品: 0.15,
  エネルギー: 0.1,
  生活必需品: 0.06,
  一般消費財: 0.07,
  小売業: 0.08,
};

export class MarketAnalytics {
  constructor(
    private readonly market: MarketDataSource,
    private readonly news: NewsStore,
    private readonly now: () => number = Date.now,
  ) {}

  heatmap(region: Region): HeatmapNode {
    const sectors = new Map<string, HeatmapNode[]>();
    for (const inst of this.market.instruments) {
      if (inst.assetClass !== 'equity' || inst.region !== region) continue;
      const q = this.market.getQuote(inst.id);
      const list = sectors.get(inst.sector ?? 'その他') ?? [];
      list.push({ name: inst.nameJa, value: inst.marketCapUsdBn ?? 1, changePct: q?.changePct ?? 0, instrumentId: inst.id });
      sectors.set(inst.sector ?? 'その他', list);
    }
    const children: HeatmapNode[] = [...sectors.entries()].map(([name, kids]) => {
      const value = kids.reduce((a, k) => a + k.value, 0);
      const changePct = kids.reduce((a, k) => a + k.value * (k.changePct ?? 0), 0) / value;
      return { name, value, changePct: Math.round(changePct * 100) / 100, children: kids };
    });
    return { name: region, value: children.reduce((a, c) => a + c.value, 0), children };
  }

  world(): WorldMarket[] {
    const now = new Date(this.now());
    return this.market.instruments
      .filter((i) => i.assetClass === 'index' && i.geo)
      .map((i) => {
        const q = this.market.getQuote(i.id);
        const geo = i.geo as NonNullable<Instrument['geo']>;
        return {
          instrumentId: i.id,
          nameJa: i.nameJa,
          country: i.country,
          isoNumeric: geo.isoNumeric,
          lat: geo.lat,
          lon: geo.lon,
          last: q?.last ?? i.basePrice,
          changePct: q?.changePct ?? 0,
          isOpen: isMarketOpen(i.hours, now),
        };
      });
  }

  /** 恐怖・強欲指数風の独自センチメント（0〜100） */
  sentiment(): MarketSentiment {
    const equities = this.market.instruments.filter((i) => i.assetClass === 'equity');
    const quotes = equities.map((i) => this.market.getQuote(i.id)).filter((q) => q != null);
    const breadth = quotes.length ? (quotes.filter((q) => q.changePct > 0).length / quotes.length) * 100 : 50;

    const momentumOf = (id: string) => {
      const closes = this.market.getBars(id, '1d', 60).map((b) => b.close);
      if (closes.length < 20) return 50;
      const last = closes[closes.length - 1] as number;
      const ma = closes.slice(-20).reduce((a, b) => a + b, 0) / 20;
      return clamp(50 + ((last / ma - 1) * 100) * 10);
    };
    const momentum = (momentumOf('SPX') + momentumOf('NKY')) / 2;

    const realizedVol = (id: string, n: number) => {
      const closes = this.market.getBars(id, '1d', n + 1).map((b) => b.close);
      const rets = closes.slice(1).map((c, i) => Math.log(c / (closes[i] as number)));
      const mean = rets.reduce((a, b) => a + b, 0) / Math.max(1, rets.length);
      return Math.sqrt(rets.reduce((a, r) => a + (r - mean) ** 2, 0) / Math.max(1, rets.length - 1));
    };
    const volRatio = realizedVol('SPX', 20) / Math.max(1e-9, realizedVol('SPX', 250));
    const volatility = clamp(100 - (volRatio - 0.5) * 100);

    const spx = this.market.getQuote('SPX')?.changePct ?? 0;
    const gold = this.market.getQuote('GOLD')?.changePct ?? 0;
    const safeHaven = clamp(50 + (spx - gold) * 15);

    const newsAvg = this.news.overallSentiment(this.now() - 24 * 3_600_000) ?? 0;
    const newsScore = clamp(50 + newsAvg * 100);

    const components = [
      { name: '騰落銘柄比率', score: Math.round(breadth) },
      { name: '株価モメンタム', score: Math.round(momentum) },
      { name: 'ボラティリティ', score: Math.round(volatility) },
      { name: '安全資産需要', score: Math.round(safeHaven) },
      { name: 'ニュースセンチメント', score: Math.round(newsScore) },
    ];
    const score = Math.round(components.reduce((a, c) => a + c.score, 0) / components.length);
    const label = score < 25 ? '極度の恐怖' : score < 45 ? '恐怖' : score <= 55 ? '中立' : score <= 75 ? '強欲' : '極度の強欲';
    return { score, label, components };
  }

  screenerRows(): ScreenerRow[] {
    const since = this.now() - 24 * 3_600_000;
    const rows: ScreenerRow[] = [];
    for (const inst of this.market.instruments) {
      const q = this.market.getQuote(inst.id);
      // 実データの初回取得前など、価格がまだない銘柄は対象外
      if (!q) continue;
      const frac = this.market.volumeFraction(inst.id);
      const daily = this.market.getBars(inst.id, '1d', 260);
      const closes = daily.map((b) => b.close);
      const r = rsi(closes, 14);
      const high52 = Math.max(...daily.slice(-252).map((b) => b.high));
      const avgVol = this.market.averageDailyVolume(inst.id);
      const last = q.last;
      rows.push({
        instrumentId: inst.id,
        symbol: inst.symbol,
        nameJa: inst.nameJa,
        region: inst.region,
        sector: inst.sector ?? null,
        assetClass: inst.assetClass,
        last,
        changePct: q.changePct,
        per: inst.per ?? null,
        pbr: inst.pbr ?? null,
        dividendYield: inst.dividendYield ?? null,
        marketCapUsdBn: inst.marketCapUsdBn ?? null,
        rsi14: round2(r[r.length - 1] ?? null),
        volumeRatio: avgVol ? round2(q.volume / (avgVol * frac)) : null,
        newsSentiment: this.news.averageSentiment(inst.id, since),
        distFrom52wHigh: Number.isFinite(high52) && high52 > 0 ? round2((last / high52 - 1) * 100) : null,
      });
    }
    return rows;
  }

  screen(conditions: ScreenerCondition[], sort?: { field: keyof ScreenerRow; dir: 'asc' | 'desc' }, limit = 100): ScreenerRow[] {
    const rows = this.screenerRows().filter((r) => matchesConditions(r, conditions));
    if (sort) {
      const dir = sort.dir === 'asc' ? 1 : -1;
      rows.sort((a, b) => {
        const x = a[sort.field];
        const y = b[sort.field];
        if (x == null) return 1;
        if (y == null) return -1;
        return (x < y ? -1 : x > y ? 1 : 0) * dir;
      });
    }
    return rows.slice(0, limit);
  }

  /** デモ用の決定的なファンダメンタルズ（銘柄 ID からシード） */
  fundamentals(id: string): Fundamentals | null {
    const inst = getInstrument(id);
    if (!inst || inst.assetClass !== 'equity') return null;
    const rng = new Rng(hash(id));
    const fx = inst.currency === 'JPY' ? 152 : 1;
    const marketCap = (inst.marketCapUsdBn ?? 10) * 1e9 * fx;
    const margin = NET_MARGIN[inst.sector ?? ''] ?? 0.08;
    const netIncome = inst.per ? marketCap / inst.per : marketCap * 0.01;
    const revenue = netIncome / margin;
    const years: Fundamentals['financials'] = [];
    let rev = revenue;
    const thisYear = new Date(this.now()).getUTCFullYear();
    for (let y = thisYear - 1; y >= thisYear - 10; y--) {
      const m = margin * (1 + rng.normal() * 0.15);
      years.unshift({ year: y, revenue: Math.round(rev), operatingIncome: Math.round(rev * m * 1.4), netIncome: Math.round(rev * m) });
      rev = rev / (1 + 0.06 + rng.normal() * 0.07);
    }
    const daily = this.market.getBars(id, '1d', 252);
    const last = this.market.getQuote(id)?.last ?? inst.basePrice;
    return {
      instrumentId: id,
      currency: inst.currency,
      marketCap: Math.round((marketCap * last) / inst.basePrice),
      per: inst.per ?? null,
      pbr: inst.pbr ?? null,
      dividendYield: inst.dividendYield ?? null,
      roe: inst.per && inst.pbr ? round2((inst.pbr / inst.per) * 100) : null,
      eps: inst.per ? round2(inst.basePrice / inst.per) : null,
      // 日足が未取得（実データの初回読み込み中など）の場合は現在値で代用する
      week52High: daily.length > 0 ? Math.max(...daily.map((b) => b.high)) : last,
      week52Low: daily.length > 0 ? Math.min(...daily.map((b) => b.low)) : last,
      financials: years,
    };
  }
}

function clamp(v: number): number {
  return Math.max(0, Math.min(100, v));
}

function round2(v: number | null): number | null {
  return v == null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100;
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
