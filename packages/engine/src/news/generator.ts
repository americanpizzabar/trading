import type { Instrument, NewsArticle, NewsUrgency, Region } from '@atlas/shared';
import { newId, type Rng } from '../lib/rng';

// デモ用ニュースジェネレーター。
// 実在企業名を使うが、生成される記事はすべて架空であり demo=true とソース名「DEMO」で明示する。

export interface PriceEffect {
  instrumentId: string;
  pct: number;
}

export interface GeneratedNews {
  article: NewsArticle;
  effects: PriceEffect[];
}

const GROUPS: Record<string, string[]> = {
  SEMIS: ['NVDA.US', 'AMD.US', 'AVGO.US', '8035.T', '6857.T', '6920.T', '4063.T'],
  JP_BANKS: ['8306.T', '8316.T', '8411.T'],
  US_BANKS: ['JPM.US', 'BAC.US', 'GS.US'],
  ENERGY: ['XOM.US', 'CVX.US'],
  JP_EXPORTERS: ['7203.T', '7267.T', '6758.T', '6367.T', '6501.T'],
  US_TECH: ['AAPL.US', 'MSFT.US', 'GOOGL.US', 'META.US', 'AMZN.US'],
  SHIPPING: ['9101.T'],
};

type Effect = [target: string, pct: number];

interface CompanyTemplate {
  lang: 'ja' | 'en';
  dir: 1 | -1 | 0;
  topic: string;
  headline: string;
  /** 英語の記事に付ける日本語の見出し */
  headlineJa?: string;
  body: string;
  breakingChance?: number;
}

