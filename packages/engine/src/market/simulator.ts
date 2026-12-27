import { Emitter } from '../lib/emitter';
import { isMarketOpen, type Bar, type BarInterval, type Instrument, type Quote } from '@atlas/shared';
import { hash32 } from '../lib/hash';
import { Rng } from '../lib/rng';
import { background, type Timer } from '../lib/timers';
import { BarSeries, dayStart } from './bars';

/**
 * マーケットデータソースの共通インターフェース。
 * MVP ではシミュレーターが実装するが、実データフィード（取引所・ベンダー）に差し替え可能にする。
 */
export interface MarketDataSource extends Emitter {
  readonly instruments: Instrument[];
  getQuote(id: string): Quote | undefined;
  getAllQuotes(): Quote[];
  getBars(id: string, interval: BarInterval, limit?: number): Bar[];
  /** ニュース等のイベントによる価格インパクト（シミュレーター専用、実データでは no-op） */
  applyImpulse(id: string, pct: number, durationSec?: number): void;
  /** 平均日次出来高（直近 20 日、当日除く） */
  averageDailyVolume(id: string): number | null;
  /** 出来高倍率の正規化係数（当日の経過割合。日次・24 時間出来高のデータでは 1） */
  volumeFraction(id: string): number;
  start(): void;
  stop(): void;
}

export interface SimulatorOptions {
  seed: number;
  /** ボラティリティの時間加速倍率（デモで値動きを見やすくする） */
  speed: number;
  stepMs?: number;
  historyDays?: number;
  /** true の場合、立会時間外の銘柄は動かさない */
  respectMarketHours?: boolean;
  now?: () => number;
}

const TRADING_YEAR_SEC = 252 * 6.5 * 3600;
/** 平均回帰の強さ：定常状態の対数価格の標準偏差を日次ボラの 0.7 倍に保つ */
const MR_DENOM = 2 * 0.7 ** 2;
const MINUTE_HISTORY_DAYS = 3;
const DAY_MS = 86_400_000;
const USDJPY = 152;

interface Loadings {
  [factor: string]: number;
}

interface Impulse {
  steps: number;
  perStepLog: number;
  volMult: number;
}

interface SimState {
  inst: Instrument;
  price: number;
  anchor: number;
  dailyVolume: number;
  bars: BarSeries;
  loadings: Loadings;
  idio: number;
  updateProb: number;
  impulses: Impulse[];
  seq: number;
  lastQuote: Quote | null;
  open: boolean;
}

function factorLoadings(inst: Instrument): Loadings {
  switch (inst.assetClass) {
    case 'equity':
      return { g: 0.35, [`eq:${inst.region}`]: 0.45, [`sec:${inst.region}:${inst.sector ?? ''}`]: 0.4 };
    case 'index':
      return { g: 0.45, [`eq:${inst.region}`]: 0.85 };
    case 'fx':
      return { g: 0.2, fx: 0.5 };
    case 'crypto':
      return { g: 0.2, crypto: 0.8 };
    case 'commodity':
      return { cmd: 0.5, g: 0.1 };
    case 'rate':
      return { rate: 0.6, g: 0.2 };
  }
}

function baseDailyVolume(inst: Instrument): number {
  switch (inst.assetClass) {
    case 'equity': {
      const priceUsd = inst.currency === 'JPY' ? inst.basePrice / USDJPY : inst.basePrice;
      return (0.004 * (inst.marketCapUsdBn ?? 10) * 1e9) / priceUsd;
    }
    case 'index':
      return 1e9;
    case 'fx':
      return 5e5;
    case 'crypto':
      return 2e9 / inst.basePrice;
    case 'commodity':
      return 3e5;
    case 'rate':
      return 1e5;
  }
}

const roundTo = (v: number, decimals: number) => {
  const f = 10 ** decimals;
  return Math.round(v * f) / f;
};

