import type { NewsArticle, Region } from '@atlas/shared';

export interface NewsQuery {
  instrumentId?: string;
  region?: Region;
  minImpact?: number;
  q?: string;
  before?: number;
  sinceMs?: number;
  limit?: number;
  /** 外部の AI に渡す検索。提供元の利用条件で渡せない記事（noAi）を除く */
  forAi?: boolean;
}

/** メモリ上のニュースストア（新しい順）。サーバーを止めると消える */
export class NewsStore {
  private items: NewsArticle[] = [];
  private readonly byId = new Map<string, NewsArticle>();

  constructor(private readonly capacity = 2000) {}

  add(article: NewsArticle): void {
    this.byId.set(article.id, article);
    // ほぼ常に先頭への追加になるので、挿入位置だけ探す
    let i = 0;
    while (i < this.items.length && (this.items[i] as NewsArticle).publishedAt > article.publishedAt) i++;
    this.items.splice(i, 0, article);
    if (this.items.length > this.capacity) {
      const removed = this.items.splice(this.capacity);
      for (const r of removed) this.byId.delete(r.id);
    }
  }

  get(id: string): NewsArticle | undefined {
    return this.byId.get(id);
  }

  update(id: string, patch: Partial<NewsArticle>): NewsArticle | undefined {
    const cur = this.byId.get(id);
    if (!cur) return undefined;
    Object.assign(cur, patch);
    return cur;
  }

  remove(id: string): void {
    const cur = this.byId.get(id);
    if (!cur) return;
    this.byId.delete(id);
    const i = this.items.indexOf(cur);
    if (i >= 0) this.items.splice(i, 1);
  }

  query(q: NewsQuery = {}): NewsArticle[] {
    const limit = Math.min(q.limit ?? 100, 500);
    const needle = q.q?.trim().toLowerCase();
    const out: NewsArticle[] = [];
    for (const a of this.items) {
      if (q.before !== undefined && a.publishedAt >= q.before) continue;
      if (q.sinceMs !== undefined && a.publishedAt < q.sinceMs) break;
      if (q.instrumentId && !a.tickers.includes(q.instrumentId)) continue;
      if (q.region && !a.regions.includes(q.region)) continue;
      if (q.minImpact !== undefined && (a.impact ?? 0) < q.minImpact) continue;
      if (q.forAi && a.noAi) continue;
      if (needle) {
        const hay = `${a.headline} ${a.headlineJa ?? ''} ${a.body}`.toLowerCase();
        if (!needle.split(/\s+/).every((w) => hay.includes(w))) continue;
      }
      out.push(a);
      if (out.length >= limit) break;
    }
    return out;
  }

  /** 銘柄ごとの直近ニュースの平均センチメント */
  averageSentiment(instrumentId: string, sinceMs: number): number | null {
    let sum = 0;
    let n = 0;
    for (const a of this.items) {
      if (a.publishedAt < sinceMs) break;
      if (a.sentiment != null && a.tickers.includes(instrumentId)) {
        sum += a.sentiment;
        n++;
      }
    }
    return n === 0 ? null : Math.round((sum / n) * 100) / 100;
  }

  overallSentiment(sinceMs: number): number | null {
    let sum = 0;
    let n = 0;
    for (const a of this.items) {
      if (a.publishedAt < sinceMs) break;
      if (a.sentiment != null) {
        sum += a.sentiment;
        n++;
      }
    }
    return n === 0 ? null : sum / n;
  }

  get size(): number {
    return this.items.length;
  }
}
