import { EventEmitter } from 'node:events';
import type { Bar, BarInterval, DataProviderId, InstrumentSource, ProviderState, ProviderStatus, Quote } from '@atlas/shared';

/** 提供元の状態管理（画面の「データソース」表示に使う） */
export abstract class ProviderBase extends EventEmitter {
  abstract readonly id: DataProviderId;
  abstract readonly name: string;
  abstract readonly description: string;
  readonly attribution: string | null = null;
  readonly termsUrl: string | null = null;

  protected state: ProviderState = 'starting';
  protected message: string | null = null;
  protected lastUpdate: number | null = null;

  protected setState(state: ProviderState, message: string | null = null): void {
    if (state === this.state && message === this.message) return;
    this.state = state;
    this.message = message;
    this.emit('status');
  }

  protected touch(ts: number = Date.now()): void {
    this.lastUpdate = ts;
  }

  /** 実データで配信中の銘柄（ニュース系の提供元は空） */
  liveInstruments(): string[] {
    return [];
  }

  status(): ProviderStatus {
    return {
      id: this.id,
      name: this.name,
      description: this.description,
      state: this.state,
      message: this.message,
      lastUpdate: this.lastUpdate,
      instruments: this.liveInstruments(),
      attribution: this.attribution,
      termsUrl: this.termsUrl,
    };
  }

  abstract start(): void;
  abstract stop(): void;
}

/**
 * 価格データの提供元。
 * - candidates: 担当する銘柄と、その提供形態
 * - 初回取得が終わるまで（isReady=false）は価格を返さない
 * - プラン外・系列なし等で恒久的に提供できない銘柄は release し、シミュレーターに戻す
 *
 * イベント: 'quotes' (Quote[]), 'released' (id[]), 'status'
 */
export abstract class MarketProvider extends ProviderBase {
  abstract candidates(): ReadonlyMap<string, InstrumentSource>;
  abstract isReady(id: string): boolean;
  abstract getQuote(id: string): Quote | undefined;
  abstract getBars(id: string, interval: BarInterval, limit: number): Bar[];

  private readonly releasedIds = new Set<string>();

  isReleased(id: string): boolean {
    return this.releasedIds.has(id);
  }

  protected release(ids: string[], reason: string): void {
    const fresh = [...new Set(ids)].filter((id) => !this.releasedIds.has(id));
    if (fresh.length === 0) return;
    for (const id of fresh) this.releasedIds.add(id);
    this.emit('released', fresh, reason);
  }

  override liveInstruments(): string[] {
    return [...this.candidates().keys()].filter((id) => this.isReady(id) && !this.isReleased(id));
  }
}

/** ニュース（開示情報など）の提供元 */
export abstract class NewsProvider extends ProviderBase {}

/** 無効（未設定）の提供元。データソース画面に有効化の方法を表示するためだけに使う */
export class DisabledProvider extends ProviderBase {
  override readonly attribution: string | null;
  override readonly termsUrl: string | null;

  constructor(
    readonly id: DataProviderId,
    readonly name: string,
    readonly description: string,
    hint: string,
    links: { attribution?: string | null; termsUrl?: string | null } = {},
  ) {
    super();
    this.attribution = links.attribution ?? null;
    this.termsUrl = links.termsUrl ?? null;
    this.state = 'disabled';
    this.message = hint;
  }

  start(): void {}
  stop(): void {}
}
