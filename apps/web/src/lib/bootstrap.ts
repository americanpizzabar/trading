import { displayTicker, getInstrument, type ServerMessage } from '@atlas/shared';
import { api } from './api';
import { beep } from './sound';
import { ws } from './ws';
import { useCalendar } from '../state/calendar';
import { useMarket } from '../state/market';
import { useNews } from '../state/news';
import { useNotifications } from '../state/notifications';
import { useSettings } from '../state/settings';
import { useSources } from '../state/sources';

// 起動時のデータ読込とリアルタイム配信の接続

function desktopNotify(title: string, body: string) {
  try {
    if (!useSettings.getState().desktopNotify || !('Notification' in window) || Notification.permission !== 'granted' || !document.hidden) return;
    new Notification(title, { body, tag: 'atlas' });
  } catch {
    /* 非対応環境 */
  }
}

let started = false;
let connectedBefore = false;

async function loadSnapshots() {
  await Promise.allSettled([
    api.quotes().then((qs) => useMarket.getState().applyQuotes(qs)),
    useNews.getState().load(),
    useCalendar.getState().load(),
    useNotifications.getState().loadAlerts(),
    useSources.getState().load(),
  ]);
}

function onMessage(msg: ServerMessage) {
  switch (msg.type) {
    case 'welcome':
      useMarket.getState().setLlm(msg.llm);
      // 再接続時は取りこぼしを補完
      if (connectedBefore) void loadSnapshots();
      connectedBefore = true;
      break;
    case 'quotes':
      useMarket.getState().applyQuotes(msg.data);
      break;
    case 'news': {
      useNews.getState().upsert(msg.article, msg.event);
      const a = msg.article;
      if (msg.event === 'new' && a.urgency === 'FLASH') {
        const head = a.headlineJa ?? a.headline;
        useNotifications.getState().push({ kind: 'flash', title: 'FLASH', message: head, articleId: a.id, instrumentId: a.tickers[0] });
        if (useSettings.getState().sound) beep('flash');
        desktopNotify('ATLAS FLASH', head);
      }
      break;
    }
    case 'calendar':
      useCalendar.getState().upsertEconomic(msg.event);
      break;
    case 'earnings':
      useCalendar.getState().upsertEarnings(msg.event);
      break;
    case 'alert': {
      const t = msg.trigger;
      const inst = t.instrumentId ? getInstrument(t.instrumentId) : undefined;
      useNotifications.getState().push({
        kind: 'alert',
        title: `アラート${inst ? `: ${displayTicker(inst)}` : ''}`,
        message: t.message,
        ts: t.ts,
        instrumentId: t.instrumentId,
        articleId: t.articleId,
      });
      if (useSettings.getState().sound) beep('alert');
      desktopNotify('ATLAS アラート', t.message);
      void useNotifications.getState().loadAlerts();
      break;
    }
    case 'sources':
      useSources.setState({ info: msg.info });
      break;
    case 'error':
      console.warn('[ws]', msg.message);
      break;
    default:
      break;
  }
}

export function startRealtime(): void {
  if (started) return;
  started = true;
  ws.onStatus((status, latency) => useMarket.getState().setStatus(status, latency));
  ws.on(onMessage);
  ws.subscribe(['quote:*', 'news', 'calendar', 'sources']);
  ws.connect();
  void loadSnapshots();
  // 提供元の状態は変わったときに配信される。最終取得時刻の更新と、ログイン期限の確認のために定期的にも取得する
  setInterval(() => void useSources.getState().load(), 30_000);
  api
    .health()
    .then((h) => useMarket.getState().setLlm(h.llm))
    .catch(() => undefined);
}
