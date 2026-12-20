import { DEFAULT_MODEL, type LlmSettings } from './ai/claude';

export interface Config {
  port: number;
  host: string;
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

export interface RealDataSettings {
  /** ATLAS_REAL_DATA=on で有効。無効時はすべてシミュレーション */
  enabled: boolean;
  /** Coinbase Exchange の公開 API（キー不要）。ATLAS_COINBASE=off で無効 */
  coinbase: boolean;
  jquantsApiKey: string | null;
  fredApiKey: string | null;
  edinetApiKey: string | null;
  /** FRED の第三者著作物の系列（S&P 500・日経平均など）を使う。個人利用に限る */
  fredPersonalSeries: boolean;
}

const str = (v: string | undefined) => (v && v.trim() !== '' ? v.trim() : null);
const on = (v: string | undefined) => ['on', 'true', '1', 'yes'].includes((v ?? '').toLowerCase());
const off = (v: string | undefined) => ['off', 'false', '0', 'no'].includes((v ?? '').toLowerCase());

const int = (v: string | undefined, def: number) => {
  const n = Number(v);
  return v !== undefined && v !== '' && Number.isFinite(n) ? n : def;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // ATLAS_LLM: on = 常に有効（`ant auth login` のプロファイル利用時など）, off = 無効, 未設定 = API キー/トークンがあれば有効
  const llmFlag = env.ATLAS_LLM?.toLowerCase();
  const hasCredential = Boolean(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN);
  const enabled = llmFlag === 'on' ? true : llmFlag === 'off' ? false : hasCredential;
  return {
    port: int(env.PORT, 8787),
    host: env.HOST ?? '127.0.0.1',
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
      enabled: on(env.ATLAS_REAL_DATA),
      coinbase: !off(env.ATLAS_COINBASE),
      jquantsApiKey: str(env.JQUANTS_API_KEY),
      fredApiKey: str(env.FRED_API_KEY),
      edinetApiKey: str(env.EDINET_API_KEY),
      fredPersonalSeries: on(env.ATLAS_FRED_PERSONAL_SERIES),
    },
    demoNews: !off(env.ATLAS_DEMO_NEWS),
  };
}
