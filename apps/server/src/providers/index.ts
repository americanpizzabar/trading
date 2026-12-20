import { INSTRUMENTS, type NewsArticle } from '@atlas/shared';
import type { RealDataSettings } from '../config';
import { DisabledProvider, type MarketProvider, type ProviderBase } from './base';
import { CoinbaseProvider } from './coinbase';
import { EdinetProvider } from './edinet';
import { FredProvider } from './fred';
import type { FetchFn } from './http';
import { JQuantsProvider } from './jquants';

export interface RealDataProviders {
  /** 価格データの提供元（優先順） */
  market: MarketProvider[];
  /** 開示ニュース（EDINET） */
  edinet: EdinetProvider | null;
  /** 状態表示のみ（無効な提供元と EDINET） */
  statusOnly: ProviderBase[];
}

export interface ProviderDeps {
  publishNews: (article: NewsArticle, opts: { silent: boolean }) => boolean;
  fetch?: FetchFn;
}

const FRED_TERMS = 'https://fred.stlouisfed.org/docs/api/terms_of_use.html';

/** 設定から実データの提供元を組み立てる。キーのない提供元は「無効」として表示だけ行う */
export function buildProviders(cfg: RealDataSettings, deps: ProviderDeps): RealDataProviders {
  const market: MarketProvider[] = [];
  const statusOnly: ProviderBase[] = [];
  let edinet: EdinetProvider | null = null;
  const enableHint = (key: string) => (cfg.enabled ? `${key} を設定すると有効になります` : `ATLAS_REAL_DATA=on と ${key} を設定すると有効になります`);
  const fetchOpt = deps.fetch ? { fetch: deps.fetch } : {};

  if (cfg.enabled && cfg.coinbase) market.push(new CoinbaseProvider(INSTRUMENTS, fetchOpt));
  else {
    statusOnly.push(
      new DisabledProvider('coinbase', 'Coinbase Exchange', '暗号資産（リアルタイム）', cfg.enabled ? 'ATLAS_COINBASE=off のため無効' : 'ATLAS_REAL_DATA=on で有効になります（キー不要）'),
    );
  }

  if (cfg.enabled && cfg.jquantsApiKey) market.push(new JQuantsProvider({ apiKey: cfg.jquantsApiKey, ...fetchOpt }));
  else statusOnly.push(new DisabledProvider('jquants', 'J-Quants', '日本株・TOPIX（日次）', enableHint('JQUANTS_API_KEY')));

  if (cfg.enabled && cfg.fredApiKey) {
    market.push(new FredProvider({ apiKey: cfg.fredApiKey, personalSeries: cfg.fredPersonalSeries, ...fetchOpt }));
  } else {
    statusOnly.push(new DisabledProvider('fred', 'FRED', '為替・米国債利回り・原油（日次）', enableHint('FRED_API_KEY'), { termsUrl: FRED_TERMS }));
  }

  if (cfg.enabled && cfg.edinetApiKey) {
    edinet = new EdinetProvider({ apiKey: cfg.edinetApiKey, publish: deps.publishNews, ...fetchOpt });
    statusOnly.push(edinet);
  } else {
    statusOnly.push(new DisabledProvider('edinet', 'EDINET', '日本株の法定開示', enableHint('EDINET_API_KEY')));
  }

  return { market, edinet, statusOnly };
}
