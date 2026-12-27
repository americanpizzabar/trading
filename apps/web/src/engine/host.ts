import { apiRoutes, createApiRouter, createEngine, NO_REAL_DATA, startEngine, stopEngine, type DailySnapshot, type Engine, type EngineOutput, type EngineSettings } from '@atlas/engine';
import type { Alert, Quote, RelayRealData, ServerMessage } from '@atlas/shared';
import type { EngineOptions, EnginePort, FromEngine, ToEngine } from './protocol';
import { relayFetch, relayUrls } from './relay';
import { KeyValueStore } from './store';

// ブラウザーの中でエンジンを動かす。サーバーの WebSocket・API と同じ内容を、画面との間のメッセージで受け渡す

const FLUSH_MS = 250;
const DAY = 86_400_000;

export function engineSettings(realData: RelayRealData | null, disabledReason: string, now = Date.now()): EngineSettings {
  return {
    // 同じ日なら、開き直しても同じ値動きの履歴になる
    seed: Math.floor(now / DAY),
    simSpeed: 10,
    respectMarketHours: false,
    newsIntervalMs: [6_000, 14_000],
    demoNews: realData?.demoNews ?? true,
    realData: realData
      ? {
          enabled: true,
          bloomberg: realData.bloombergFeeds.length > 0,
          bloombergFeeds: realData.bloombergFeeds,
          coinbase: realData.coinbase,
          // 本物のキーは中継サーバーが付ける
          jquantsApiKey: realData.jquants ? 'relay' : null,
          jquantsPerMinute: realData.jquantsPerMinute,
          fredApiKey: realData.fred ? 'relay' : null,
          edinetApiKey: realData.edinet ? 'relay' : null,
          fredPersonalSeries: realData.fredPersonalSeries,
        }
      : { ...NO_REAL_DATA, disabledReason },
  };
}

export interface EngineHost {
  engine: Engine;
  stop(): void;
}

/** port から届くメッセージに応えるエンジンを用意する。start を受け取ると動き出す */
export function hostEngine(port: EnginePort, store = new KeyValueStore()): Promise<EngineHost> {
  const send = (msg: FromEngine) => port.postMessage(msg);
  const push = (msg: ServerMessage) => send({ type: 'message', msg });
  let visible = true;

  return new Promise((started) => {
    let begin: (o: EngineOptions) => void = () => undefined;
    const ready = new Promise<{ engine: Engine; route: ReturnType<typeof createApiRouter>; userId: string }>((resolve) => {
      begin = (options) => void start(options).then(resolve, (err: unknown) => send({ type: 'failed', reason: err instanceof Error ? err.message : String(err) }));
    });

    const start = async (o: EngineOptions) => {
      // 価格はまとめて送る（最新の値だけ）。出所の変更が必ず先に届くよう、少し遅らせる
      const pending = new Map<string, Quote>();
      const flush = () => {
        if (pending.size === 0) return;
        push({ type: 'quotes', data: [...pending.values()] });
        pending.clear();
      };
      const output: EngineOutput = {
        publishQuotes: (qs) => qs.forEach((q) => pending.set(q.id, q)),
        broadcast: (_channel, msg) => push(msg),
        sendToUser: (_userId, msg) => push(msg),
      };
      const engine = createEngine(engineSettings(o.realData, o.disabledReason), {
        output,
        access: o.access,
        ...(o.realData ? { fetch: relayFetch(() => send({ type: 'signed-out' })), baseUrls: relayUrls(o.origin) } : {}),
        // 日足は変わらないので保存しておき、開き直したときに取り直さない
        dailyCache: {
          load: (key) => store.get<DailySnapshot>(`daily:${key}`),
          save: (key, snapshot) => store.set(`daily:${key}`, snapshot),
        },
        backoff: {
          load: async () => (await store.get<number>('bloomberg:retry-at')) ?? 0,
          save: (until) => store.set('bloomberg:retry-at', until),
        },
      });
      // アラートはこの端末に保存する
      const saved = await store.get<Alert[]>('alerts').catch(() => null);
      if (saved) engine.alerts.restore(saved.map((a) => ({ ...a, userId: o.userId })));
      engine.alerts.on('change', () => void store.set('alerts', engine.alerts.all()).catch(() => undefined));

      startEngine(engine);
      if (!visible) pauseDemo(engine);
      push({ type: 'welcome', serverTime: Date.now(), demo: !engine.sources().realData, llm: false });
      push({ type: 'sources', info: engine.sources() });
      push({ type: 'quotes', data: engine.market.getAllQuotes() });
      const timer = setInterval(flush, FLUSH_MS);
      send({ type: 'ready' });
      started({
        engine,
        stop: () => {
          clearInterval(timer);
          stopEngine(engine);
          port.onmessage = null;
        },
      });
      return { engine, route: createApiRouter(apiRoutes(engine)), userId: o.userId };
    };

    port.onmessage = async (ev) => {
      const msg: ToEngine = ev.data;
      if (msg.type === 'start') return begin(msg.options);
      if (msg.type === 'visible') {
        visible = msg.visible;
        const { engine } = await ready;
        if (visible) resumeDemo(engine);
        else pauseDemo(engine);
        return;
      }
      const { route, userId } = await ready;
      const res = await route(msg.method, msg.url, { body: msg.body, userId }).catch((err: unknown) => ({
        status: 500,
        body: { error: err instanceof Error ? err.message : String(err) },
      }));
      send({ type: 'response', id: msg.id, ...res });
    };
  });
}

/** 見えていない画面で、架空の値動きのために電池を使わない（実データの取得とアラートは続ける） */
function pauseDemo(e: Engine): void {
  e.market.sim.stop();
  e.news.stop();
}

function resumeDemo(e: Engine): void {
  e.market.sim.start();
  if (e.demoNews) e.news.start();
}
