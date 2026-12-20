import type { Instrument, Region, TradingSession } from './types';

// 銘柄マスター（MVP 用サンプル）
// 価格・時価総額・バリュエーションはデモ用の概算値であり、実際の市場データではない。

const TSE: TradingSession = { timeZone: 'Asia/Tokyo', sessions: [['09:00', '11:30'], ['12:30', '15:30']] };
const NYSE: TradingSession = { timeZone: 'America/New_York', sessions: [['09:30', '16:00']] };

type EqTuple = [
  symbol: string,
  nameJa: string,
  nameEn: string,
  sector: string,
  price: number,
  mcapUsdBn: number,
  per: number | null,
  pbr: number,
  dividendYield: number,
  vol: number,
  aliases?: string[],
];

function jpEquity(t: EqTuple): Instrument {
  const [symbol, nameJa, nameEn, sector, price, mcap, per, pbr, dy, vol, aliases = []] = t;
  return {
    id: `${symbol}.T`,
    symbol,
    exchange: 'TSE',
    nameJa,
    nameEn,
    assetClass: 'equity',
    currency: 'JPY',
    country: 'JP',
    region: 'JP',
    sector,
    basePrice: price,
    volatility: vol,
    decimals: price < 1000 ? 1 : 0,
    marketCapUsdBn: mcap,
    per,
    pbr,
    dividendYield: dy,
    aliases: [nameJa, nameEn, ...aliases],
    hours: TSE,
  };
}

function usEquity(t: EqTuple): Instrument {
  const [symbol, nameJa, nameEn, sector, price, mcap, per, pbr, dy, vol, aliases = []] = t;
  return {
    id: `${symbol}.US`,
    symbol,
    exchange: 'US',
    nameJa,
    nameEn,
    assetClass: 'equity',
    currency: 'USD',
    country: 'US',
    region: 'US',
    sector,
    basePrice: price,
    volatility: vol,
    decimals: 2,
    marketCapUsdBn: mcap,
    per,
    pbr,
    dividendYield: dy,
    aliases: [nameJa, nameEn, symbol, ...aliases],
    hours: NYSE,
  };
}

