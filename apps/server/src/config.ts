import type { AccessMode } from '@atlas/shared';
import { isLoopbackHost } from './access';
import { DEFAULT_MODEL, type LlmSettings } from './ai/claude';
import { BLOOMBERG_SECTIONS } from './providers/bloomberg';

export interface Config {
  port: number;
  host: string;
  access: AccessSettings;
  seed: number;
  simSpeed: number;
  respectMarketHours: boolean;
  newsIntervalMs: [number, number];
  staticDir: string | null;
  llm: LlmSettings;
  /** 実データ（外部 API）の設定 */
  realData: RealDataSettings;
  /** デモ（生成）ニュースを流すか */
  demoNews: boolean;
}

/**
 * サーバーを使える人の範囲
 * - loopback: このパソコンの中だけ（既定）
 * - password: パスワードを知っている人だけ
 * - public: 誰でも。シミュレーションだけを表示する
 */
export interface AccessSettings {
  mode: AccessMode;
  password: string | null;
}

export interface RealDataSettings {
  /** ATLAS_REAL_DATA=on で有効。無効時はすべてシミュレーション */
  enabled: boolean;
  /** ATLAS_REAL_DATA=on だが、誰でも見られるサーバーのため止めている */
  blocked: boolean;
  /** Bloomberg の公式 RSS（キー不要）。ATLAS_BLOOMBERG_RSS=off で無効 */
  bloomberg: boolean;
  /** 取得する分野（BLOOMBERG_SECTIONS のキー） */
  bloombergFeeds: string[];
  /** Coinbase Exchange の公開 API（キー不要）。ATLAS_COINBASE=off で無効 */
  coinbase: boolean;
  jquantsApiKey: string | null;
  /** J-Quants の 1 分あたりのリクエスト数。無料プランは 5 */
  jquantsPerMinute: number;
  fredApiKey: string | null;
  edinetApiKey: string | null;
  /** FRED の第三者著作物の系列（S&P 500・日経平均など、個人利用に限る）。ATLAS_FRED_PERSONAL_SERIES=off で無効 */
  fredPersonalSeries: boolean;
}

export const MIN_PASSWORD_LENGTH = 12;

const str = (v: string | undefined) => (v && v.trim() !== '' ? v.trim() : null);
const on = (v: string | undefined) => ['on', 'true', '1', 'yes'].includes((v ?? '').toLowerCase());
const off = (v: string | undefined) => ['off', 'false', '0', 'no'].includes((v ?? '').toLowerCase());

const int = (v: string | undefined, def: number) => {
  const n = Number(v);
  return v !== undefined && v !== '' && Number.isFinite(n) ? n : def;
};

function accessSettings(env: NodeJS.ProcessEnv, host: string): AccessSettings {
  const password = str(env.ATLAS_PASSWORD);
  if (password && password.length < MIN_PASSWORD_LENGTH) throw new Error(`ATLAS_PASSWORD は ${MIN_PASSWORD_LENGTH} 文字以上にしてください`);
  return { mode: password ? 'password' : isLoopbackHost(host) ? 'loopback' : 'public', password };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // ATLAS_LLM: on = 常に有効（`ant auth login` のプロファイル利用時など）, off = 無効, 未設定 = API キー/トークンがあれば有効
  const llmFlag = env.ATLAS_LLM?.toLowerCase();
  const hasCredential = Boolean(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN);
  const enabled = llmFlag === 'on' ? true : llmFlag === 'off' ? false : hasCredential;

  const host = str(env.HOST) ?? '127.0.0.1';
  const access = accessSettings(env, host);
  // Bloomberg・J-Quants・Coinbase・FRED の第三者系列は個人利用に限られるため、誰でも見られるサーバーでは実データを使わない
  const wanted = on(env.ATLAS_REAL_DATA);
  const realEnabled = wanted && access.mode !== 'public';
  const feeds = str(env.ATLAS_BLOOMBERG_FEEDS);
  const bloomberg = !off(env.ATLAS_BLOOMBERG_RSS);
  return {
    port: int(env.PORT, 8787),
    host,
    access,
    seed: int(env.ATLAS_SEED, Date.now() % 2 ** 31),
    simSpeed: int(env.ATLAS_SIM_SPEED, 10),
    respectMarketHours: env.ATLAS_RESPECT_MARKET_HOURS === 'true',
    newsIntervalMs: [int(env.ATLAS_NEWS_MIN_MS, 6_000), int(env.ATLAS_NEWS_MAX_MS, 14_000)],
    staticDir: env.ATLAS_STATIC_DIR ?? null,
    llm: {
      enabled,
      assistantModel: env.ATLAS_ASSISTANT_MODEL ?? DEFAULT_MODEL,
      enrichModel: env.ATLAS_ENRICH_MODEL ?? DEFAULT_MODEL,
    },
    realData: {
      enabled: realEnabled,
      blocked: wanted && !realEnabled,
      bloomberg,
      bloombergFeeds: feeds ? feeds.split(',').map((s) => s.trim().toLowerCase()).filter((s) => s in BLOOMBERG_SECTIONS) : Object.keys(BLOOMBERG_SECTIONS),
      coinbase: !off(env.ATLAS_COINBASE),
      jquantsApiKey: str(env.JQUANTS_API_KEY),
      jquantsPerMinute: Math.min(500, Math.max(1, int(env.JQUANTS_REQUESTS_PER_MINUTE, 5))),
      fredApiKey: str(env.FRED_API_KEY),
      edinetApiKey: str(env.EDINET_API_KEY),
      fredPersonalSeries: !off(env.ATLAS_FRED_PERSONAL_SERIES),
    },
    // 本物のニュースに架空の記事を混ぜない。混ぜたい場合だけ ATLAS_DEMO_NEWS=on
    demoNews: realEnabled && bloomberg ? on(env.ATLAS_DEMO_NEWS) : !off(env.ATLAS_DEMO_NEWS),
  };
}
