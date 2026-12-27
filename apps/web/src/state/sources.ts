import { create } from 'zustand';
import type { DataSourcesInfo, InstrumentSource, ProviderStatus } from '@atlas/shared';
import { api } from '../lib/api';

// データソース（実データ / シミュレーション）の状態。サーバーの /v1/sources を定期的に取得する

const SIM: InstrumentSource = { provider: 'sim', kind: 'sim', dailyOnly: false, closeOnly: false };

interface SourcesState {
  info: DataSourcesInfo | null;
  dialogOpen: boolean;
  load: () => Promise<void>;
  setDialogOpen: (open: boolean) => void;
}

export const useSources = create<SourcesState>()((set) => ({
  info: null,
  dialogOpen: false,
  load: async () => {
    try {
      set({ info: await api.sources() });
    } catch {
      // 古いサーバー（/v1/sources なし）や切断中は前回の情報を使う
    }
  },
  setDialogOpen: (open) => set({ dialogOpen: open }),
}));

/** 銘柄の価格データの提供元（実データの指定がなければシミュレーション） */
export const sourceOf = (info: DataSourcesInfo | null, id: string): InstrumentSource => info?.instruments[id] ?? SIM;

export const useSource = (id: string | undefined): InstrumentSource => useSources((s) => (id ? sourceOf(s.info, id) : SIM));

/** 実データの提供元が 1 つでも有効か */
export const useRealData = () => useSources((s) => s.info?.realData ?? false);

/** シミュレーションで生成した記事が混ざっているか */
export const useDemoNews = () => useSources((s) => s.info?.demoNews ?? true);

export const useProvider = (id: ProviderStatus['id']): ProviderStatus | undefined => useSources((s) => s.info?.providers.find((p) => p.id === id));

export const PROVIDER_LABEL: Record<string, string> = {
  sim: 'シミュレーション',
  bloomberg: 'Bloomberg',
  coinbase: 'Coinbase',
  jquants: 'J-Quants',
  fred: 'FRED',
  edinet: 'EDINET',
};