const JP_EQUITIES: EqTuple[] = [
  ['7203', 'トヨタ自動車', 'Toyota Motor', '輸送用機器', 2900, 260, 9.5, 1.1, 2.9, 0.28, ['トヨタ', 'Toyota']],
  ['7267', '本田技研工業', 'Honda Motor', '輸送用機器', 1550, 50, 7.8, 0.6, 4.3, 0.3, ['ホンダ', 'Honda']],
  ['6758', 'ソニーグループ', 'Sony Group', '電気機器', 3600, 150, 20, 2.6, 0.6, 0.3, ['ソニー', 'Sony']],
  ['6861', 'キーエンス', 'Keyence', '電気機器', 62000, 100, 38, 5.2, 0.5, 0.28],
  ['6501', '日立製作所', 'Hitachi', '電気機器', 4100, 125, 26, 3.4, 1.0, 0.3, ['日立', 'Hitachi']],
  ['8035', '東京エレクトロン', 'Tokyo Electron', '電気機器', 26000, 80, 24, 6.5, 1.8, 0.45, ['東エレク']],
  ['6857', 'アドバンテスト', 'Advantest', '電気機器', 9800, 50, 40, 12, 0.4, 0.55],
  ['6920', 'レーザーテック', 'Lasertec', '電気機器', 18000, 11, 30, 10, 1.2, 0.6],
  ['9984', 'ソフトバンクグループ', 'SoftBank Group', '情報・通信', 11000, 110, 18, 2.0, 0.4, 0.5, ['ソフトバンクG', 'SoftBank']],
  ['9432', '日本電信電話', 'NTT', '情報・通信', 155, 90, 11, 1.4, 3.4, 0.18, ['NTT']],
  ['9433', 'KDDI', 'KDDI', '情報・通信', 2500, 70, 14, 1.9, 3.1, 0.18],
  ['8306', '三菱UFJフィナンシャル・グループ', 'Mitsubishi UFJ Financial', '銀行業', 2000, 160, 13, 1.2, 3.2, 0.3, ['三菱UFJ', 'MUFG']],
  ['8316', '三井住友フィナンシャルグループ', 'Sumitomo Mitsui Financial', '銀行業', 3900, 100, 12, 1.0, 3.5, 0.3, ['三井住友FG', 'SMFG']],
  ['8411', 'みずほフィナンシャルグループ', 'Mizuho Financial', '銀行業', 4200, 70, 11, 1.0, 3.4, 0.3, ['みずほ', 'Mizuho']],
  ['8766', '東京海上ホールディングス', 'Tokio Marine', '保険業', 5800, 75, 13, 2.0, 2.8, 0.25, ['東京海上']],
  ['8058', '三菱商事', 'Mitsubishi Corp', '卸売業', 3000, 80, 10, 1.2, 3.3, 0.25],
  ['8001', '伊藤忠商事', 'Itochu', '卸売業', 7900, 75, 13, 2.0, 2.5, 0.22, ['伊藤忠']],
  ['4063', '信越化学工業', 'Shin-Etsu Chemical', '化学', 5200, 70, 18, 2.3, 2.0, 0.28, ['信越化学']],
  ['4502', '武田薬品工業', 'Takeda Pharmaceutical', '医薬品', 4300, 45, 30, 1.0, 4.5, 0.22, ['武田薬品', 'Takeda']],
  ['4568', '第一三共', 'Daiichi Sankyo', '医薬品', 3800, 48, 35, 5.0, 0.8, 0.35],
  ['4519', '中外製薬', 'Chugai Pharmaceutical', '医薬品', 7000, 75, 35, 7.0, 1.4, 0.28],
  ['9983', 'ファーストリテイリング', 'Fast Retailing', '小売業', 52000, 110, 40, 8.0, 0.8, 0.28, ['ユニクロ', 'ファストリ']],
  ['7974', '任天堂', 'Nintendo', 'その他製品', 11000, 95, 45, 6.0, 1.2, 0.3, ['Nintendo']],
  ['6098', 'リクルートホールディングス', 'Recruit Holdings', 'サービス業', 9500, 100, 38, 9.0, 0.3, 0.32, ['リクルート']],
  ['7011', '三菱重工業', 'Mitsubishi Heavy Industries', '機械', 3800, 85, 40, 4.5, 0.6, 0.4, ['三菱重工']],
  ['6367', 'ダイキン工業', 'Daikin Industries', '機械', 18000, 35, 28, 2.6, 1.6, 0.27, ['ダイキン']],
  ['9101', '日本郵船', 'NYK Line', '海運業', 5300, 15, 6, 0.9, 4.5, 0.38],
  ['5401', '日本製鉄', 'Nippon Steel', '鉄鋼', 3200, 22, 8, 0.6, 5.0, 0.3],
  ['2914', '日本たばこ産業', 'Japan Tobacco', '食料品', 4400, 52, 15, 1.9, 4.6, 0.18, ['JT']],
  ['8801', '三井不動産', 'Mitsui Fudosan', '不動産業', 1500, 28, 15, 1.3, 2.0, 0.27],
];

