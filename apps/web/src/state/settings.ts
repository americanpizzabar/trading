import { create } from 'zustand';
import { DEFAULT_WATCHLIST } from '@atlas/shared';
import { loadJson, saveJson } from '../lib/user';

// ユーザー設定（仕様書 6.5 アクセシビリティ・4.12 設定）。MVP ではローカル保存。

export type ColorScheme = 'western' | 'asian' | 'cvd';
export type MotionPref = 'system' | 'reduced' | 'full';

export interface Settings {
  theme: 'dark' | 'light';
  scheme: ColorScheme;
  motion: MotionPref;
  sound: boolean;
  desktopNotify: boolean;
  fontSize: number;
  watchlist: string[];
}

interface SettingsState extends Settings {
  update: (patch: Partial<Settings>) => void;
  addToWatchlist: (id: string) => void;
  removeFromWatchlist: (id: string) => void;
  moveInWatchlist: (id: string, delta: number) => void;
}

const KEY = 'atlas.settings.v1';

const DEFAULTS: Settings = {
  theme: 'dark',
  scheme: 'western',
  motion: 'system',
  sound: true,
  desktopNotify: false,
  fontSize: 12.5,
  watchlist: DEFAULT_WATCHLIST,
};

const initial: Settings = { ...DEFAULTS, ...loadJson<Partial<Settings>>(KEY, {}) };

export const useSettings = create<SettingsState>()((set, get) => {
  const persist = () => {
    const { theme, scheme, motion, sound, desktopNotify, fontSize, watchlist } = get();
    saveJson(KEY, { theme, scheme, motion, sound, desktopNotify, fontSize, watchlist });
  };
  return {
    ...initial,
    update: (patch) => {
      set(patch);
      persist();
    },
    addToWatchlist: (id) => {
      if (get().watchlist.includes(id)) return;
      set({ watchlist: [...get().watchlist, id] });
      persist();
    },
    removeFromWatchlist: (id) => {
      set({ watchlist: get().watchlist.filter((x) => x !== id) });
      persist();
    },
    moveInWatchlist: (id, delta) => {
      const list = get().watchlist.slice();
      const i = list.indexOf(id);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j] as string, list[i] as string];
      set({ watchlist: list });
      persist();
    },
  };
});

/** 設定を <html> 属性に反映する */
export function applySettingsToDocument(s: Settings): void {
  const root = document.documentElement;
  root.dataset.theme = s.theme;
  root.dataset.scheme = s.scheme;
  if (s.motion === 'system') delete root.dataset.motion;
  else root.dataset.motion = s.motion;
  root.style.setProperty('--fs', `${s.fontSize}px`);
}

export function prefersReducedMotion(): boolean {
  const m = useSettings.getState().motion;
  if (m === 'reduced') return true;
  if (m === 'full') return false;
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

// 設定変更を React の再描画より先に <html> へ反映する
// （チャート等が再構築時に新しい CSS 変数を読めるようにするため）
useSettings.subscribe((s) => applySettingsToDocument(s));
