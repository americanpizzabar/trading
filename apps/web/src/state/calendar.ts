import { create } from 'zustand';
import type { EarningsEvent, EconomicEvent } from '@atlas/shared';
import { api } from '../lib/api';

interface CalendarState {
  economic: EconomicEvent[];
  earnings: EarningsEvent[];
  /** 直近に結果が発表されたイベント ID → 受信時刻 */
  released: Record<string, number>;
  loaded: boolean;
  load: () => Promise<void>;
  upsertEconomic: (e: EconomicEvent) => void;
  upsertEarnings: (e: EarningsEvent) => void;
}

const DAY = 86_400_000;

function upsert<T extends { id: string; scheduledAt: number }>(list: T[], item: T): T[] {
  const idx = list.findIndex((x) => x.id === item.id);
  const next = list.slice();
  if (idx >= 0) next[idx] = item;
  else next.push(item);
  return next.sort((a, b) => a.scheduledAt - b.scheduledAt);
}

export const useCalendar = create<CalendarState>()((set) => ({
  economic: [],
  earnings: [],
  released: {},
  loaded: false,
  load: async () => {
    const now = Date.now();
    const [economic, earnings] = await Promise.all([
      api.economic(now - 3 * DAY, now + 8 * DAY),
      api.earnings(now - 10 * DAY, now + 21 * DAY),
    ]);
    set({
      economic: economic.sort((a, b) => a.scheduledAt - b.scheduledAt),
      earnings: earnings.sort((a, b) => a.scheduledAt - b.scheduledAt),
      loaded: true,
    });
  },
  upsertEconomic: (e) =>
    set((s) => ({
      economic: upsert(s.economic, e),
      released: e.actual != null ? { ...s.released, [e.id]: Date.now() } : s.released,
    })),
  upsertEarnings: (e) =>
    set((s) => ({
      earnings: upsert(s.earnings, e),
      released: e.epsActual != null ? { ...s.released, [e.id]: Date.now() } : s.released,
    })),
}));
