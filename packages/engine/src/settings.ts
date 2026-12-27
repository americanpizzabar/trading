// エンジン（価格・ニュースなどの計算部分）の設定。サーバーでは環境変数から、ブラウザーでは中継サーバーの応答から作る

export interface RealDataSettings {
  /** 実データを使うか。無効時はすべてシミュレーション */
  enabled: boolean;
  /** 実データを使わない理由（画面の「データソース」に表示する）。省略時は設定方法を案内する */
  disabledReason?: string;
  /** Bloomberg の公式 RSS（キー不要） */
  bloomberg: boolean;
  /** 取得する分野（BLOOMBERG_SECTIONS のキー） */
  bloombergFeeds: string[];
  /** Coinbase Exchange の公開 API（キー不要） */
  coinbase: boolean;
  jquantsApiKey: string | null;
  /** J-Quants の 1 分あたりのリクエスト数。無料プランは 5 */
  jquantsPerMinute: number;
  fredApiKey: string | null;
  edinetApiKey: string | null;
  /** FRED の第三者著作物の系列（S&P 500・日経平均など、個人利用に限る） */
  fredPersonalSeries: boolean;
}

export interface EngineSettings {
  /** 乱数の種。同じ日に同じ種なら、同じ値動きの履歴になる */
  seed: number;
  simSpeed: number;
  respectMarketHours: boolean;
  newsIntervalMs: [number, number];
  /** デモ（生成）ニュースを流すか */
  demoNews: boolean;
  realData: RealDataSettings;
}

/** 実データを一切使わない設定 */
export const NO_REAL_DATA: RealDataSettings = {
  enabled: false,
  bloomberg: true,
  bloombergFeeds: [],
  coinbase: true,
  jquantsApiKey: null,
  jquantsPerMinute: 5,
  fredApiKey: null,
  edinetApiKey: null,
  fredPersonalSeries: true,
};
