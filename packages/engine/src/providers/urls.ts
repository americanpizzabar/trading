/** 外部 API の接続先 */
export interface ProviderBaseUrls {
  bloomberg: string;
  fred: string;
  jquants: string;
  edinet: string;
}

export const UPSTREAM_URLS: ProviderBaseUrls = {
  bloomberg: 'https://www.bloomberg.com',
  fred: 'https://api.stlouisfed.org/fred',
  jquants: 'https://api.jquants.com/v2',
  edinet: 'https://api.edinet-fsa.go.jp/api/v2',
};