const COMPANY_TEMPLATES: CompanyTemplate[] = [
  // --- 日本語・ポジティブ ---
  { lang: 'ja', dir: 1, topic: '決算', breakingChance: 0.3, headline: '{name}、{q}決算は営業益{pct}%増 市場予想を上回る', body: '{name}（{code}）は{q}決算を発表した。営業利益は前年同期比{pct}%増となり、市場予想を上回った。主力事業の好調が業績をけん引した。通期の業績見通しは据え置いた。' },
  { lang: 'ja', dir: 1, topic: '業績修正', breakingChance: 0.4, headline: '{name}、通期業績予想を上方修正 純利益{pct}%増へ', body: '{name}は通期の連結業績予想を上方修正すると発表した。純利益は前期比{pct}%増の見通し。為替の円安と販売好調が寄与する。市場では好感する声が多い。' },
  { lang: 'ja', dir: 1, topic: '自社株買い', headline: '{name}、{amt}億円を上限に自社株買いを発表', body: '{name}は発行済み株式の一部を対象に、取得総額{amt}億円を上限とする自社株買いを実施すると発表した。資本効率の向上と株主還元の強化が狙い。取得期間は来年3月末まで。' },
  { lang: 'ja', dir: 1, topic: '配当', headline: '{name}、増配を発表 年間配当を{div}円に引き上げ', body: '{name}は今期の年間配当予想を{div}円に引き上げると発表した。業績の堅調さを踏まえ、株主還元を強化する。配当性向は過去最高水準となる見込み。' },
  { lang: 'ja', dir: 1, topic: '格付け', headline: '{name}、大手証券が投資判断を「買い」に引き上げ', body: '大手証券は{name}の投資判断を「中立」から「買い」に引き上げた。目標株価も引き上げた。収益改善が想定より早く進むと評価した。株価は上昇して始まった。' },
  { lang: 'ja', dir: 1, topic: 'M&A', headline: '{name}、海外企業と戦略的提携で合意', body: '{name}は海外の大手企業と戦略的な業務提携で合意したと発表した。新市場の開拓と技術開発で協力する。提携による収益拡大への期待が高まっている。' },
  // --- 日本語・ネガティブ ---
  { lang: 'ja', dir: -1, topic: '業績修正', breakingChance: 0.4, headline: '{name}、通期業績予想を下方修正 需要減速が響く', body: '{name}は通期の業績予想を下方修正すると発表した。主要市場での需要減速と原材料高が響く。営業利益は従来予想を{pct}%下回る見通し。市場では失望売りが出ている。' },
  { lang: 'ja', dir: -1, topic: '決算', breakingChance: 0.3, headline: '{name}、{q}決算は減益 市場予想に届かず', body: '{name}（{code}）が発表した{q}決算は、営業利益が前年同期比{pct}%減となった。市場予想を下回った。コスト増が利益を圧迫した。' },
  { lang: 'ja', dir: -1, topic: '格付け', headline: '{name}、外資系証券が投資判断を引き下げ', body: '外資系証券は{name}の投資判断を「買い」から「中立」に引き下げた。目標株価も引き下げた。競争激化による利益率の低下を懸念した。' },
  { lang: 'ja', dir: -1, topic: '規制', headline: '{name}、製品不具合で一部出荷を停止', body: '{name}は製品の一部に不具合が見つかったとして、出荷を一時停止すると発表した。業績への影響は精査中としている。対応費用の計上が懸念されている。' },
  { lang: 'ja', dir: -1, topic: '業績修正', headline: '{name}、海外子会社で減損損失を計上へ', body: '{name}は海外子会社に関連して減損損失を計上すると発表した。損失額は約{amt}億円となる見込み。今期の純利益は減益となる。' },
  // --- 日本語・中立 ---
  { lang: 'ja', dir: 0, topic: '人事', headline: '{name}、新社長人事を発表', body: '{name}は新社長の就任人事を発表した。来年4月1日付で就任する。経営体制の刷新により成長戦略を加速する。' },
  // --- 英語・ポジティブ ---
  { lang: 'en', dir: 1, topic: '決算', breakingChance: 0.3, headline: '{nameEn} beats quarterly estimates as revenue jumps {pct}%', headlineJa: '{name}、四半期決算が予想を上回る 売上高{pct}%増', body: '{nameEn} ({code}) reported quarterly revenue up {pct}% year over year, beating analyst estimates. Strong demand drove the results. The company raised its full-year guidance.' },
  { lang: 'en', dir: 1, topic: '自社株買い', headline: '{nameEn} announces ${amtUsd} billion share buyback', headlineJa: '{name}、{amtUsd}0億ドルの自社株買いを発表', body: '{nameEn} ({code}) announced a new ${amtUsd} billion share repurchase program. The board also approved a dividend increase. Shares rose in early trading.' },
  { lang: 'en', dir: 1, topic: '格付け', headline: '{nameEn} shares surge after upgrade to buy', headlineJa: '{name}、投資判断「買い」への引き上げで株価急伸', body: 'Analysts upgraded {nameEn} ({code}) to buy, citing accelerating growth and margin expansion. The price target was raised. Shares climbed on the news.' },
  { lang: 'en', dir: 1, topic: 'AI', headline: '{nameEn} unveils new AI platform, analysts upbeat', headlineJa: '{name}、新たなAI基盤を発表 アナリストは好感', body: '{nameEn} ({code}) unveiled a new AI platform for enterprise customers. Analysts said the launch strengthens its competitive position. Investors cheered the announcement.' },
  // --- 英語・ネガティブ ---
  { lang: 'en', dir: -1, topic: '決算', breakingChance: 0.3, headline: '{nameEn} misses estimates and cuts guidance', headlineJa: '{name}、決算が予想に届かず 業績見通しを引き下げ', body: '{nameEn} ({code}) reported weaker-than-expected quarterly results and cut its full-year outlook. Slowing demand weighed on sales. Shares fell sharply after hours.' },
  { lang: 'en', dir: -1, topic: '規制', headline: '{nameEn} faces regulatory probe over business practices', headlineJa: '{name}、商慣行をめぐり規制当局が調査', body: 'Regulators opened an investigation into {nameEn} ({code}) over its business practices. The company said it would cooperate fully. The probe adds to legal risks.' },
  { lang: 'en', dir: -1, topic: '格付け', headline: '{nameEn} slides after downgrade on valuation concerns', headlineJa: '{name}、割高感を理由とした格下げで株価下落', body: 'Analysts downgraded {nameEn} ({code}) to neutral, citing stretched valuation and slowing growth. Shares dropped in morning trading.' },
  { lang: 'en', dir: -1, topic: '人員削減', headline: '{nameEn} announces layoffs amid slowing demand', headlineJa: '{name}、需要減速を受けて人員削減を発表', body: '{nameEn} ({code}) announced job cuts as demand slows. The company expects restructuring charges this quarter. Investors worry about weaker growth.' },
];

interface MacroTemplate {
  lang: 'ja' | 'en';
  urgency: NewsUrgency;
  topic: string;
  regions: Region[];
  headline: string;
  /** 英語の記事に付ける日本語の見出し */
  headlineJa?: string;
  body: string;
  effects: Effect[];
}

