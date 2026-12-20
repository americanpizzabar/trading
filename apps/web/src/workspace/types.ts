import type { BarInterval, PanelKind } from '@atlas/shared';

export type LinkColor = 'red' | 'blue' | 'green' | 'yellow';
export const LINK_COLORS: LinkColor[] = ['red', 'blue', 'green', 'yellow'];
export const LINK_LABEL: Record<LinkColor, string> = { red: '赤', blue: '青', green: '緑', yellow: '黄' };

export type AppPanelKind = PanelKind | 'settings' | 'help';

/** パネルごとに保存される設定（タブノードの config に格納） */
export interface PanelConfig {
  /** リンクグループ。null なら独立 */
  link?: LinkColor | null;
  /** 独立時の銘柄 */
  symbol?: string;
  interval?: BarInterval;
  /** パネル固有の追加設定 */
  [key: string]: unknown;
}

/** パネルの設定を読み書きするハンドル（デスクトップ：タブノード / モバイル：メモリ） */
export interface PanelHandle {
  id: string;
  kind: AppPanelKind;
  getConfig(): PanelConfig;
  setConfig(config: PanelConfig): void;
}

export const PANEL_TITLES: Record<AppPanelKind, string> = {
  chart: 'チャート',
  news: 'ニュース',
  detail: '銘柄詳細',
  heatmap: 'ヒートマップ',
  world: '世界市場',
  economic: '経済指標',
  earnings: '決算',
  screener: 'スクリーナー',
  alerts: 'アラート',
  assistant: 'AI アシスタント',
  watchlist: 'ウォッチリスト',
  sentiment: 'センチメント',
  settings: '設定',
  help: 'ヘルプ',
};

/** 銘柄に追従するパネル */
export const SYMBOL_PANELS: ReadonlySet<AppPanelKind> = new Set(['chart', 'detail', 'news']);