export class MarketSimulator extends Emitter implements MarketDataSource {
  readonly instruments: Instrument[];
  private readonly states = new Map<string, SimState>();
  private readonly seed: number;
  private readonly rng: Rng;
  private readonly speed: number;
  private readonly stepMs: number;
  private readonly now: () => number;
  private readonly respectHours: boolean;
  private timer: Timer | null = null;
  private currentDay: number;
  private globalSeq = 0;
  private hoursCheckedAt = 0;

  constructor(instruments: Instrument[], opts: SimulatorOptions) {
    super();
    this.instruments = instruments;
    this.seed = opts.seed;
    this.rng = new Rng(opts.seed);
    this.speed = opts.speed;
    this.stepMs = opts.stepMs ?? 250;
    this.now = opts.now ?? Date.now;
    this.respectHours = opts.respectMarketHours ?? false;
    this.currentDay = dayStart(Math.floor(this.now() / 1000));
    this.generateHistory(opts.historyDays ?? 400);
  }

  // ------------------------------------------------------------------
  // ヒストリカルデータ生成
  // ------------------------------------------------------------------

  /**
   * 銘柄・日ごとに独立した乱数で作る。種と日付が同じなら、いつ起動しても同じ履歴（起動時刻までの分）になるので、
   * 画面を開き直しても価格が大きく飛ばない。
   */
  private generateHistory(historyDays: number): void {
    const stream = (key: string) => new Rng(hash32(`${this.seed}|${key}`));
    const nowMs = this.now();
    const nowSec = Math.floor(nowMs / 1000);
    const todayStart = dayStart(nowSec);
    // 1 分足は直近 3 日 + 当日分を生成（BarSeries の保持上限 4 日以内）
    const yStart = todayStart - MINUTE_HISTORY_DAYS * 86400;
    const minuteSimSec = 60 * this.speed;
    const minuteK = (minuteSimSec * 252) / (MR_DENOM * TRADING_YEAR_SEC);

    // 日次ファクター（同じ日の銘柄間に相関を持たせる）
    const dayFactors = new Map<number, Map<string, number>>();
    const factorOn = (day: number, key: string) => {
      let m = dayFactors.get(day);
      if (!m) {
        m = new Map();
        dayFactors.set(day, m);
      }
      let v = m.get(key);
      if (v === undefined) {
        v = stream(`factor|${key}|${day}`).normal();
        m.set(key, v);
      }
      return v;
    };
    const correlated = (loadings: Loadings, day: number, rng: Rng) => {
      let z = 0;
      let sq = 0;
      for (const [k, w] of Object.entries(loadings)) {
        z += w * factorOn(day, k);
        sq += w * w;
      }
      return z + Math.sqrt(Math.max(0, 1 - sq)) * rng.normal();
    };

    for (const inst of this.instruments) {
      const rng = stream(`minute|${inst.id}`);
      const loadings = factorLoadings(inst);
      const sq = Object.values(loadings).reduce((a, w) => a + w * w, 0);
      const dailyVol = inst.volatility / Math.sqrt(252);
      const minuteSigma = inst.volatility * Math.sqrt(minuteSimSec / TRADING_YEAR_SEC);
      const dailyVolume = baseDailyVolume(inst);
      const bars = new BarSeries();

      // --- 数日前 00:00 UTC から現在までの 1 分足 ---
      let price = inst.basePrice * Math.exp(rng.normal() * dailyVol * 0.5);
      let anchor = price;
      const firstOpen = price;
      const skipWeekends = inst.assetClass !== 'crypto';
      for (let t = yStart; t <= nowSec; t += 60) {
        // 過去の土日は休場扱い（当日分はライブ配信と同じく 24 時間生成）
        if (skipWeekends && t < todayStart) {
          const dow = new Date(t * 1000).getUTCDay();
          if (dow === 0 || dow === 6) continue;
        }
        if (t > yStart && t % 86400 === 0) {
          // 日替わりで基準価格を動かす（日次ファクターで銘柄間に相関）
          anchor = price * Math.exp(correlated(loadings, (t - todayStart) / 86400, rng) * dailyVol * 0.8);
        }
        const open = price;
        const ret = -minuteK * Math.log(price / anchor) + minuteSigma * rng.normal();
        price *= Math.exp(ret);
        const hi = Math.max(open, price) * Math.exp(Math.abs(rng.normal()) * minuteSigma * 0.4);
        const lo = Math.min(open, price) * Math.exp(-Math.abs(rng.normal()) * minuteSigma * 0.4);
        const vol = (dailyVolume / 1440) * Math.exp(rng.normal() * 0.5 - 0.125);
        const d = inst.decimals;
        bars.minute.push({ time: t, open: roundTo(open, d), high: roundTo(hi, d), low: roundTo(lo, d), close: roundTo(price, d), volume: Math.round(vol) });
      }
      // 1 分足から直近数日の日足を作る
      for (const b of bars.minute) {
        const t = dayStart(b.time);
        const last = bars.daily[bars.daily.length - 1];
        if (last && last.time === t) {
          last.high = Math.max(last.high, b.high);
          last.low = Math.min(last.low, b.low);
          last.close = b.close;
          last.volume += b.volume;
        } else bars.daily.push({ ...b, time: t });
      }

      // --- それ以前の日足（前日始値から過去へ遡って生成） ---
      const past = stream(`daily|${inst.id}`);
      const older: Bar[] = [];
      let nextOpen = firstOpen;
      let dayIdx = 1;
      for (let t = yStart - 86400; older.length < historyDays; t -= 86400) {
        const dow = new Date(t * 1000).getUTCDay();
        if (inst.assetClass !== 'crypto' && (dow === 0 || dow === 6)) continue;
        dayIdx++;
        const close = nextOpen * Math.exp(past.normal() * dailyVol * 0.15);
        const ret = correlated(loadings, dayIdx, past) * dailyVol;
        const open = close / Math.exp(ret);
        const range = Math.abs(past.normal()) * dailyVol * 0.6;
        const d = inst.decimals;
        older.push({
          time: t,
          open: roundTo(open, d),
          high: roundTo(Math.max(open, close) * Math.exp(range), d),
          low: roundTo(Math.min(open, close) * Math.exp(-range * 0.9), d),
          close: roundTo(close, d),
          volume: Math.round(dailyVolume * Math.exp(past.normal() * 0.35 - 0.06)),
        });
        nextOpen = open;
      }
      bars.daily.unshift(...older.reverse());

      this.states.set(inst.id, {
        inst,
        price,
        anchor,
        dailyVolume,
        bars,
        loadings,
        idio: Math.sqrt(Math.max(0, 1 - sq)),
        updateProb: inst.assetClass === 'fx' || inst.assetClass === 'crypto' ? 0.85 : inst.assetClass === 'rate' ? 0.4 : 0.65,
        impulses: [],
        seq: 0,
        lastQuote: null,
        open: true,
      });
    }
    for (const s of this.states.values()) s.lastQuote = this.buildQuote(s, nowMs);
  }