const MACRO_TEMPLATES: MacroTemplate[] = [
  { lang: 'ja', urgency: 'BREAKING', topic: '金融政策', regions: ['JP'], headline: '日銀総裁「追加利上げの可能性を排除せず」', body: '日銀総裁は講演で、物価の上振れリスクに言及し追加利上げの可能性を排除しない考えを示した。市場では早期利上げ観測が強まった。円買いが優勢となり、銀行株が上昇した。', effects: [['USDJPY', -0.6], ['JP10Y', 1.5], ['JP_BANKS', 1.8], ['JP_EXPORTERS', -0.8], ['NKY', -0.4]] },
  { lang: 'ja', urgency: 'NORMAL', topic: '金融政策', regions: ['JP'], headline: '日銀、政策金利を据え置き 物価見通しは上方修正', body: '日銀は金融政策決定会合で政策金利の据え置きを決めた。物価見通しは上方修正した。市場の予想通りの結果となった。', effects: [['USDJPY', 0.2], ['NKY', 0.2]] },
  { lang: 'ja', urgency: 'BREAKING', topic: '為替', regions: ['JP'], headline: '財務官「過度な変動には適切に対応」 円安をけん制', body: '財務官は記者団に対し、為替の過度な変動には適切に対応すると述べ、円安をけん制した。市場では為替介入への警戒感が高まった。ドル円は急速に下落した。', effects: [['USDJPY', -0.8], ['EURJPY', -0.7], ['JP_EXPORTERS', -0.6]] },
  { lang: 'ja', urgency: 'BREAKING', topic: 'インフレ', regions: ['US'], headline: '米CPI、伸びが鈍化 利下げ観測が強まる', body: '米労働省が発表した消費者物価指数は伸びが鈍化し、市場予想を下回った。インフレ鈍化を受けて利下げ観測が強まった。米長期金利は低下し、株式市場は上昇した。', effects: [['US10Y', -2.0], ['SPX', 0.8], ['NDX', 1.1], ['USDJPY', -0.5], ['GOLD', 0.6]] },
  { lang: 'ja', urgency: 'BREAKING', topic: '雇用', regions: ['US'], headline: '米雇用統計、非農業部門雇用者数が予想を大幅に上回る', body: '米雇用統計で非農業部門雇用者数は市場予想を大幅に上回った。労働市場の底堅さが示された。利下げ期待が後退し、米長期金利が上昇した。', effects: [['US10Y', 1.8], ['US2Y', 2.2], ['USDJPY', 0.6], ['NDX', -0.6]] },
  { lang: 'ja', urgency: 'NORMAL', topic: '金融政策', regions: ['US'], headline: 'FRB議長、早期利下げに慎重姿勢を示す', body: 'FRB議長は議会証言で、インフレの再燃を警戒し早期の利下げに慎重な姿勢を示した。市場では利下げ時期の後ずれ観測が広がった。ハイテク株が売られた。', effects: [['US10Y', 1.2], ['NDX', -0.8], ['SPX', -0.5], ['USDJPY', 0.4]] },
  { lang: 'ja', urgency: 'NORMAL', topic: '景気', regions: ['ASIA'], headline: '中国、大規模な景気刺激策を発表', body: '中国政府は大規模な景気刺激策を発表した。インフラ投資と消費支援が柱となる。資源価格が上昇し、アジア株も買われた。', effects: [['HSI', 2.0], ['SHCOMP', 1.5], ['COPPER', 1.8], ['AUDUSD', 0.6], ['8058.T', 1.5]] },
  { lang: 'ja', urgency: 'NORMAL', topic: '金融政策', regions: ['EU'], headline: '欧州中銀、0.25%の利下げを決定', body: '欧州中央銀行は政策金利を0.25%引き下げることを決めた。景気の下支えを優先した。ユーロは下落し、欧州株は上昇した。', effects: [['EURUSD', -0.5], ['DAX', 0.8], ['CAC', 0.7], ['DE10Y', -1.5]] },
  { lang: 'ja', urgency: 'NORMAL', topic: '原油', regions: ['GLOBAL'], headline: 'OPECプラス、協調減産の延長で合意', body: 'OPECプラスは閣僚級会合で協調減産を延長することで合意した。需給の引き締まりが意識され原油価格は上昇した。エネルギー株が買われた。', effects: [['WTI', 2.5], ['BRENT', 2.3], ['ENERGY', 1.5]] },
  { lang: 'ja', urgency: 'FLASH', topic: '地政学', regions: ['GLOBAL'], headline: '中東情勢が緊迫化 原油価格が急騰', body: '中東情勢の緊迫化を受けて原油価格が急騰した。リスク回避の動きから金価格も上昇した。株式市場は売りが優勢となった。', effects: [['WTI', 4.0], ['BRENT', 3.8], ['GOLD', 1.5], ['SPX', -0.9], ['NKY', -1.0], ['USDJPY', -0.4], ['ENERGY', 2.0], ['SHIPPING', 2.5]] },
  { lang: 'ja', urgency: 'BREAKING', topic: '半導体', regions: ['US', 'ASIA'], headline: '米政府、半導体輸出規制の強化を検討と報道', body: '米政府が先端半導体の輸出規制を強化する方向で検討していると報じられた。関連企業の業績への影響が懸念される。半導体株が軒並み下落した。', effects: [['SEMIS', -3.0], ['NDX', -0.7], ['TWSE', -1.2]] },
  { lang: 'ja', urgency: 'NORMAL', topic: '半導体', regions: ['GLOBAL'], headline: 'AI需要の拡大で半導体受注が過去最高に', body: '生成AI向けの需要拡大を背景に、半導体関連の受注が過去最高を記録した。業界団体が発表した。関連銘柄に買いが広がった。', effects: [['SEMIS', 2.5], ['NDX', 0.5], ['TWSE', 1.0]] },
  { lang: 'ja', urgency: 'NORMAL', topic: '暗号資産', regions: ['GLOBAL'], headline: 'ビットコイン、現物ETFへの資金流入が加速', body: 'ビットコイン現物ETFへの資金流入が加速している。機関投資家の買いが続いている。ビットコイン価格は上昇した。', effects: [['BTCUSD', 3.0], ['ETHUSD', 2.5], ['SOLUSD', 3.5]] },
  { lang: 'ja', urgency: 'BREAKING', topic: '暗号資産', regions: ['GLOBAL'], headline: '暗号資産取引所でハッキング被害 資産流出の懸念', body: '海外の暗号資産取引所でハッキング被害が発生したと報じられた。顧客資産の流出が懸念されている。暗号資産は全面安となった。', effects: [['BTCUSD', -4.0], ['ETHUSD', -5.0], ['SOLUSD', -6.0], ['XRPUSD', -5.0]] },
  // --- 英語 ---
  { lang: 'en', urgency: 'BREAKING', topic: '金融政策', regions: ['US'], headline: 'Fed holds rates steady, signals patience on cuts', headlineJa: 'FRB、政策金利を据え置き 利下げは急がない姿勢', body: 'The Federal Reserve held interest rates steady and signaled patience on future cuts. Officials said inflation remains elevated. Treasury yields rose and stocks fell.', effects: [['US10Y', 1.0], ['SPX', -0.5], ['NDX', -0.7], ['USDJPY', 0.4]] },
  { lang: 'en', urgency: 'NORMAL', topic: '景気', regions: ['US'], headline: 'US retail sales beat expectations as consumers keep spending', headlineJa: '米小売売上高、予想を上回る 個人消費は底堅く', body: 'US retail sales rose more than expected last month. Consumer spending remained resilient. The data eased fears of a slowdown.', effects: [['SPX', 0.5], ['US10Y', 0.8], ['WMT.US', 1.0], ['AMZN.US', 0.8]] },
  { lang: 'en', urgency: 'NORMAL', topic: 'インフレ', regions: ['US'], headline: 'Treasury yields climb as inflation fears resurface', headlineJa: '米国債利回りが上昇 インフレ懸念が再燃', body: 'Treasury yields climbed as inflation fears resurfaced. Investors trimmed bets on rate cuts. Technology shares came under pressure.', effects: [['US10Y', 1.5], ['NDX', -0.9], ['US_TECH', -0.8]] },
  { lang: 'en', urgency: 'NORMAL', topic: '原油', regions: ['GLOBAL'], headline: 'Oil jumps as supply concerns mount', headlineJa: '原油が急伸 供給不安が強まる', body: 'Oil prices jumped as supply concerns mounted. Inventories fell more than expected. Energy stocks rallied.', effects: [['WTI', 2.0], ['BRENT', 1.8], ['ENERGY', 1.2]] },
  { lang: 'en', urgency: 'NORMAL', topic: '金', regions: ['GLOBAL'], headline: 'Gold hits record high on safe-haven demand', headlineJa: '金が最高値を更新 安全資産としての需要で', body: 'Gold prices hit a record high on strong safe-haven demand. Central bank buying continued. The dollar weakened.', effects: [['GOLD', 1.8], ['SILVER', 2.2]] },
  { lang: 'en', urgency: 'NORMAL', topic: '景気', regions: ['EU'], headline: 'European stocks rally on strong earnings and easing inflation', headlineJa: '欧州株が上昇 好決算とインフレ鈍化を好感', body: 'European stocks rallied on strong corporate earnings and easing inflation. Investors grew more optimistic about growth. The euro was little changed.', effects: [['DAX', 1.0], ['CAC', 0.9], ['UKX', 0.6]] },
];

