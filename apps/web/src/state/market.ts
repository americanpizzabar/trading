import { create } from 'zustand';
import type { Quote } from '@atlas/shared';
import type { WsStatus } from '../lib/ws';

interface MarketState {
  quotes: Record<string, Quote>;
  status: WsStatus;
  latencyMs: number | null;
  llm: boolean;
  lastTickAt: number;
  applyQuotes: (qs: Quote[]) => void;
  setStatus: (status: WsStatus, latencyMs: number | null) => void;
  setLlm: (llm: boolean) => void;
}

export const useMarket = create<MarketState>()((set) => ({
  quotes: {},
  status: 'closed',
  latencyMs: null,
  llm: false,
  lastTickAt: 0,
  applyQuotes: (qs) =>
    set((s) => {
      if (qs.length === 0) return s;
      const quotes = { ...s.quotes };
      for (const q of qs) {
        const prev = quotes[q.id];
        // 順序が入れ替わった古いメッセージは捨てる
        if (!prev || q.seq >= prev.seq) quotes[q.id] = q;
      }
      return { quotes, lastTickAt: Date.now() };
    }),
  setStatus: (status, latencyMs) => set({ status, latencyMs }),
  setLlm: (llm) => set({ llm }),
}));

export const useQuote = (id: string | undefined) => useMarket((s) => (id ? s.quotes[id] : undefined));
