import { create } from 'zustand';
import type { NewsArticle } from '@atlas/shared';
import { api } from '../lib/api';

const CAP = 600;

interface NewsState {
  articles: NewsArticle[];
  /** WebSocket で受信した時刻（スライドインアニメーション判定用） */
  arrivals: Record<string, number>;
  loaded: boolean;
  load: () => Promise<void>;
  upsert: (article: NewsArticle, event: 'new' | 'enrich') => void;
}

export const useNews = create<NewsState>()((set, get) => ({
  articles: [],
  arrivals: {},
  loaded: false,
  load: async () => {
    const list = await api.news({ limit: 300 });
    const existing = new Map(get().articles.map((a) => [a.id, a]));
    for (const a of list) if (!existing.has(a.id)) existing.set(a.id, a);
    const articles = [...existing.values()].sort((a, b) => b.publishedAt - a.publishedAt).slice(0, CAP);
    set({ articles, loaded: true });
  },
  upsert: (article, event) =>
    set((s) => {
      const idx = s.articles.findIndex((a) => a.id === article.id);
      if (idx >= 0) {
        const articles = s.articles.slice();
        articles[idx] = article;
        return { articles };
      }
      const articles = [article, ...s.articles].sort((a, b) => b.publishedAt - a.publishedAt).slice(0, CAP);
      const arrivals = event === 'new' ? { ...s.arrivals, [article.id]: Date.now() } : s.arrivals;
      return { articles, arrivals };
    }),
}));
