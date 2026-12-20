import type { Instrument, NewsArticle } from '@atlas/shared';

// ニュースのヒューリスティック付加処理（AI キーが無い環境でも動作する既定実装）
// - 関連銘柄タグ付け（別名辞書 + マクロキーワード）
// - センチメント（金融用語辞書）
// - 市場インパクトスコア
// - 日本語記事の 3 行要約（先頭 3 文）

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
  [/業績予想|修正|guidance|outlook/i, '業績修正'],
  [/自社株買い|buyback|repurchase/i, '自社株買い'],
  [/配当|dividend/i, '配当'],
  [/投資判断|格上げ|格下げ|upgrade|downgrade/i, '格付け'],
  [/利上げ|利下げ|政策金利|rates?\b/i, '金融政策'],
  [/為替|円安|円高/, '為替'],
  [/原油|OPEC|oil/i, '原油'],
  [/中東|地政学|緊迫/, '地政学'],
  [/半導体|semiconductor|chip/i, '半導体'],
  [/\bAI\b|生成AI/, 'AI'],
  [/規制|regulat|probe|investigation/i, '規制'],
  [/暗号資産|ビットコイン|crypto|bitcoin/i, '暗号資産'],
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
  // 英語・ネガティブ
  [/\bmiss(es|ed)?\b/gi, -1], [/\bcuts?\b/gi, -0.7], [/\bdowngraded?\b/gi, -1], [/\bprobe\b/gi, -1], [/\binvestigation\b/gi, -0.8],
  [/\blayoffs?\b/gi, -1], [/\b(fell|falls?)\b/gi, -0.6], [/\bslides?\b/gi, -0.8], [/\bdropped\b/gi, -0.7], [/\bweaker\b/gi, -0.8],
  [/\bslow(ing|s|down)\b/gi, -0.6], [/\b(worry|worries|fears?)\b/gi, -0.6], [/\bpressure\b/gi, -0.5], [/\brisks?\b/gi, -0.4],
];

const TOPIC_WEIGHT: Record<string, number> = { 金融政策: 10, 地政学: 10, 決算: 6, 業績修正: 8, 半導体: 4, 為替: 4 };

const isAscii = (s: string) => /^[\x00-\x7F]+$/.test(s);
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface AliasMatcher {
  id: string;
  re: RegExp;
}

export class HeuristicEnricher {
  private readonly matchers: AliasMatcher[] = [];
  private readonly instruments: Map<string, Instrument>;

  constructor(instruments: Instrument[]) {
    this.instruments = new Map(instruments.map((i) => [i.id, i]));
    for (const inst of instruments) {
      const aliases = new Set<string>([inst.nameJa, inst.nameEn, ...(inst.aliases ?? [])]);
      for (const alias of aliases) {
        if (!alias) continue;
        if (isAscii(alias)) {
          if (alias.length >= 4) {
            this.matchers.push({ id: inst.id, re: new RegExp(`\\b${escapeRe(alias)}\\b`, 'i') });
          }
        } else if (alias.length >= 2) {
          this.matchers.push({ id: inst.id, re: new RegExp(escapeRe(alias)) });
        }
      }
      // ティッカー表記: (AAPL) / $AAPL / （7203）
      if (inst.assetClass === 'equity') {
        this.matchers.push({ id: inst.id, re: new RegExp(`[（(]${escapeRe(inst.symbol)}[）)]|\\$${escapeRe(inst.symbol)}\\b`) });
      }
    }
  }

  tagTickers(text: string): string[] {
    const found: string[] = [];
    const add = (id: string) => {
      if (!found.includes(id) && this.instruments.has(id)) found.push(id);
    };
    for (const m of this.matchers) if (m.re.test(text)) add(m.id);
    for (const [re, ids] of MACRO_KEYWORDS) if (re.test(text)) ids.forEach(add);
    return found.slice(0, 6);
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
    const tickers = this.tagTickers(text);
    const sentiment = this.sentiment(text);
    const topics = this.topics(text, article.topics);
    return {
      ...article,
      tickers,
      sentiment,
      topics,
      impact: this.impact({ urgency: article.urgency, topics }, sentiment, tickers),
      headlineJa: article.language === 'ja' ? article.headline : article.headlineJa,
      summaryJa: this.summarize(article),
      enrichedBy: 'heuristic',
    };
  }
}
