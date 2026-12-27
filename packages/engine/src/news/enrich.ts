import type { Instrument, NewsArticle, Region } from '@atlas/shared';
import { ENGLISH_RULES, englishRegions, RULE_ONLY_NAMES } from './english';

// ニュースのヒューリスティック付加処理（AI キーが無い環境でも動作する既定実装）
// - 関連銘柄タグ付け（別名辞書 + マクロキーワード）
// - センチメント（金融用語辞書）
// - 市場インパクトスコア
// - 日本語記事の 3 行要約（先頭 3 文）
// - 地域（英語記事で、提供元が地域を示していない場合）

const MACRO_KEYWORDS: Array<[RegExp, string[]]> = [
  [/日銀|日本銀行|植田/, ['USDJPY', 'JP10Y', 'NKY']],
  [/FRB|FOMC|\bFed\b|Federal Reserve/, ['SPX', 'US10Y', 'USDJPY']],
  [/米CPI|消費者物価|\bCPI\b|inflation/i, ['US10Y', 'SPX']],
  [/雇用統計|非農業部門|payroll/i, ['US10Y', 'USDJPY']],
  [/原油|OPEC|\b[Oo]il\b/, ['WTI', 'BRENT']],
  [/半導体|semiconductor|\bchips?\b/i, ['8035.T', 'NVDA.US', '6857.T', 'AMD.US']],
  [/中国|China/, ['HSI', 'SHCOMP']],
  [/欧州中銀|\bECB\b/, ['EURUSD', 'DAX']],
  [/欧州株|European stocks/, ['DAX', 'CAC', 'UKX']],
  [/金価格|\b[Gg]old\b/, ['GOLD']],
  [/円安|円高|円買い|円売り|ドル円|為替介入/, ['USDJPY']],
  [/ビットコイン|Bitcoin|暗号資産|crypto/i, ['BTCUSD', 'ETHUSD']],
  [/Treasury|米長期金利|米国債/, ['US10Y']],
  [/銀行株/, ['8306.T', '8316.T']],
  [/retail sales|小売売上高/i, ['SPX']],
];

const TOPIC_KEYWORDS: Array<[RegExp, string]> = [
  [/決算|earnings|quarterly/i, '決算'],
  [/業績予想|修正|(?<!\bforward )\bguidance\b|\b(?:profit|sales|earnings|revenue|full-year|annual) (?:forecasts?|outlook)\b/i, '業績修正'],
  [/自社株買い|buyback|repurchase/i, '自社株買い'],
  [/配当|dividend/i, '配当'],
  [/投資判断|格上げ|格下げ|upgrade|downgrade/i, '格付け'],
  [/利上げ|利下げ|政策金利|\b(?:interest|policy|key)[- ]rates?\b|\brate (?:cuts?|hikes?|increases?|moves?|path|direction|decision)\b|\b(?:cuts?|raises?|holds?|hikes?) (?:interest )?rates\b|central banks?\b|\bFOMC\b/i, '金融政策'],
  [/物価|インフレ|\binflation\b|\bconsumer prices\b|\bCPI\b/i, '物価'],
  [/雇用統計|\bpayrolls?\b|\bjobless\b|\bunemployment\b|\bjobs report\b/i, '雇用'],
  [/為替|円安|円高|\bcurrenc(?:y|ies)\b|\byen\b|\bdollar (?:rises?|falls?|gains?|slides?|weakens?|strengthens?)\b/i, '為替'],
  [/国債|\bbonds?\b|\bTreasuries\b|\byields?\b/i, '債券'],
  [/原油|OPEC|\boil\b|\bcrude\b/i, '原油'],
  [/関税|\btariffs?\b/i, '関税'],
  [/中東|地政学|緊迫|\bsanctions?\b|\b(?:drone|air|rocket) (?:attack|strike)s?\b|\bmissiles?\b|\bairstrikes?\b|\bceasefire\b|\binvasion\b|\bwar\b(?! chest)/i, '地政学'],
  [/買収|合併|\btakeovers?\b|\bmergers?\b|\bbuyouts?\b|\bacquisitions?\b|\bto acquire\b/i, 'M&A'],
  [/上場|\bIPOs?\b/, 'IPO'],
  [/半導体|semiconductor|\bchip(?:s|makers?)?\b/i, '半導体'],
  [/\bAI\b|生成AI|\bartificial intelligence\b/i, 'AI'],
  [/規制|regulat|\bprobe\b|\binvestigation\b|\bantitrust\b/i, '規制'],
  [/暗号資産|ビットコイン|\bcrypto|\bbitcoin\b/i, '暗号資産'],
];

