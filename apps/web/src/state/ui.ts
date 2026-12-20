import { create } from 'zustand';

// 画面横断の UI 状態（記事ビューア・設定ダイアログ）

interface UiState {
  articleId: string | null;
  openArticle: (id: string) => void;
  closeArticle: () => void;
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
  notificationsOpen: boolean;
  setNotificationsOpen: (open: boolean) => void;
}

export const useUi = create<UiState>()((set) => ({
  articleId: null,
  openArticle: (id) => set({ articleId: id }),
  closeArticle: () => set({ articleId: null }),
  settingsOpen: false,
  setSettingsOpen: (open) => set({ settingsOpen: open }),
  notificationsOpen: false,
  setNotificationsOpen: (open) => set({ notificationsOpen: open }),
}));