  // ------------------------------------------------------------------
  // リアルタイム更新
  // ------------------------------------------------------------------

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.step(), this.stepMs);
    background(this.timer);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** 1 ステップ進める（テストから直接呼べるよう public） */
  step(): Quote[] {
    const nowMs = this.now();
    const simDt = (this.stepMs / 1000) * this.speed;
    const k = (simDt * 252) / (MR_DENOM * TRADING_YEAR_SEC);
    const today = dayStart(Math.floor(nowMs / 1000));
    const newDay = today !== this.currentDay;
    if (newDay) this.currentDay = today;

    if (this.respectHours && nowMs - this.hoursCheckedAt > 30_000) {
      this.hoursCheckedAt = nowMs;
      const d = new Date(nowMs);
      for (const s of this.states.values()) s.open = isMarketOpen(s.inst.hours, d);
    }

    const factors = new Map<string, number>();
    const factor = (key: string) => {
      let v = factors.get(key);
      if (v === undefined) {
        v = this.rng.normal();
        factors.set(key, v);
      }
      return v;
    };

    const changed: Quote[] = [];
    for (const s of this.states.values()) {
      if (newDay) {
        const dailyVol = s.inst.volatility / Math.sqrt(252);
        s.anchor = s.price * Math.exp(this.rng.normal() * dailyVol * 0.8);
      }
      const hasImpulse = s.impulses.length > 0;
      if (!s.open && !hasImpulse) continue;
      if (!hasImpulse && !this.rng.chance(s.updateProb)) continue;

      let z = s.idio * this.rng.normal();
      for (const [key, w] of Object.entries(s.loadings)) z += w * factor(key);
      const sigma = s.inst.volatility * Math.sqrt(simDt / TRADING_YEAR_SEC);

      let impulseLog = 0;
      let volMult = 1;
      for (const imp of s.impulses) {
        impulseLog += imp.perStepLog;
        volMult = Math.max(volMult, imp.volMult);
        imp.steps--;
      }
      s.impulses = s.impulses.filter((i) => i.steps > 0);

      const ret = -k * Math.log(s.price / s.anchor) + sigma * z + impulseLog;
      s.price *= Math.exp(ret);

      const spike = (1 + 2 * Math.abs(z)) / 2.6;
      const noise = Math.exp(this.rng.normal() * 0.5 - 0.125);
      const volDelta = ((s.dailyVolume * (this.stepMs / 1000)) / 86400 / s.updateProb) * spike * noise * volMult;

      s.bars.apply(nowMs, roundTo(s.price, s.inst.decimals), volDelta);
      const q = this.buildQuote(s, nowMs);
      s.lastQuote = q;
      changed.push(q);
    }
    if (changed.length > 0) this.emit('quotes', changed);
    return changed;
  }

  applyImpulse(id: string, pct: number, durationSec = 45): void {
    const s = this.states.get(id);
    if (!s) return;
    const steps = Math.max(1, Math.round((durationSec * 1000) / this.stepMs));
    const total = Math.log(1 + pct / 100);
    s.impulses.push({ steps, perStepLog: total / steps, volMult: 2 + Math.min(6, Math.abs(pct) * 1.5) });
    // 平均回帰で戻らないよう、アンカーも同じだけ動かす
    s.anchor *= Math.exp(total);
  }

  private buildQuote(s: SimState, nowMs: number): Quote {
    const d = s.inst.decimals;
    const last = roundTo(s.price, d);
    const today = s.bars.today(nowMs);
    const prevClose = s.bars.prevClose(nowMs) ?? last;
    const tick = 10 ** -d;
    const halfSpread = Math.max(tick, last * 0.0002) / 2;
    s.seq++;
    this.globalSeq++;
    return {
      id: s.inst.id,
      seq: this.globalSeq,
      ts: nowMs,
      last,
      bid: roundTo(last - halfSpread, d),
      ask: roundTo(last + halfSpread, d),
      open: today?.open ?? last,
      high: today?.high ?? last,
      low: today?.low ?? last,
      prevClose,
      change: roundTo(last - prevClose, d + 2),
      changePct: prevClose === 0 ? 0 : roundTo(((last - prevClose) / prevClose) * 100, 3),
      volume: Math.round(today?.volume ?? 0),
    };
  }

  getQuote(id: string): Quote | undefined {
    return this.states.get(id)?.lastQuote ?? undefined;
  }

  getAllQuotes(): Quote[] {
    const out: Quote[] = [];
    for (const s of this.states.values()) if (s.lastQuote) out.push(s.lastQuote);
    return out;
  }

  getBars(id: string, interval: BarInterval, limit = 500): Bar[] {
    return this.states.get(id)?.bars.get(interval, limit) ?? [];
  }

  /** 平均日次出来高（直近 20 日、当日除く） */
  averageDailyVolume(id: string): number | null {
    const s = this.states.get(id);
    if (!s) return null;
    const daily = s.bars.daily;
    const past = daily.slice(-21, -1);
    if (past.length === 0) return null;
    return past.reduce((a, b) => a + b.volume, 0) / past.length;
  }

  volumeFraction(_id: string): number {
    return this.dayFraction();
  }

  /** 当日の経過割合（出来高倍率の正規化用） */
  dayFraction(): number {
    const nowMs = this.now();
    return Math.max(0.02, (nowMs % DAY_MS) / DAY_MS);
  }
}
