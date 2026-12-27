import type { Bar, BarInterval, Instrument, InstrumentSource, Quote } from '@atlas/shared';
import { background, type Timer } from '../lib/timers';
import { MarketProvider } from './base';
import { IntervalBars, quoteFromDaily } from './barstore';
import { errorMessage, HttpError } from './http';

/** "YYYY-MM-DD" または "YYYYMMDD" を UTC 0 時の UNIX 秒に変換する */
export function parseDate(s: string): number | null {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(s.trim());
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 1000;
}

export const ymd = (sec: number, sep = '-') => {
  const d = new Date(sec * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return [d.getUTCFullYear(), p(d.getUTCMonth() + 1), p(d.getUTCDate())].join(sep);
};

interface Entry {
  inst: Instrument;
  source: InstrumentSource;
  bars: IntervalBars;
  quote: Quote | null;
  /** 最後に取得した時刻（保存しておいたものを含む） */
  fetchedAt: number;
}

export interface DailySnapshot {
  savedAt: number;
  bars: Bar[];
}

/** 取得済みの日足の保存先。ブラウザーで、画面を開き直すたびに全部を取り直さないために使う */
export interface DailyCache {
  load(key: string): Promise<DailySnapshot | null>;
  save(key: string, snapshot: DailySnapshot): Promise<void>;
}

export interface DailyProviderOptions {
  cache?: DailyCache;
  /** 新しいデータの確認間隔 */
  refreshMs?: number;
  /** 一時的な失敗時の再試行間隔 */
  retryMs?: number;
}

/**
 * 日次データ（終値ベース）の提供元の共通処理。
 * 各銘柄の日足を取得し、最新 2 本から Quote を作る。分足は提供しない。
 */
export abstract class DailyProvider extends MarketProvider {
  protected readonly entries = new Map<string, Entry>();
  private readonly sources = new Map<string, InstrumentSource>();
  private timers: Timer[] = [];
  private stopped = true;
  private readonly refreshMs: number;
  private readonly retryMs: number;
  private readonly saved: DailyCache | null;

  constructor(opts: DailyProviderOptions = {}) {
    super();
    this.refreshMs = opts.refreshMs ?? 3 * 3_600_000;
    this.retryMs = opts.retryMs ?? 60_000;
    this.saved = opts.cache ?? null;
  }

  protected add(inst: Instrument, source: InstrumentSource): void {
    this.entries.set(inst.id, { inst, source, bars: new IntervalBars(), quote: null, fetchedAt: 0 });
    this.sources.set(inst.id, source);
  }

  /** 銘柄の日足を取得する（since を指定した場合はその日以降のみ）。足は時刻の昇順でなくてもよい。 */
  protected abstract fetchDaily(inst: Instrument, source: InstrumentSource, since: number | null): Promise<Bar[]>;

  /** 日足の Quote 時刻（取引終了時刻の目安, ミリ秒） */
  protected abstract closeTimeOf(dayStartSec: number, inst: Instrument): number;

  candidates(): ReadonlyMap<string, InstrumentSource> {
    return this.sources;
  }

  isReady(id: string): boolean {
    return this.entries.get(id)?.quote != null;
  }

  getQuote(id: string): Quote | undefined {
    return this.entries.get(id)?.quote ?? undefined;
  }

  getBars(id: string, interval: BarInterval, limit: number): Bar[] {
    const e = this.entries.get(id);
    if (!e) return [];
    // 日次データのため分足はない
    if (interval !== '1d' && interval !== '1w') return [];
    return e.bars.get(interval, limit);
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.setState('starting', '初回データを取得中');
    void this.restore().then(() => this.loadAll(true));
  }

  private cacheKey(e: Entry): string {
    return `${this.id}:${e.inst.id}:${e.source.ref ?? ''}`;
  }

  /** 前回保存した日足をまず表示する（新しい分は続けて取りに行く） */
  private async restore(): Promise<void> {
    const store = this.saved;
    if (!store) return;
    const quotes: Quote[] = [];
    await Promise.all(
      [...this.entries.values()].map(async (e) => {
        const saved = await store.load(this.cacheKey(e)).catch(() => null);
        if (!saved || saved.bars.length === 0 || e.quote) return;
        e.bars.merge('1d', saved.bars);
        e.quote = this.latestQuote(e);
        e.fetchedAt = saved.savedAt;
        if (e.quote) quotes.push(e.quote);
      }),
    );
    if (this.stopped || quotes.length === 0) return;
    this.touch(Math.max(...[...this.entries.values()].map((e) => e.fetchedAt)));
    this.emit('quotes', quotes);
  }

  private latestQuote(e: Entry): Quote | null {
    return quoteFromDaily(e.inst.id, e.inst.decimals, e.bars.get('1d', 2), (b) => this.closeTimeOf(b.time, e.inst)) ?? null;
  }

  /** 前回の続きから取得する。過去の値が変わっていたら（株式分割など）全期間を取り直す */
  private async fetchNew(e: Entry): Promise<void> {
    const last = e.bars.last('1d');
    const bars = await this.fetchDaily(e.inst, e.source, last ? last.time : null);
    const same = last && bars.find((b) => b.time === last.time);
    if (last && same && Math.abs(same.close / last.close - 1) > 1e-3) {
      e.bars.set('1d', await this.fetchDaily(e.inst, e.source, null));
    } else if (bars.length > 0) e.bars.merge('1d', bars);
    e.fetchedAt = Date.now();
    if (this.saved) void this.saved.save(this.cacheKey(e), { savedAt: e.fetchedAt, bars: e.bars.get('1d', 5_000) }).catch(() => undefined);
  }

  stop(): void {
    this.stopped = true;
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  private later(ms: number, fn: () => void): void {
    const t = setTimeout(fn, ms);
    background(t);
    this.timers.push(t);
  }

  /**
   * 全銘柄を取得する。テストから直接呼べるよう public。
   * skipFresh=true なら、最近取得した銘柄（保存しておいたもの・直前の試行で取れたもの）は取り直さない
   */
  async loadAll(skipFresh = false): Promise<void> {
    const transient: string[] = [];
    const released: string[] = [];
    let permanentMsg: string | null = null;
    const firstLoad = this.state === 'starting';
    let done = 0;
    for (const e of this.entries.values()) {
      if (this.stopped) return;
      if (this.isReleased(e.inst.id)) continue;
      if (firstLoad) this.setState('starting', `初回データを取得中（${done}/${this.entries.size}）`);
      done++;
      if (skipFresh && e.quote && Date.now() - e.fetchedAt < this.refreshMs) continue;
      try {
        await this.fetchNew(e);
        const q = this.latestQuote(e);
        if (q && (!e.quote || q.ts !== e.quote.ts || q.last !== e.quote.last)) {
          e.quote = q;
          // 取得できた銘柄から順に配信する（全銘柄の取得には数分かかることがある）
          this.touch();
          this.emit('quotes', [q]);
        }
        if (!e.quote) {
          released.push(e.inst.id);
          permanentMsg ??= `${e.source.ref ?? e.inst.id}: データがありません`;
        }
      } catch (err) {
        if (err instanceof HttpError && err.status === 401) {
          // API キーが無効: 他の銘柄も同じ結果になるため、ここで打ち切る
          permanentMsg = this.describeError(err, e);
          for (const x of this.entries.values()) if (!x.quote) released.push(x.inst.id);
          break;
        }
        if (err instanceof HttpError && err.permanent && !e.quote) {
          released.push(e.inst.id);
          permanentMsg ??= this.describeError(err, e);
        } else {
          transient.push(`${e.source.ref ?? e.inst.id}: ${this.describeError(err, e)}`);
        }
      }
    }
    if (released.length > 0) this.release(released, permanentMsg ?? '');
    const live = this.liveInstruments().length;
    if (transient.length > 0) {
      this.setState(live > 0 ? 'degraded' : 'error', `一部取得に失敗（${transient.length} 件）: ${transient[0]}`);
      this.later(this.retryMs, () => void this.loadAll(true));
    } else if (live === 0) {
      this.setState('error', permanentMsg ?? 'データを取得できませんでした');
    } else {
      this.setState(released.length > 0 ? 'degraded' : 'ok', released.length > 0 ? `${released.length} 銘柄は提供対象外のためシミュレーション表示（${permanentMsg}）` : null);
      this.later(this.refreshMs, () => void this.loadAll());
    }
  }

  protected describeError(err: unknown, _e: { inst: Instrument; source: InstrumentSource }): string {
    if (err instanceof HttpError) {
      if (err.status === 401 || err.status === 403) return 'API キーが無効か、利用プランの対象外です';
      if (err.status === 429) return 'リクエスト回数の上限に達しました';
      return `HTTP ${err.status}`;
    }
    return errorMessage(err);
  }
}