const US_EQUITIES: EqTuple[] = [
  ['AAPL', 'アップル', 'Apple', '情報技術', 250, 3800, 33, 50, 0.4, 0.25, ['iPhone']],
  ['MSFT', 'マイクロソフト', 'Microsoft', '情報技術', 480, 3600, 35, 11, 0.7, 0.24],
  ['NVDA', 'エヌビディア', 'NVIDIA', '情報技術', 180, 4400, 45, 40, 0.02, 0.5],
  ['AVGO', 'ブロードコム', 'Broadcom', '情報技術', 350, 1650, 40, 14, 0.7, 0.45],
  ['AMD', 'AMD', 'Advanced Micro Devices', '情報技術', 170, 280, 40, 4.5, 0, 0.55],
  ['ORCL', 'オラクル', 'Oracle', '情報技術', 220, 620, 40, 25, 0.8, 0.4],
  ['PLTR', 'パランティア', 'Palantir', '情報技術', 180, 420, 300, 60, 0, 0.7],
  ['GOOGL', 'アルファベット', 'Alphabet', 'コミュニケーション', 250, 3000, 24, 7.5, 0.4, 0.3, ['Google', 'グーグル']],
  ['META', 'メタ・プラットフォームズ', 'Meta Platforms', 'コミュニケーション', 700, 1750, 26, 9, 0.3, 0.38, ['Facebook']],
  ['NFLX', 'ネットフリックス', 'Netflix', 'コミュニケーション', 1100, 470, 45, 18, 0, 0.38],
  ['AMZN', 'アマゾン・ドット・コム', 'Amazon', '一般消費財', 230, 2450, 34, 7, 0, 0.32, ['アマゾン']],
  ['TSLA', 'テスラ', 'Tesla', '一般消費財', 400, 1300, 150, 15, 0, 0.65],
  ['HD', 'ホーム・デポ', 'Home Depot', '一般消費財', 400, 400, 27, 80, 2.3, 0.22],
  ['JPM', 'JPモルガン・チェース', 'JPMorgan Chase', '金融', 300, 830, 15, 2.4, 1.9, 0.24, ['JPモルガン']],
  ['BAC', 'バンク・オブ・アメリカ', 'Bank of America', '金融', 50, 380, 14, 1.3, 2.2, 0.28],
  ['V', 'ビザ', 'Visa', '金融', 350, 680, 31, 16, 0.7, 0.2],
  ['GS', 'ゴールドマン・サックス', 'Goldman Sachs', '金融', 750, 230, 16, 2.1, 1.6, 0.3],
  ['LLY', 'イーライリリー', 'Eli Lilly', 'ヘルスケア', 800, 720, 50, 50, 0.7, 0.35],
  ['UNH', 'ユナイテッドヘルス', 'UnitedHealth', 'ヘルスケア', 330, 300, 14, 3, 2.6, 0.35],
  ['JNJ', 'ジョンソン・エンド・ジョンソン', 'Johnson & Johnson', 'ヘルスケア', 180, 430, 17, 5.5, 2.9, 0.17],
  ['XOM', 'エクソンモービル', 'Exxon Mobil', 'エネルギー', 115, 490, 15, 1.9, 3.4, 0.24],
  ['CVX', 'シェブロン', 'Chevron', 'エネルギー', 155, 270, 16, 1.8, 4.3, 0.25],
  ['CAT', 'キャタピラー', 'Caterpillar', '資本財', 520, 245, 25, 15, 1.1, 0.3],
  ['BA', 'ボーイング', 'Boeing', '資本財', 220, 165, null, 0, 0, 0.4],
  ['GE', 'GEエアロスペース', 'GE Aerospace', '資本財', 300, 320, 40, 15, 0.5, 0.32],
  ['WMT', 'ウォルマート', 'Walmart', '生活必需品', 100, 800, 38, 9, 0.9, 0.18],
  ['KO', 'コカ・コーラ', 'Coca-Cola', '生活必需品', 70, 300, 24, 10, 2.9, 0.15],
  ['PG', 'プロクター・アンド・ギャンブル', 'Procter & Gamble', '生活必需品', 155, 365, 24, 7, 2.6, 0.15, ['P&G']],
  ['COST', 'コストコ', 'Costco', '生活必需品', 950, 420, 52, 15, 0.5, 0.2],
];

type IdxTuple = [
  id: string,
  nameJa: string,
  nameEn: string,
  country: string,
  region: Region,
  price: number,
  vol: number,
  geo: { lat: number; lon: number; isoNumeric: string },
  hours: TradingSession,
  currency: string,
];

