import { Emitter } from '../lib/emitter';
import type { NewsArticle } from '@atlas/shared';
import type { Rng } from '../lib/rng';
import { background, type Timer } from '../lib/timers';
import type { MarketDataSource } from '../market/simulator';
import type { HeuristicEnricher } from './enrich';
import type { DemoNewsGenerator, GeneratedNews, PriceEffect } from './generator';
import type { NewsStore } from './store';

export interface NewsEvent {
  event: 'new' | 'enrich';
  article: NewsArticle;
}

/** LLM による翻訳・要約など（サーバーで Claude を使う場合だけ） */
export interface LlmEnricher {
  enrich(article: NewsArticle): Promise<Partial<NewsArticle> | null>;
}

export interface NewsServiceDeps {
  store: NewsStore;
  heuristic: HeuristicEnricher;
  llm: LlmEnricher | null;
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
export class NewsService extends Emitter {
  private timer: Timer | null = null;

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
    if (this.timer) return;
    const [min, max] = this.deps.intervalMs ?? [6_000, 14_000];
    const schedule = () => {
      this.timer = setTimeout(() => {
        this.publish(this.deps.generator.next());
        schedule();
      }, this.deps.rng.range(min, max));
      background(this.timer);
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
   * 外部の実データ（ニュース・開示情報）の記事を配信する。価格インパクト・LLM 付加は行わない。
   * silent=true は過去の記事の取り込み用: 画面には届けるが、新着の演出・アラートの対象にしない（event: 'enrich'）。
   * 配信済みの記事は無視して false を返す。
   */
  publishExternal(article: NewsArticle, opts: { silent?: boolean } = {}): boolean {
    if (this.deps.store.get(article.id)) return false;
    this.deps.store.add(article);
    this.emit('news', { event: opts.silent ? 'enrich' : 'new', article } satisfies NewsEvent);
    return true;
  }

  /** 配信済みの記事を差し替える（提供元が見出しなどを更新したとき） */
  replaceExternal(article: NewsArticle): void {
    this.deps.store.remove(article.id);
    this.deps.store.add(article);
    this.emit('news', { event: 'enrich', article } satisfies NewsEvent);
  }

  /** シミュレーションの銘柄に価格インパクトを与える */
  applyEffects(effects: PriceEffect[]): void {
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