const QUARTERS = ['第1四半期', '第2四半期', '第3四半期', '上期', '通期'];

const SOURCES_JA = ['DEMO マーケットワイヤー', 'DEMO 経済速報', 'DEMO 適時開示'];
const SOURCES_EN = ['DEMO Market Wire', 'DEMO Financial News'];

export class DemoNewsGenerator {
  private readonly equities: Instrument[];
  private readonly byId: Map<string, Instrument>;

  constructor(
    private readonly rng: Rng,
    instruments: Instrument[],
    private readonly now: () => number = Date.now,
  ) {
    this.equities = instruments.filter((i) => i.assetClass === 'equity');
    this.byId = new Map(instruments.map((i) => [i.id, i]));
  }

  /** 直近の見出し（同じ見出しが短時間に繰り返し出ないようにする） */
  private readonly recent: string[] = [];

  next(): GeneratedNews {
    const draw = () => (this.rng.chance(0.55) ? this.company() : this.macro());
    let g = draw();
    for (let i = 0; i < 10 && this.recent.includes(g.article.headline); i++) g = draw();
    this.recent.push(g.article.headline);
    if (this.recent.length > 40) this.recent.shift();
    return g;
  }

  private company(): GeneratedNews {
    // 時価総額の大きい銘柄ほどニュースが出やすい
    const total = this.equities.reduce((a, i) => a + Math.sqrt(i.marketCapUsdBn ?? 1), 0);
    let r = this.rng.next() * total;
    let inst = this.equities[0] as Instrument;
    for (const i of this.equities) {
      r -= Math.sqrt(i.marketCapUsdBn ?? 1);
      if (r <= 0) {
        inst = i;
        break;
      }
    }
    const preferEn = inst.region === 'US' && this.rng.chance(0.6);
    const candidates = COMPANY_TEMPLATES.filter((t) => (preferEn ? t.lang === 'en' : t.lang === 'ja'));
    const t = this.rng.pick(candidates);
    const pct = this.rng.int(5, 45);
    const vars: Record<string, string> = {
      name: inst.nameJa,
      nameEn: inst.nameEn,
      code: inst.symbol,
      pct: String(pct),
      q: this.rng.pick(QUARTERS),
      amt: String(this.rng.int(1, 30) * 100),
      amtUsd: String(this.rng.int(5, 80)),
      div: String(Math.round((inst.basePrice * (inst.dividendYield ?? 2)) / 100 / 5) * 5 + 5),
    };
    const fill = (s: string) => s.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? '');
    const urgency: NewsUrgency = this.rng.chance(t.breakingChance ?? 0.08) ? 'BREAKING' : 'NORMAL';
    const scale = (inst.volatility / 0.3) * (urgency === 'BREAKING' ? 1.3 : 1);
    const effects: PriceEffect[] =
      t.dir === 0 ? [] : [{ instrumentId: inst.id, pct: t.dir * (0.6 + this.rng.next() * 1.6) * scale }];
    return {
      article: { ...this.makeArticle(t.lang, fill(t.headline), fill(t.body), urgency, [t.topic], [inst.region]), ...(t.headlineJa ? { headlineJa: fill(t.headlineJa) } : {}) },
      effects,
    };
  }

  private macro(): GeneratedNews {
    const t = this.rng.pick(MACRO_TEMPLATES);
    const mag = 0.6 + this.rng.next() * 0.8;
    const effects: PriceEffect[] = [];
    for (const [target, pct] of t.effects) {
      const ids = GROUPS[target] ?? [target];
      for (const id of ids) if (this.byId.has(id)) effects.push({ instrumentId: id, pct: pct * mag });
    }
    return { article: { ...this.makeArticle(t.lang, t.headline, t.body, t.urgency, [t.topic], t.regions), ...(t.headlineJa ? { headlineJa: t.headlineJa } : {}) }, effects };
  }

  /** 経済指標・決算発表など、他モジュールから記事を作るためのヘルパー */
  makeArticle(
    language: 'ja' | 'en',
    headline: string,
    body: string,
    urgency: NewsUrgency,
    topics: string[],
    regions: Region[],
  ): NewsArticle {
    const ts = this.now();
    return {
      id: newId('n'),
      source: this.rng.pick(language === 'ja' ? SOURCES_JA : SOURCES_EN),
      publishedAt: ts,
      receivedAt: ts,
      language,
      headline,
      body,
      url: null,
      urgency,
      topics,
      regions,
      tickers: [],
      sentiment: null,
      impact: null,
      headlineJa: language === 'ja' ? headline : null,
      summaryJa: null,
      enrichedBy: null,
      demo: true,
    };
  }
}
