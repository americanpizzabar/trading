import { create } from 'zustand';
import type { Alert } from '@atlas/shared';
import { api } from '../lib/api';

// 通知センター（トースト + 履歴）とアラート一覧

export interface Notice {
  id: string;
  ts: number;
  title: string;
  message: string;
  kind: 'alert' | 'flash' | 'info' | 'error';
  instrumentId?: string;
  articleId?: string;
}

interface NotificationState {
  toasts: Notice[];
  history: Notice[];
  unread: number;
  alerts: Alert[];
  push: (n: Omit<Notice, 'id' | 'ts'> & { ts?: number }) => void;
  dismiss: (id: string) => void;
  markRead: () => void;
  loadAlerts: () => Promise<void>;
}

let seq = 0;

export const useNotifications = create<NotificationState>()((set, get) => ({
  toasts: [],
  history: [],
  unread: 0,
  alerts: [],
  push: (n) => {
    const notice: Notice = { ...n, id: `n${++seq}`, ts: n.ts ?? Date.now() };
    set((s) => ({
      toasts: [...s.toasts, notice].slice(-4),
      history: [notice, ...s.history].slice(0, 100),
      unread: s.unread + (n.kind === 'info' ? 0 : 1),
    }));
    const ttl = n.kind === 'error' ? 6000 : 8000;
    setTimeout(() => get().dismiss(notice.id), ttl);
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  markRead: () => set({ unread: 0 }),
  loadAlerts: async () => {
    try {
      set({ alerts: await api.alerts() });
    } catch {
      /* 一時的な失敗は次回の再読込で回復 */
    }
  },
}));
