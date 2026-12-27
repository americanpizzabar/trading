import type { Region } from '@atlas/shared';

// 英語ニュース用のタグ付け規則。
// 実際の英語記事では、別名辞書や短いキーワードだけだと一般的な単語と取り違えるため（cost と COST、
// Amazon の熱帯雨林、H-1B Visa、Silver Lake など）、大文字・小文字と前後の語で判断する。

export interface TagRule {
  re: RegExp;
  ids: string[];
  /** この表現も本文にあるときだけ付ける */
  needs?: RegExp;
}

/** 別名辞書では判断できない銘柄名。ここにある名前は辞書より優先する */
const COMPANIES: TagRule[] = [
  { re: /\bAmazon\b(?!['’]?s? (?:[Rr]ain ?forest|[Rr]iver|[Bb]asin|[Ff]orest|[Jj]ungle|[Dd]eforestation|[Rr]egion))/, ids: ['AMZN.US'] },
  { re: /\bOracle\b(?! of\b)/, ids: ['ORCL.US'] },
  {
    re: /(?<!\b(?:H-1B|H-2A|H-2B|[Gg]olden|[Gg]old|[Ss]tudent|[Ww]ork|[Tt]ourist|[Tt]ravel|[Ee]ntry|[Ii]nvestor|[Rr]esidency|[Nn]omad|[Ss]killed|US|UK|EU) )\bVisa\b(?![ -](?:[Ff]ree|[Ff]ees?|[Rr]ules?|[Bb]ans?|[Pp]rogram(?:me)?s?|[Hh]olders?|[Aa]pplica(?:nts?|tions?)|[Cc]urbs?|[Rr]estrictions?|[Pp]olic(?:y|ies)|[Rr]equirements?|[Pp]rocess(?:ing)?|[Cc]rackdown|[Oo]verhaul|[Ww]aivers?|[Ss]ystem|[Ff]raud|[Ll]ottery|[Cc]osts?|[Dd]elays?|[Ii]nterviews?|[Cc]aps?|[Ii]ssu))/,
    ids: ['V.US'],
  },
  { re: /\bMeta\b(?!-)(?! [Aa]naly)/, ids: ['META.US'] },
  { re: /\bJPMorgan\b/, ids: ['JPM.US'] },
  { re: /\bGoldman\b/, ids: ['GS.US'] },
  { re: /\bBofA\b/, ids: ['BAC.US'] },
  { re: /\bExxon\b/, ids: ['XOM.US'] },
  { re: /\bLilly\b/, ids: ['LLY.US'] },
  { re: /\bAMD\b/, ids: ['AMD.US'] },
  { re: /\bJ&J\b/, ids: ['JNJ.US'] },
  { re: /\bP&G\b/, ids: ['PG.US'] },
  { re: /\bUniqlo\b/, ids: ['9983.T'] },
  { re: /\bNTT\b/, ids: ['9432.T'] },
  { re: /\bMitsubishi UFJ\b/, ids: ['8306.T'] },
  { re: /\bSumitomo Mitsui\b/, ids: ['8316.T'] },
  { re: /\bMitsubishi Heavy\b/, ids: ['7011.T'] },
];

/** 辞書による照合をやめて、上の規則と MACRO に任せる名前（小文字） */
export const RULE_ONLY_NAMES = new Set(['amazon', 'oracle', 'visa', 'gold', 'silver', 'copper']);

const US = /\bUS\b|\bU\.S\.|\bAmericans?\b|\bFed\b|\bFederal Reserve\b/;

const MACRO: TagRule[] = [
  // 金融政策・債券
  { re: /\bFed\b|\bFederal Reserve\b|\bFOMC\b/, ids: ['US10Y', 'SPX', 'USDJPY'] },
  { re: /\bBOJ\b|\bBank of Japan\b|\bJGBs?\b/, ids: ['JP10Y', 'USDJPY', 'NKY'] },
  { re: /\bECB\b|\bEuropean Central Bank\b/, ids: ['EURUSD', 'DE10Y', 'DAX'] },
  { re: /\bBOE\b|\bBank of England\b/, ids: ['GBPUSD', 'UKX'] },
  { re: /\bRBA\b|\bReserve Bank of Australia\b/, ids: ['AUDUSD', 'AS51'] },
  { re: /\bTreasuries\b|\bTreasury (?:[Yy]ields?|[Bb]onds?|[Nn]otes?|[Bb]ills?|[Mm]arket|[Ff]utures|[Aa]uctions?|\d)|\bUS (?:[Gg]overnment )?(?:[Bb]onds?|[Yy]ields?)\b/, ids: ['US10Y'] },
  { re: /\b[Bb]unds?\b/, ids: ['DE10Y'] },
  { re: /\b(?:inflation|CPI|consumer prices|payrolls?|jobless claims|jobs report|retail sales)\b/i, ids: ['US10Y', 'SPX'], needs: US },
  // 為替
  { re: /\b[Yy]en\b/, ids: ['USDJPY'] },
  { re: /\bPBOC\b|\b[Yy]uan\b|\b[Rr]enminbi\b/, ids: ['USDCNH'] },
  { re: /\b[Ss]terling\b|\b(?:[Tt]he )?Pound\b|\bthe pound\b/, ids: ['GBPUSD'] },
  { re: /(?<![-\w])[Ee]uro\b(?![- ](?:[Aa]rea|[Zz]one|\d))/, ids: ['EURUSD'] },
  { re: /\b(?:Australian [Dd]ollar|Aussie)\b/, ids: ['AUDUSD'] },
  { re: /(?<![-\w])(?<!\b(?:Australian|Canadian|Hong Kong|Taiwan|Singapore|New Zealand|[Bb]illion|[Mm]illion|[Tt]rillion) )[Dd]ollar\b(?! (?:General|Tree)\b)/, ids: ['USDJPY', 'EURUSD'] },
  // 商品・暗号資産
  { re: /(?<!\b(?:olive|palm|cooking|soybean|vegetable|essential|seed) )\boil\b|\bcrude\b(?! palm)|\bOPEC\b/i, ids: ['WTI', 'BRENT'] },
  { re: /\bBrent\b/, ids: ['BRENT'] },
  { re: /\bnatural gas\b|\bLNG\b/i, ids: ['NATGAS'] },
  { re: /\b[Gg]old\b(?! (?:[Mm]edal|[Cc]oast|[Cc]ards?|[Cc]up|[Rr]ush|[Ss]tar|[Vv]isa|[Ss]tandard))/, ids: ['GOLD'] },
  { re: /\b[Ss]ilver\b(?! (?:[Mm]edal|[Ll]ake|[Ll]ining|[Ss]tar|[Ss]pring|[Ss]creen|[Bb]ullet))/, ids: ['SILVER'] },
  { re: /\bcopper\b/i, ids: ['COPPER'] },
  { re: /\bcrypto(?:currenc(?:y|ies))?\b/i, ids: ['BTCUSD', 'ETHUSD'] },
  { re: /\bEther\b/, ids: ['ETHUSD'] },
  { re: /\bXRP\b/, ids: ['XRPUSD'] },
  // 業種・指数
  { re: /\bsemiconductors?\b|\bchip-?makers?\b|\b(?:AI|memory) chips?\b|\bchip (?:stocks?|sector|industry|exports?|equipment|tools?|gear|curbs?|sales|demand|designer)\b/i, ids: ['NVDA.US', '8035.T', '6857.T'] },
  { re: /\bWall Street\b/, ids: ['SPX'] },
  { re: /\bTAIEX\b|\bTaiex\b/, ids: ['TWSE'] },
  { re: /\bIbovespa\b/, ids: ['IBOV'] },
  { re: /\bDAX\b/, ids: ['DAX'] },
  { re: /\bStoxx\b/i, ids: ['DAX', 'CAC'] },
];

/** 「国名 + 株式」の表現（Japanese stocks, shares in Hong Kong など）→ 株価指数 */
function countryStocks(names: string, ids: string[]): TagRule {
  const stocks = '(?:[Ss]tocks?|[Ee]quit(?:y|ies)|[Ss]hares|[Bb]ourse)';
  return {
    re: new RegExp(`\\b(?:${names})(?:['’]s)?(?: [\\w-]+){0,2} ${stocks}\\b|\\b${stocks} (?:in|across) (?:${names})\\b`),
    ids,
  };
}

const COUNTRY_STOCKS: TagRule[] = [
  countryStocks('Japan|Japanese|Tokyo', ['NKY']),
  countryStocks('US|American', ['SPX']),
  countryStocks('China|Chinese', ['SHCOMP', 'HSI']),
  countryStocks('Hong Kong', ['HSI']),
  countryStocks('South Korea|South Korean|Korean', ['KOSPI']),
  countryStocks('Taiwan|Taiwanese', ['TWSE']),
  countryStocks('India|Indian', ['SENSEX']),
  countryStocks('Australia|Australian', ['AS51']),
  countryStocks('Brazil|Brazilian', ['IBOV']),
  countryStocks('Canada|Canadian', ['TSX']),
  countryStocks('UK|British|London', ['UKX']),
  countryStocks('Germany|German', ['DAX']),
  countryStocks('France|French', ['CAC']),
  countryStocks('Europe|European', ['DAX', 'CAC', 'UKX']),
];

/** 英語記事の規則。会社名 → マクロ → 国別の株式の順に優先する */
export const ENGLISH_RULES: TagRule[] = [...COMPANIES, ...MACRO, ...COUNTRY_STOCKS];

const REGIONS: Array<[RegExp, Region]> = [
  [/\bJapan(?:ese)?\b|\bTokyo\b|\bBOJ\b|\bNikkei\b|\bTOPIX\b|\bTopix\b|\b[Yy]en\b/, 'JP'],
  [/\bUS\b|\bU\.S\.|\bAmericans?\b|\bFed\b|\bFederal Reserve\b|\bWall Street\b|\bTreasur(?:y|ies)\b|\bWhite House\b|\bPentagon\b|\bTrump\b|\bWashington\b|\bNew York\b|\bCalifornia\b|\bTexas\b|\bFlorida\b|\bS&P 500\b|\bNasdaq\b/, 'US'],
  [
    /\bEurope(?:an)?\b|\bEU\b|\bECB\b|\b[Ee]uro\b|\bGerman(?:y)?\b|\bFrance\b|\bFrench\b|\bItal(?:y|ian)\b|\bSpain\b|\bSpanish\b|\bUK\b|\bBritain\b|\bBritish\b|\bBOE\b|\bLondon\b|\bSwiss\b|\bSwitzerland\b|\bRussian?\b|\bUkrain(?:e|ian)\b|\bPoland\b|\bPolish\b|\bDutch\b|\bNetherlands\b|\bSwed(?:en|ish)\b|\bNorw(?:ay|egian)\b|\bDenmark\b|\bDanish\b|\bFinland\b|\bFinnish\b|\bIreland\b|\bIrish\b|\bBelgi(?:um|an)\b|\bAustrian?\b|\bPortug(?:al|uese)\b|\bGree(?:ce|k)\b|\bHungar(?:y|ian)\b|\bRomanian?\b|\bCzech\b|\bBulgarian?\b|\bSerbian?\b|\bCroatian?\b/,
    'EU',
  ],
  [
    /\bAsian?\b|\bChin(?:a|ese)\b|\bBeijing\b|\bShanghai\b|\bHong Kong\b|\bTaiwan(?:ese)?\b|\bKorean?\b|\bIndian?\b|\bSingapore\b|\bIndonesian?\b|\bVietnam(?:ese)?\b|\bThai(?:land)?\b|\bMalaysian?\b|\bPhilippines?\b|\bPakistani?\b|\bBangladeshi?\b|\bSeoul\b|\bMumbai\b|\bPBOC\b|\bBOK\b|\bSamsung\b|\bSK Hynix\b|\bTSMC\b|\bAlibaba\b|\bTencent\b/,
    'ASIA',
  ],
  [/\bCanad(?:a|ian)\b|\bBrazil(?:ian)?\b|\bMexic(?:o|an)\b|\bArgentin(?:a|e)\b|\bChilean?\b|\bColombian?\b|\bVenezuelan?\b|\b(?:Petroe|E)cuador(?:ian|ean)?\b|\bPeru(?:vian)?\b|\bBolivian?\b|\bPanama(?:nian)?\b|\bCuban?\b|\bDominican\b|\bHaiti(?:an)?\b|\bCaribbean\b|\bPetrobras\b|\bPemex\b|\bLatin America/, 'AMERICAS'],
  [/\bAustralian?\b|\bNew Zealand\b|\bRBA\b|\bRBNZ\b/, 'OCEANIA'],
];

/** 本文に出てくる国・機関から地域を推定する */
export function englishRegions(text: string): Region[] {
  return REGIONS.filter(([re]) => re.test(text)).map(([, region]) => region);
}
