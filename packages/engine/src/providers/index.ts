import { INSTRUMENTS, type NewsArticle } from '@atlas/shared';
import type { RealDataSettings } from '../settings';
import { DisabledProvider, type MarketProvider, type NewsProvider, type ProviderBase } from './base';
import { BLOOMBERG_TERMS, BloombergProvider } from './bloomberg';
import { CoinbaseProvider, type SocketLike } from './coinbase';
import type { DailyCache } from './daily';
import { EdinetProvider } from './edinet';
import { FredProvider } from './fred';
import type { FetchFn } from './http';
import { JQuantsProvider } from './jquants';
import type { ProviderBaseUrls } from './urls';

export interface RealDataProviders {
  /** 価格データの提供元（優先順） */
  market: MarketProvider[];
  /** ニュース（Bloomberg の RSS） */
  bloomberg: BloombergProvider | null;
  /** 開示ニュース（EDINET） */
  edinet: EdinetProvider | null;
  /** 状態表示のみ（無効な提供元と、起動・停止を呼び出し側で行うニュースの提供元） */
  statusOnly: ProviderBase[];
}

/** ニュースの配信先 */
export interface NewsSink {
  /** 銘柄・トピックなどをローカルの規則で付ける */
  tag: (article: NewsArticle) => NewsArticle;
  publish: (article: NewsArticle, opts: { silent: boolean }) => boolean;
  replace: (article: NewsArticle) => void;
  remove: (id: string) => void;
}

/** アクセスを断られたあと、次に試してよい時刻の控え（起動し直しても待つため） */
export interface Backoff {
  load(): Promise<number>;
  save(until: number): Promise<void>;
}

export interface ProviderDeps {
  news: NewsSink;
  /** 画面を開いている人がいるか */
  hasViewers?: () => boolean;
  fetch?: FetchFn;
  /** Coinbase の WebSocket の開き方 */
  openSocket?: (url: string) => SocketLike;
  /** API の接続先を差し替える（ブラウザーでは、キーを持つ中継サーバーを通す） */
  baseUrls?: ProviderBaseUrls;
  /** 取得済みの日足の保存先 */
  dailyCache?: DailyCache;
  /** Bloomberg に断られたときの控え */
  backoff?: Backoff;
}

const FRED_TERMS = 'https://fred.stlouisfed.org/docs/api/terms_of_use.html';

/** 設定から実データの提供元を組み立てる。使わない提供元は「無効」として理由だけを表示する */
export function buildProviders(cfg: RealDataSettings, deps: ProviderDeps): RealDataProviders {
  const market: MarketProvider[] = [];
  const news: NewsProvider[] = [];
  const disabled: ProviderBase[] = [];
  const fetchOpt = deps.fetch ? { fetch: deps.fetch } : {};
  const base = (id: keyof ProviderBaseUrls) => (deps.baseUrls ? { baseUrl: deps.baseUrls[id] } : {});
  const cacheOpt = deps.dailyCache ? { cache: deps.dailyCache } : {};
  // 無効の理由。key は必要な API キーの環境変数（キー不要なら null）
  const hint = (key: string | null) => {
    if (cfg.disabledReason) return cfg.disabledReason;
    if (!cfg.enabled) return key ? `ATLAS_REAL_DATA=on と ${key} を設定すると有効になります` : 'ATLAS_REAL_DATA=on で有効になります（キー不要）';
    return `${key} を設定すると有効になります`;
  };

  let bloomberg: BloombergProvider | null = null;
  if (cfg.enabled && cfg.bloomberg) {
    bloomberg = new BloombergProvider({ sections: cfg.bloombergFeeds, ...deps.news, ...(deps.hasViewers ? { hasViewers: deps.hasViewers } : {}), ...(deps.backoff ? { backoff: deps.backoff } : {}), ...base('bloomberg'), ...fetchOpt });
    news.push(bloomberg);
  } else {
    disabled.push(
      new DisabledProvider('bloomberg', 'Bloomberg', '世界の金融ニュース（公式 RSS）', cfg.enabled ? 'ATLAS_BLOOMBERG_RSS=off のため無効' : hint(null), { termsUrl: BLOOMBERG_TERMS }),
    );
  }

  if (cfg.enabled && cfg.coinbase) market.push(new CoinbaseProvider(INSTRUMENTS, { ...(deps.openSocket ? { openSocket: deps.openSocket } : {}), ...(deps.baseUrls ? {} : fetchOpt) }));
  else disabled.push(new DisabledProvider('coinbase', 'Coinbase Exchange', '暗号資産（リアルタイム）', cfg.enabled ? 'ATLAS_COINBASE=off のため無効' : hint(null)));

  if (cfg.enabled && cfg.jquantsApiKey) market.push(new JQuantsProvider({ apiKey: cfg.jquantsApiKey, requestsPerMinute: cfg.jquantsPerMinute, ...cacheOpt, ...base('jquants'), ...fetchOpt }));
  else disabled.push(new DisabledProvider('jquants', 'J-Quants', '日本株（日次。無料プランは約 12 週間遅れ）', hint('JQUANTS_API_KEY')));

  if (cfg.enabled && cfg.fredApiKey) market.push(new FredProvider({ apiKey: cfg.fredApiKey, personalSeries: cfg.fredPersonalSeries, ...cacheOpt, ...base('fred'), ...fetchOpt }));
  else disabled.push(new DisabledProvider('fred', 'FRED', '為替・米国債利回り・原油・主要指数（日次）', hint('FRED_API_KEY'), { termsUrl: FRED_TERMS }));

  let edinet: EdinetProvider | null = null;
  if (cfg.enabled && cfg.edinetApiKey) {
    edinet = new EdinetProvider({ apiKey: cfg.edinetApiKey, publish: deps.news.publish, ...base('edinet'), ...fetchOpt });
    news.push(edinet);
  } else disabled.push(new DisabledProvider('edinet', 'EDINET', '日本株の法定開示', hint('EDINET_API_KEY')));

  return { market, bloomberg, edinet, statusOnly: [...news, ...disabled] };
}
