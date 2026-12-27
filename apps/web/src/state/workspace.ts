import { create } from 'zustand';
import type { LinkColor } from '../workspace/types';
import type { AppPanelKind } from '../workspace/types';
import { loadJson, saveJson } from '../lib/user';

// リンクグループ（仕様書 4.12：同じ色のパネルは銘柄が連動）

const KEY = 'atlas.links.v1';

interface WorkspaceState {
  links: Record<LinkColor, string>;
  setLink: (color: LinkColor, id: string) => void;
  /** モバイル表示で現在開いているパネル */
  mobileKind: AppPanelKind;
  setMobileKind: (k: AppPanelKind) => void;
  /** アシスタントへ送る質問（コマンドバー → パネル） */
  pendingQuestion: { id: number; text: string } | null;
  ask: (text: string) => void;
  consumeQuestion: (id: number) => void;
  /** スクリーナーへ送る式 */
  pendingScreen: { id: number; expression: string } | null;
  screen: (expression: string) => void;
}

const defaults: Record<LinkColor, string> = { red: '7203.T', blue: 'NVDA.US', green: 'USDJPY', yellow: 'BTCUSD' };

let qid = 0;

export const useWorkspace = create<WorkspaceState>()((set, get) => ({
  links: { ...defaults, ...loadJson<Partial<Record<LinkColor, string>>>(KEY, {}) },
  setLink: (color, id) => {
    if (get().links[color] === id) return;
    const links = { ...get().links, [color]: id };
    set({ links });
    saveJson(KEY, links);
  },
  mobileKind: 'watchlist',
  setMobileKind: (k) => set({ mobileKind: k }),
  pendingQuestion: null,
  ask: (text) => set({ pendingQuestion: { id: ++qid, text } }),
  consumeQuestion: (id) => {
    if (get().pendingQuestion?.id === id) set({ pendingQuestion: null });
  },
  pendingScreen: null,
  screen: (expression) => set({ pendingScreen: { id: ++qid, expression } }),
}));