const INDICES: IdxTuple[] = [
  ['NKY', '日経平均株価', 'Nikkei 225', 'JP', 'JP', 48500, 0.2, { lat: 35.68, lon: 139.69, isoNumeric: '392' }, TSE, 'JPY'],
  ['TPX', 'TOPIX', 'TOPIX', 'JP', 'JP', 3300, 0.17, { lat: 35.68, lon: 139.69, isoNumeric: '392' }, TSE, 'JPY'],
  ['SPX', 'S&P 500', 'S&P 500', 'US', 'US', 6800, 0.16, { lat: 40.71, lon: -74.0, isoNumeric: '840' }, NYSE, 'USD'],
  ['NDX', 'ナスダック100', 'NASDAQ 100', 'US', 'US', 25000, 0.22, { lat: 40.71, lon: -74.0, isoNumeric: '840' }, NYSE, 'USD'],
  ['DJI', 'NYダウ', 'Dow Jones Industrial', 'US', 'US', 47000, 0.15, { lat: 40.71, lon: -74.0, isoNumeric: '840' }, NYSE, 'USD'],
  ['TSX', 'S&P/TSX総合', 'S&P/TSX Composite', 'CA', 'AMERICAS', 30000, 0.14, { lat: 43.65, lon: -79.38, isoNumeric: '124' }, { timeZone: 'America/Toronto', sessions: [['09:30', '16:00']] }, 'CAD'],
  ['IBOV', 'ボベスパ', 'Bovespa', 'BR', 'AMERICAS', 160000, 0.22, { lat: -23.55, lon: -46.63, isoNumeric: '076' }, { timeZone: 'America/Sao_Paulo', sessions: [['10:00', '17:00']] }, 'BRL'],
  ['UKX', 'FTSE100', 'FTSE 100', 'GB', 'EU', 9600, 0.14, { lat: 51.51, lon: -0.13, isoNumeric: '826' }, { timeZone: 'Europe/London', sessions: [['08:00', '16:30']] }, 'GBP'],
  ['DAX', 'DAX', 'DAX 40', 'DE', 'EU', 24000, 0.18, { lat: 50.11, lon: 8.68, isoNumeric: '276' }, { timeZone: 'Europe/Berlin', sessions: [['09:00', '17:30']] }, 'EUR'],
  ['CAC', 'CAC40', 'CAC 40', 'FR', 'EU', 8100, 0.17, { lat: 48.86, lon: 2.35, isoNumeric: '250' }, { timeZone: 'Europe/Paris', sessions: [['09:00', '17:30']] }, 'EUR'],
  ['SHCOMP', '上海総合', 'Shanghai Composite', 'CN', 'ASIA', 3900, 0.2, { lat: 31.23, lon: 121.47, isoNumeric: '156' }, { timeZone: 'Asia/Shanghai', sessions: [['09:30', '11:30'], ['13:00', '15:00']] }, 'CNY'],
  ['HSI', 'ハンセン', 'Hang Seng', 'HK', 'ASIA', 26000, 0.24, { lat: 22.32, lon: 114.17, isoNumeric: '344' }, { timeZone: 'Asia/Hong_Kong', sessions: [['09:30', '12:00'], ['13:00', '16:00']] }, 'HKD'],
  ['KOSPI', 'KOSPI', 'KOSPI', 'KR', 'ASIA', 3900, 0.22, { lat: 37.57, lon: 126.98, isoNumeric: '410' }, { timeZone: 'Asia/Seoul', sessions: [['09:00', '15:30']] }, 'KRW'],
  ['TWSE', '台湾加権', 'TAIEX', 'TW', 'ASIA', 27000, 0.22, { lat: 25.03, lon: 121.56, isoNumeric: '158' }, { timeZone: 'Asia/Taipei', sessions: [['09:00', '13:30']] }, 'TWD'],
  ['SENSEX', 'SENSEX', 'BSE Sensex', 'IN', 'ASIA', 85000, 0.15, { lat: 19.08, lon: 72.88, isoNumeric: '356' }, { timeZone: 'Asia/Kolkata', sessions: [['09:15', '15:30']] }, 'INR'],
  ['AS51', 'S&P/ASX200', 'S&P/ASX 200', 'AU', 'OCEANIA', 8700, 0.14, { lat: -33.87, lon: 151.21, isoNumeric: '036' }, { timeZone: 'Australia/Sydney', sessions: [['10:00', '16:00']] }, 'AUD'],
];

