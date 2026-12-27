import Anthropic from '@anthropic-ai/sdk';
import type { LlmEnricher } from '@atlas/engine';
import type { Instrument, NewsArticle } from '@atlas/shared';
import { FALLBACK_BETA, textOf } from '../ai/claude';

// Claude によるニュース付加処理：日本語翻訳・3 行要約・センチメント・関連銘柄・インパクト

const OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    headline_ja: { type: 'string', description: '見出しの自然な日本語訳（日本語記事はそのまま）' },
    summary_ja: { type: 'array', items: { type: 'string' }, description: '日本語の要約。ちょうど 3 文' },
    sentiment: { type: 'number', description: '市場への影響の方向。-1.0（非常にネガティブ）〜 +1.0（非常にポジティブ）' },
    impact: { type: 'integer', description: '市場インパクト 0〜100' },
    tickers: { type: 'array', items: { type: 'string' }, description: '関連銘柄 ID（候補リストにあるものだけ、最大 6 件）' },
    topics: { type: 'array', items: { type: 'string' }, description: 'トピック（例: 決算, 金融政策, 為替, 半導体）最大 5 件' },
  },
  required: ['headline_ja', 'summary_ja', 'sentiment', 'impact', 'tickers', 'topics'],
  additionalProperties: false,
} as const;

interface EnrichOutput {
  headline_ja: string;
  summary_ja: string[];
  sentiment: number;
  impact: number;
  tickers: string[];
  topics: string[];
}

function isEnrichOutput(v: unknown): v is EnrichOutput {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.headline_ja === 'string' &&
    Array.isArray(o.summary_ja) &&
    o.summary_ja.every((s) => typeof s === 'string') &&
    typeof o.sentiment === 'number' &&
    typeof o.impact === 'number' &&
    Array.isArray(o.tickers) &&
    o.tickers.every((s) => typeof s === 'string') &&
    Array.isArray(o.topics) &&
    o.topics.every((s) => typeof s === 'string')
  );
}

export class ClaudeEnricher implements LlmEnricher {
  private readonly systemPrompt: string;
  private readonly known: Set<string>;
  private inFlight = 0;
  private readonly queue: Array<() => void> = [];

  constructor(
    private readonly client: Anthropic,
    private readonly model: string,
    instruments: Instrument[],
    private readonly maxConcurrent = 2,
    private readonly maxQueue = 20,
  ) {
    this.known = new Set(instruments.map((i) => i.id));
    const list = instruments.map((i) => `${i.id}\t${i.nameJa}\t${i.nameEn}`).join('\n');
    this.systemPrompt = [
      'あなたは金融ニュース端末のニュース処理エンジンです。入力された記事 1 件について、指定の JSON スキーマで結果を返してください。',
      '- headline_ja: 見出しを日本の金融メディアの文体で自然な日本語に訳す。日本語記事は見出しをそのまま使う。',
      '- summary_ja: 記事本文の要点を日本語でちょうど 3 文にまとめる。本文にない数値や事実を加えない。',
      '- sentiment: 記事が関連銘柄・市場に与える影響の方向を -1.0〜+1.0 で評価する。',
      '- impact: 市場全体への影響度を 0〜100 で評価する（中央銀行・地政学の速報は高く、個別の小さな話題は低く）。',
      '- tickers: 下の候補リストの ID のうち、記事に明確に関係するものだけを最大 6 件。該当がなければ空配列。',
      '- topics: 日本語の短いトピック名を最大 5 件。',
      '',
      '候補銘柄リスト（ID\t日本語名\t英語名）:',
      list,
    ].join('\n');
  }

  /** キューがあふれている場合は null を返して処理をスキップする */
  async enrich(article: NewsArticle): Promise<Partial<NewsArticle> | null> {
    if (this.queue.length >= this.maxQueue) return null;
    await this.acquire();
    try {
      return await this.call(article);
    } finally {
      this.release();
    }
  }

  private async call(article: NewsArticle): Promise<Partial<NewsArticle> | null> {
    const response = await this.client.beta.messages.create(
      {
        model: this.model,
        max_tokens: 2000,
        betas: [FALLBACK_BETA],
        fallbacks: 'default',
        // 分類・要約は低い effort で十分
        output_config: { effort: 'low', format: { type: 'json_schema', schema: OUTPUT_SCHEMA } },
        system: [{ type: 'text', text: this.systemPrompt, cache_control: { type: 'ephemeral' } }],
        messages: [
          {
            role: 'user',
            content: `言語: ${article.language}\n緊急度: ${article.urgency}\n見出し: ${article.headline}\n本文: ${article.body}`,
          },
        ],
      },
      { timeout: 30_000 },
    );

    if (response.stop_reason === 'refusal' || response.stop_reason === 'max_tokens') return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(textOf(response.content));
    } catch {
      return null;
    }
    if (!isEnrichOutput(parsed)) return null;
    return {
      headlineJa: parsed.headline_ja.trim() || article.headlineJa,
      summaryJa: parsed.summary_ja.slice(0, 3),
      sentiment: Math.round(Math.max(-1, Math.min(1, parsed.sentiment)) * 100) / 100,
      impact: Math.max(0, Math.min(100, Math.round(parsed.impact))),
      tickers: parsed.tickers.filter((t) => this.known.has(t)).slice(0, 6),
      topics: parsed.topics.slice(0, 5),
      enrichedBy: 'llm',
    };
  }

  private acquire(): Promise<void> {
    if (this.inFlight < this.maxConcurrent) {
      this.inFlight++;
      return Promise.resolve();
    }
    return new Promise((resolve) => this.queue.push(() => {
      this.inFlight++;
      resolve();
    }));
  }

  private release(): void {
    this.inFlight--;
    const next = this.queue.shift();
    if (next) next();
  }
}