const LEXICON: Array<[RegExp, number]> = [
  // 日本語・ポジティブ
  [/上回[るっ]/g, 1], [/上方修正/g, 1.5], [/増益/g, 1], [/増配/g, 1], [/自社株買い/g, 1], [/好調/g, 1],
  [/過去最高/g, 1], [/好感/g, 1], [/上昇/g, 0.6], [/買い(?!から)/g, 0.4], [/提携/g, 0.5], [/刺激策/g, 1],
  [/回復/g, 0.8], [/底堅/g, 0.5], [/期待/g, 0.5], [/拡大/g, 0.4],
  // 日本語・ネガティブ
  [/下回[るっ]/g, -1], [/下方修正/g, -1.5], [/減益/g, -1], [/減損/g, -1.2], [/不具合/g, -1], [/停止/g, -0.8],
  [/懸念/g, -0.8], [/下落/g, -0.6], [/急落/g, -1.2], [/失望/g, -1], [/減速/g, -0.8], [/圧迫/g, -0.7],
  [/ハッキング/g, -1.5], [/流出/g, -1], [/緊迫/g, -1], [/全面安/g, -1.2], [/けん制/g, -0.4], [/警戒/g, -0.6],
  [/後退/g, -0.5], [/リスク回避/g, -0.8], [/慎重/g, -0.4], [/引き下げ/g, -0.5], [/売られ/g, -0.6], [/減少/g, -0.5],
  // 英語・ポジティブ
  [/\bbeats?\b/gi, 1], [/\braised?\b/gi, 0.6], [/\bsurges?\b/gi, 1], [/\brall(y|ied)\b/gi, 1], [/\bupgraded?\b/gi, 1],
  [/record high/gi, 1], [/\bjump(s|ed)?\b/gi, 0.7], [/\b(rose|rises?)\b/gi, 0.5], [/\bbuyback\b/gi, 1], [/\bstrong\b/gi, 0.6],
  [/\bcheered\b/gi, 0.8], [/\bupbeat\b/gi, 0.8], [/\boptimistic\b/gi, 0.8], [/\bresilient\b/gi, 0.6], [/\bclimb(s|ed)?\b/gi, 0.4],
  [/\bsoar(s|ed|ing)?\b/gi, 1], [/\brebound(s|ed)?\b/gi, 0.8], [/\bgain(s|ed)?\b/gi, 0.5], [/\bbooms?\b/gi, 0.6], [/\brecord profits?\b/gi, 1],
  // 英語・ネガティブ（利下げ = rate cut は良し悪しを決められないため数えない）
  [/\bmiss(es|ed)?\b/gi, -1], [/(?<!\brate )\bcuts?\b(?! (?:interest |key |policy )*rates?\b)/gi, -0.7], [/\bdowngraded?\b/gi, -1], [/\bprobe\b/gi, -1], [/\binvestigation\b/gi, -0.8],
  [/\blayoffs?\b/gi, -1], [/\b(fell|falls?)\b/gi, -0.6], [/\bslides?\b/gi, -0.8], [/\bdropped\b/gi, -0.7], [/\bweaker\b/gi, -0.8],
  [/\bslow(ing|s|down)\b/gi, -0.6], [/\b(worry|worries|fears?)\b/gi, -0.6], [/\bpressure\b/gi, -0.5], [/\brisks?\b/gi, -0.4],
  [/\bslump(s|ed)?\b/gi, -1], [/\bplunge(s|d)?\b/gi, -1.2], [/\btumble(s|d)?\b/gi, -1], [/\b(sinks?|sank)\b/gi, -0.8], [/\bdrops?\b/gi, -0.6],
  [/\bdecline(s|d)?\b/gi, -0.5], [/\bsell-?off\b/gi, -1], [/\b(crash(es|ed)?|rout)\b/gi, -1.2], [/\bwarn(s|ed|ing)?\b/gi, -0.6], [/\bbankruptcy\b/gi, -1.2],
  [/\bdefault(s|ed)?\b/gi, -0.8], [/\brecession\b/gi, -1], [/\bhalt(s|ed)?\b/gi, -0.7], [/\bstruggl(e|es|ed|ing)\b/gi, -0.6], [/\bdisrupt(s|ed|ions?)?\b/gi, -0.6],
  [/\bthreat(s|ens?|ened)?\b/gi, -0.5], [/\b(lawsuits?|sues?|sued)\b/gi, -0.6], [/\bfraud\b/gi, -1], [/\bturmoil\b/gi, -0.8],
  [/\bkill(s|ed|ing)?\b/gi, -0.8], [/\binjur(e|es|ed|ies)\b/gi, -0.5], [/\battack(s|ed)?\b/gi, -0.5], [/\bhack(s|ed|ers?)?\b/gi, -0.8], [/\bbans?\b/gi, -0.4],
];

const TOPIC_WEIGHT: Record<string, number> = { 金融政策: 10, 地政学: 10, 物価: 8, 雇用: 8, 業績修正: 8, 決算: 6, 関税: 6, 'M&A': 6, 半導体: 4, 為替: 4 };

const isAscii = (s: string) => /^[\x00-\x7F]+$/.test(s);
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface AliasMatcher {
  id: string;
  re: RegExp;
}

/** 小文字で始まる一致を除いて照合する（社名の Apple と果物の apple を区別する） */
function matchesCapitalized(re: RegExp, text: string): boolean {
  for (const m of text.matchAll(re)) if (!/^[a-z]/.test(m[0])) return true;
  return false;
}