/** 指数の通称（ニュースのタグ付け・コマンド解決用） */
const INDEX_ALIASES: Record<string, string[]> = {
  NKY: ['日経平均', '日経225', 'Nikkei'],
  TPX: ['東証株価指数'],
  SPX: ['S&P500', 'S&P 500', '米国株'],
  NDX: ['ナスダック', 'NASDAQ', 'Nasdaq'],
  DJI: ['ダウ平均', 'NYダウ', 'Dow Jones'],
  UKX: ['FTSE'],
  HSI: ['香港株', 'ハンセン指数'],
  SHCOMP: ['上海株', '中国株'],
  TWSE: ['台湾株'],
  AS51: ['豪州株'],
};

type SimpleTuple = [id: string, nameJa: string, nameEn: string, price: number, vol: number, decimals: number, aliases?: string[]];

const FX: SimpleTuple[] = [
  ['USDJPY', 'ドル/円', 'USD/JPY', 152.3, 0.1, 3, ['ドル円', '円安', '円高']],
  ['EURUSD', 'ユーロ/ドル', 'EUR/USD', 1.17, 0.08, 5, ['ユーロドル']],
  ['EURJPY', 'ユーロ/円', 'EUR/JPY', 178.2, 0.1, 3, ['ユーロ円']],
  ['GBPUSD', 'ポンド/ドル', 'GBP/USD', 1.34, 0.09, 5],
  ['GBPJPY', 'ポンド/円', 'GBP/JPY', 204.1, 0.11, 3],
  ['AUDUSD', '豪ドル/ドル', 'AUD/USD', 0.66, 0.1, 5],
  ['AUDJPY', '豪ドル/円', 'AUD/JPY', 100.5, 0.12, 3],
  ['USDCNH', 'ドル/人民元', 'USD/CNH', 7.1, 0.05, 4, ['人民元']],
];

const CRYPTO: SimpleTuple[] = [
  ['BTCUSD', 'ビットコイン', 'Bitcoin', 98000, 0.55, 0, ['BTC', 'ビットコイン', 'Bitcoin']],
  ['ETHUSD', 'イーサリアム', 'Ethereum', 3500, 0.7, 2, ['ETH', 'イーサリアム', 'Ethereum']],
  ['SOLUSD', 'ソラナ', 'Solana', 200, 0.9, 2, ['SOL', 'Solana']],
  ['XRPUSD', 'XRP', 'XRP', 2.3, 0.9, 4, ['XRP', 'リップル']],
];

const COMMODITIES: SimpleTuple[] = [
  ['WTI', 'WTI原油', 'WTI Crude', 70, 0.35, 2, ['原油', 'WTI', 'OPEC']],
  ['BRENT', 'ブレント原油', 'Brent Crude', 74, 0.33, 2, ['ブレント']],
  ['GOLD', '金', 'Gold', 4200, 0.18, 1, ['金価格', 'ゴールド', 'Gold']],
  ['SILVER', '銀', 'Silver', 50, 0.3, 3, ['銀価格']],
  ['COPPER', '銅', 'Copper', 5.0, 0.25, 4, ['銅価格']],
  ['NATGAS', '天然ガス', 'Natural Gas', 4.0, 0.6, 3, ['天然ガス', 'LNG']],
];

