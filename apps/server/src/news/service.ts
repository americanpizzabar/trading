import { EventEmitter } from 'node:events';
import type { NewsArticle } from '@atlas/shared';
import type { Rng } from '../lib/rng';
import type { MarketDataSource } from '../market/simulator';
import type { HeuristicEnricher } from './enrich';
import type { DemoNewsGenerator, GeneratedNews, PriceEffect } from './generator';
import type { ClaudeEnricher } from './llm-enricher';
import type { NewsStore } from './store';

export interface NewsEvent {
  event: 'new' | 'enrich';
  article: NewsArticle;
}

export interface NewsServiceDeps {
  store: NewsStore;
  heuristic: HeuristicEnricher;
  llm: ClaudeEnricher | null;
  generator: DemoNewsGenerator;
  market: MarketDataSource;
  rng: Rng;
  /** 新着記事の生成間隔（ミリ秒、[最小, 最大]） */
  intervalMs?: [number, number];
  logger?: { warn: (obj: unknown, msg?: string) => void };
}

/**
 * ニュースパイプライン（仕様書 8.4）
 *   受信 → ヒューリスティック付加 → 速報として即時配信
 *        └→ 非同期: LLM で翻訳・要約・センチメント → 追記配信
 */
export class NewsService extends EventEmitter {
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly deps: NewsServiceDeps) {
    super();
  }

  /** 起動直後にフィードが空にならないよう、過去 hours 時間分の記事を生成する */
  seedHistory(count: number, hours = 12, nowMs = Date.now()): void {
    const { generator, rng } = this.deps;
    for (let i = 0; i < count; i++) {
      const { article } = generator.next();
      const ts = nowMs - rng.next() * hours * 3_600_000;
      article.publishedAt = ts;
      article.receivedAt = ts;
      this.deps.store.add(this.deps.heuristic.enrich(article));
    }
  }

  start(): void {
    const [min, max] = this.deps.intervalMs ?? [6_000, 14_000];
    const schedule = () => {
      this.timer = setTimeout(() => {
        this.publish(this.deps.generator.next());
        schedule();
      }, this.deps.rng.range(min, max));
      this.timer.unref?.();
    };
    schedule();
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** 記事を配信し、価格インパクトを適用する。外部（経済指標・決算発表）からも呼ばれる。 */
  publish(generated: GeneratedNews): NewsArticle {
    const article = this.deps.heuristic.enrich(generated.article);
    this.deps.store.add(article);
    this.emit('news', { event: 'new', article } satisfies NewsEvent);
    this.applyEffects(generated.effects);
    void this.enrichWithLlm(article);
    return article;
  }

  /**
   * 外部の実データ（開示情報など）の記事を配信する。価格インパクト・LLM 付加は行わない。
   * silent=true は起動時の取り込み用（配信イベントを出さない）。重複は無視して false を返す。
   */
  publishExternal(article: NewsArticle, opts: { silent?: boolean } = {}): boolean {
    if (this.deps.store.get(article.id)) return false;
    this.deps.store.add(article);
    if (!opts.silent) this.emit('news', { event: 'new', article } satisfies NewsEvent);
    return true;
  }

  private applyEffects(effects: PriceEffect[]): void {
    for (const e of effects) this.deps.market.applyImpulse(e.instrumentId, e.pct);
  }

  private async enrichWithLlm(article: NewsArticle): Promise<void> {
    const { llm, store } = this.deps;
    if (!llm) return;
    try {
      const patch = await llm.enrich(article);
      if (!patch) return;
      const updated = store.update(article.id, patch);
      if (updated) this.emit('news', { event: 'enrich', article: { ...updated } } satisfies NewsEvent);
    } catch (err) {
      this.deps.logger?.warn({ err: err instanceof Error ? err.message : String(err), id: article.id }, 'LLM enrichment failed');
    }
  }
}