export class HeuristicEnricher {
  /** 日本語記事・検索語用 */
  private readonly matchers: AliasMatcher[] = [];
  /** 英語記事用（re は g 付き。社名は大文字で始まる場合だけ一致させる） */
  private readonly englishMatchers: AliasMatcher[] = [];
  private readonly instruments: Map<string, Instrument>;

  constructor(instruments: Instrument[]) {
    this.instruments = new Map(instruments.map((i) => [i.id, i]));
    for (const inst of instruments) {
      const equity = inst.assetClass === 'equity';
      const aliases = new Set<string>([inst.nameJa, inst.nameEn, ...(inst.aliases ?? [])]);
      for (const alias of aliases) {
        if (!alias) continue;
        if (isAscii(alias)) {
          if (alias.length < 4) continue;
          const source = `\\b${escapeRe(alias)}\\b`;
          this.matchers.push({ id: inst.id, re: new RegExp(source, 'i') });
          if (RULE_ONLY_NAMES.has(alias.toLowerCase())) continue;
          // ティッカーは大文字のときだけ一致させる（COST と cost を区別する）
          this.englishMatchers.push({ id: inst.id, re: new RegExp(source, equity && alias === inst.symbol ? 'g' : 'gi') });
        } else if (alias.length >= 2) {
          this.matchers.push({ id: inst.id, re: new RegExp(escapeRe(alias)) });
        }
      }
      // ティッカー表記: (AAPL) / $AAPL / （7203）
      if (equity) {
        const source = `[（(]${escapeRe(inst.symbol)}[）)]|\\$${escapeRe(inst.symbol)}\\b`;
        this.matchers.push({ id: inst.id, re: new RegExp(source) });
        this.englishMatchers.push({ id: inst.id, re: new RegExp(source, 'g') });
      }
    }
  }

  /** 関連銘柄を最大 6 件返す */
  tagTickers(text: string, language: 'ja' | 'en' = 'ja'): string[] {
    const found: string[] = [];
    const add = (id: string) => {
      if (!found.includes(id) && this.instruments.has(id)) found.push(id);
    };
    if (language === 'en') {
      for (const m of this.englishMatchers) if (matchesCapitalized(m.re, text)) add(m.id);
      for (const r of ENGLISH_RULES) if (r.re.test(text) && (!r.needs || r.needs.test(text))) r.ids.forEach(add);
    } else {
      for (const m of this.matchers) if (m.re.test(text)) add(m.id);
      for (const [re, ids] of MACRO_KEYWORDS) if (re.test(text)) ids.forEach(add);
    }
    return found.slice(0, 6);
  }

  /** 英語記事の地域を本文と関連銘柄から推定する。分からなければ GLOBAL */
  private regionsOf(text: string, tickers: string[]): Region[] {
    const out = new Set<Region>(englishRegions(text));
    for (const id of tickers) {
      const inst = this.instruments.get(id);
      if (inst?.assetClass === 'equity') out.add(inst.region);
    }
    return out.size > 0 ? [...out] : ['GLOBAL'];
  }

  sentiment(text: string): number {
    let score = 0;
    for (const [re, w] of LEXICON) {
      const matches = text.match(re);
      if (matches) score += w * matches.length;
    }
    return Math.round(Math.tanh(score / 3) * 100) / 100;
  }

  topics(text: string, existing: string[]): string[] {
    const out = [...existing];
    for (const [re, topic] of TOPIC_KEYWORDS) if (re.test(text) && !out.includes(topic)) out.push(topic);
    return out.slice(0, 5);
  }

  impact(article: Pick<NewsArticle, 'urgency' | 'topics'>, sentiment: number, tickers: string[]): number {
    let score = article.urgency === 'FLASH' ? 70 : article.urgency === 'BREAKING' ? 50 : 25;
    score += Math.abs(sentiment) * 20;
    const maxCap = Math.max(0, ...tickers.map((id) => this.instruments.get(id)?.marketCapUsdBn ?? 0));
    if (maxCap > 0) score += Math.log10(maxCap + 1) * 3;
    if (tickers.some((id) => this.instruments.get(id)?.assetClass === 'index')) score += 6;
    score += Math.max(0, ...article.topics.map((t) => TOPIC_WEIGHT[t] ?? 0));
    return Math.max(0, Math.min(100, Math.round(score)));
  }

  summarize(article: NewsArticle): string[] | null {
    if (article.language !== 'ja') return null;
    const sentences = article.body
      .split('。')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => `${s}。`);
    return sentences.slice(0, 3);
  }

  enrich(article: NewsArticle): NewsArticle {
    const text = `${article.headline}\n${article.body}`;
    const tickers = this.tagTickers(text, article.language === 'en' ? 'en' : 'ja');
    const sentiment = this.sentiment(text);
    const topics = this.topics(text, article.topics);
    return {
      ...article,
      tickers,
      regions: article.regions.length > 0 ? article.regions : this.regionsOf(text, tickers),
      sentiment,
      topics,
      impact: this.impact({ urgency: article.urgency, topics }, sentiment, tickers),
      headlineJa: article.language === 'ja' ? article.headline : article.headlineJa,
      summaryJa: this.summarize(article),
      enrichedBy: 'heuristic',
    };
  }
}