type RateTuple = [id: string, nameJa: string, nameEn: string, country: string, region: Region, yieldPct: number];
const RATES: RateTuple[] = [
  ['US10Y', '米国債10年', 'US 10Y Treasury', 'US', 'US', 4.2],
  ['US2Y', '米国債2年', 'US 2Y Treasury', 'US', 'US', 3.6],
  ['JP10Y', '日本国債10年', 'JGB 10Y', 'JP', 'JP', 1.8],
  ['DE10Y', 'ドイツ国債10年', 'Bund 10Y', 'DE', 'EU', 2.6],
];

function simple(t: SimpleTuple, assetClass: 'fx' | 'crypto' | 'commodity', exchange: string): Instrument {
  const [id, nameJa, nameEn, price, vol, decimals, aliases = []] = t;
  return {
    id,
    symbol: id,
    exchange,
    nameJa,
    nameEn,
    assetClass,
    currency: assetClass === 'fx' ? id.slice(3) : 'USD',
    country: assetClass === 'fx' ? '' : 'US',
    region: 'GLOBAL',
    basePrice: price,
    volatility: vol,
    decimals,
    aliases: [nameJa, nameEn, ...aliases],
  };
}

export const INSTRUMENTS: Instrument[] = [
  ...INDICES.map(([id, nameJa, nameEn, country, region, price, vol, geo, hours, currency]): Instrument => ({
    id,
    symbol: id,
    exchange: 'INDEX',
    nameJa,
    nameEn,
    assetClass: 'index',
    currency,
    country,
    region,
    basePrice: price,
    volatility: vol,
    decimals: 2,
    aliases: [nameJa, nameEn, ...(INDEX_ALIASES[id] ?? [])],
    geo,
    hours,
  })),
  ...JP_EQUITIES.map(jpEquity),
  ...US_EQUITIES.map(usEquity),
  ...FX.map((t) => simple(t, 'fx', 'FX')),
  ...CRYPTO.map((t) => simple(t, 'crypto', 'CRYPTO')),
  ...COMMODITIES.map((t) => simple(t, 'commodity', 'COMDTY')),
  ...RATES.map(([id, nameJa, nameEn, country, region, y]): Instrument => ({
    id,
    symbol: id,
    exchange: 'RATES',
    nameJa,
    nameEn,
    assetClass: 'rate',
    currency: '%',
    country,
    region,
    basePrice: y,
    volatility: 0.12,
    decimals: 3,
    aliases: [nameJa, nameEn],
  })),
];

const BY_ID = new Map(INSTRUMENTS.map((i) => [i.id, i]));

export function getInstrument(id: string): Instrument | undefined {
  return BY_ID.get(id);
}

export function requireInstrument(id: string): Instrument {
  const inst = BY_ID.get(id);
  if (!inst) throw new Error(`Unknown instrument: ${id}`);
  return inst;
}

/** ティッカーテープに流す主要銘柄 */
export const TICKER_TAPE_IDS = [
  'NKY', 'TPX', 'SPX', 'NDX', 'DJI', 'DAX', 'UKX', 'HSI', 'SHCOMP',
  'USDJPY', 'EURUSD', 'EURJPY', 'BTCUSD', 'ETHUSD', 'WTI', 'GOLD', 'US10Y', 'JP10Y',
];

/** デフォルトのウォッチリスト */
export const DEFAULT_WATCHLIST = [
  '7203.T', '6758.T', '9984.T', '8035.T', '8306.T', '9983.T', '7974.T',
  'AAPL.US', 'NVDA.US', 'MSFT.US', 'TSLA.US', 'AMZN.US',
  'USDJPY', 'BTCUSD', 'GOLD',
];

/** 現在時刻に取引所が立会中かどうか（祝日は未考慮） */
export function isMarketOpen(hours: TradingSession | undefined, now: Date = new Date()): boolean {
  if (!hours) return true; // FX・暗号資産・先物は 24 時間扱い
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: hours.timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const weekday = get('weekday');
  if (weekday === 'Sat' || weekday === 'Sun') return false;
  const hhmm = `${get('hour')}:${get('minute')}`;
  return hours.sessions.some(([open, close]) => hhmm >= open && hhmm < close);
}
