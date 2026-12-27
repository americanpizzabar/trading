import { displayTicker, getInstrument, type RelayInfo, type ServerMessage } from '@atlas/shared';
import { EngineClient } from '../engine/client';
import { api } from './api';
import { currentEngine, probe, setEngine, useBackend, type BackendProblem, type Probe } from './backend';
import { beep } from './sound';
import { getUserId } from './user';
import { ws } from './ws';
import { useCalendar } from '../state/calendar';
import { useMarket } from '../state/market';
import { useNews } from '../state/news';
import { useNotifications } from '../state/notifications';
import { useSettings } from '../state/settings';
import { useSources } from '../state/sources';

// 起動時のデータ読込と、リアルタイム配信の接続（サーバー、または画面の中のエンジン）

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

/** 前の接続先の値を残さず、画面を作り直す */
function resetStores(): void {
  useMarket.setState({ quotes: {}, lastTickAt: 0, llm: false });
  useNews.setState({ articles: [], arrivals: {}, loaded: false });
  useCalendar.setState({ economic: [], earnings: [], released: {}, loaded: false });
  useNotifications.setState({ alerts: [] });
  useSources.setState({ info: null });
  useBackend.setState((s) => ({ generation: s.generation + 1 }));
}

/** 常時動いているサーバーにつなぐ */
function connectServer(llm: boolean): void {
  setEngine(null);
  useBackend.setState({ mode: 'server', relay: null, problem: null });
  useMarket.getState().setLlm(llm);
  ws.onStatus((status, latency) => useMarket.getState().setStatus(status, latency));
  ws.on(onMessage);
  ws.subscribe(['quote:*', 'news', 'calendar', 'sources']);
  ws.connect();
  void loadSnapshots();
  // WebSocket が通らない環境（社内ネットワークなど）では、定期的に取得する
  let ticks = 0;
  setInterval(() => {
    if (useMarket.getState().status === 'open') return;
    void api
      .quotes()
      .then((qs) => useMarket.getState().applyQuotes(qs))
      .catch(() => undefined);
    if (++ticks % 6 === 0) void useNews.getState().load().catch(() => undefined);
  }, 5_000);
}

/** 実データを使わない理由（データソース画面に表示する） */
function demoReason(relay: RelayInfo | null): string {
  if (!relay) return 'サーバーがないため使えません';
  if (relay.problem) return relay.problem;
  return relay.access === 'password' ? 'ログインすると使えます' : 'サーバーに ATLAS_PASSWORD を設定すると使えます';
}

/** 画面の中でエンジンを動かす。中継サーバーにログインしていれば実データも使う */
function connectBrowser(relay: RelayInfo | null, problem: BackendProblem | null): void {
  useBackend.setState({ mode: 'browser', relay, problem });
  const market = useMarket.getState();
  market.setStatus('connecting', null);
  connectedBefore = false;
  setEngine(
    new EngineClient(
      { origin: location.origin, userId: getUserId(), access: relay?.signedIn ? 'password' : 'public', realData: relay?.realData ?? null, disabledReason: demoReason(relay) },
      {
        onMessage,
        onReady: () => market.setStatus('open', null),
        onSignedOut: () => useBackend.setState({ problem: 'signed-out' }),
        onBroken: () => {
          useBackend.setState({ problem: 'broken' });
          market.setStatus('closed', null);
        },
      },
    ),
  );
  if (document.hidden) void currentEngine().then((e) => e?.setVisible(false));
  void loadSnapshots();
}

const RETRY_SEC = [5, 10, 20, 40, 60];

/** サーバーの応答がなかった場合に、間をおいて調べ直す。つながったら切り替える */
function retryLater(attempt = 0): void {
  setTimeout(
    async () => {
      const found = await probe();
      if (found.kind === 'unreachable') return retryLater(attempt + 1);
      const { mode } = useBackend.getState();
      if (mode !== 'browser') return;
      if (found.kind === 'server' || (found.kind === 'relay' && found.relay.signedIn)) {
        resetStores();
        connect(found);
      } else useBackend.setState({ relay: found.kind === 'relay' ? found.relay : null, problem: found.kind === 'absent' ? 'absent' : null });
    },
    (RETRY_SEC[Math.min(attempt, RETRY_SEC.length - 1)] as number) * 1000,
  );
}

function connect(found: Probe): void {
  if (found.kind === 'server') connectServer(found.health.llm ?? false);
  else if (found.kind === 'relay') connectBrowser(found.relay, null);
  else connectBrowser(null, found.kind);
}

export function startRealtime(): void {
  if (started) return;
  started = true;
  void probe().then((found) => {
    connect(found);
    if (found.kind === 'unreachable') retryLater();
  });
  // 提供元の状態は変わったときに配信される。最終取得時刻の更新と、ログイン期限の確認のために定期的にも取得する
  setInterval(() => void useSources.getState().load(), 30_000);
  document.addEventListener('visibilitychange', () => void currentEngine().then((e) => e?.setVisible(!document.hidden)));
}
