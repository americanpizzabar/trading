import { describe, expect, it, vi } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import { INSTRUMENTS, type NewsArticle } from '@atlas/shared';
import { Rng } from '../lib/rng';
import { HeuristicEnricher } from './enrich';
import { DemoNewsGenerator } from './generator';
import { ClaudeEnricher } from './llm-enricher';
import { NewsStore } from './store';

const enricher = new HeuristicEnricher(INSTRUMENTS);
const gen = new DemoNewsGenerator(new Rng(1), INSTRUMENTS, () => 1_800_000_000_000);

const article = (headline: string, body = '', language: 'ja' | 'en' = 'ja'): NewsArticle =>
  gen.makeArticle(language, headline, body, 'NORMAL', [], ['JP']);

describe('HeuristicEnricher', () => {
  it('tags companies by Japanese name, English name and ticker notation', () => {
    expect(enricher.tagTickers('トヨタ自動車、通期業績予想を上方修正')).toContain('7203.T');
    expect(enricher.tagTickers('Advanced Micro Devices beats estimates')).toContain('AMD.US');
    expect(enricher.tagTickers('Shares of the payments company (V) rose')).toContain('V.US');
    expect(enricher.tagTickers('ソニーグループ（6758）が反発')).toContain('6758.T');
  });

  it('avoids false positives from short aliases', () => {
    // 「金」「銀」は金利・銀行と衝突するため単独ではマッチさせない
    expect(enricher.tagTickers('金利上昇で銀行株に買い')).not.toContain('GOLD');
    expect(enricher.tagTickers('金利上昇で銀行株に買い')).not.toContain('SILVER');
    // 短い英字ティッカーは括弧・$ 表記のみ
    expect(enricher.tagTickers('V shaped recovery in GE and HD')).toEqual([]);
  });

  it('maps macro keywords to instruments', () => {
    expect(enricher.tagTickers('日銀総裁が会見')).toEqual(expect.arrayContaining(['USDJPY', 'JP10Y']));
    expect(enricher.tagTickers('Oil jumps on OPEC cut')).toEqual(expect.arrayContaining(['WTI']));
  });

  it('scores sentiment direction', () => {
    expect(enricher.sentiment('業績予想を上方修正、市場予想を上回る増益')).toBeGreaterThan(0.5);
    expect(enricher.sentiment('下方修正で失望売り、急落')).toBeLessThan(-0.5);
    expect(enricher.sentiment('Company misses estimates and cuts guidance')).toBeLessThan(0);
    expect(enricher.sentiment('新社長人事を発表')).toBe(0);
  });

  it('enriches a Japanese article with summary and bounded impact', () => {
    const a = enricher.enrich(article('トヨタ自動車、自社株買いを発表', '一文目。二文目。三文目。四文目。'));
    expect(a.enrichedBy).toBe('heuristic');
    expect(a.summaryJa).toEqual(['一文目。', '二文目。', '三文目。']);
    expect(a.impact).toBeGreaterThanOrEqual(0);
    expect(a.impact).toBeLessThanOrEqual(100);
    expect(a.topics).toContain('自社株買い');
  });

  it('leaves English articles untranslated without an LLM', () => {
    const a = enricher.enrich(article('Apple beats estimates', 'Revenue rose.', 'en'));
    expect(a.headlineJa).toBeNull();
    expect(a.summaryJa).toBeNull();
  });
});

describe('DemoNewsGenerator', () => {
  it('generates demo-labelled articles with price effects', () => {
    const g = new DemoNewsGenerator(new Rng(9), INSTRUMENTS);
    let withEffects = 0;
    for (let i = 0; i < 50; i++) {
      const n = g.next();
      expect(n.article.demo).toBe(true);
      expect(n.article.source).toMatch(/DEMO/);
      expect(n.article.headline).not.toMatch(/\{\w+\}/);
      if (n.effects.length) withEffects++;
    }
    expect(withEffects).toBeGreaterThan(30);
  });
});

describe('NewsStore', () => {
  it('keeps newest first and filters', () => {
    const store = new NewsStore(3);
    for (let i = 0; i < 5; i++) {
      const a = enricher.enrich(article(i % 2 ? 'トヨタ自動車が上昇' : 'ソニーグループが下落'));
      a.publishedAt = 1000 + i;
      store.add(a);
    }
    expect(store.size).toBe(3);
    const all = store.query();
    expect(all.map((a) => a.publishedAt)).toEqual([1004, 1003, 1002]);
    expect(store.query({ instrumentId: '7203.T' }).map((a) => a.publishedAt)).toEqual([1003]);
    expect(store.query({ q: 'ソニー' })).toHaveLength(2);
  });
});

describe('ClaudeEnricher', () => {
  it('maps structured output to article fields and filters unknown tickers', async () => {
    const create = vi.fn().mockResolvedValue({
      stop_reason: 'end_turn',
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            headline_ja: 'アップル、四半期決算が予想を上回る',
            summary_ja: ['一', '二', '三', '四'],
            sentiment: 1.7,
            impact: 63.4,
            tickers: ['AAPL.US', 'NOPE'],
            topics: ['決算'],
          }),
        },
      ],
    });
    const client = { beta: { messages: { create } } } as unknown as Anthropic;
    const e = new ClaudeEnricher(client, 'claude-opus-5-5', INSTRUMENTS);
    const patch = await e.enrich(article('Apple beats estimates', 'Revenue rose.', 'en'));
    expect(patch).toMatchObject({
      headlineJa: 'アップル、四半期決算が予想を上回る',
      summaryJa: ['一', '二', '三'],
      sentiment: 1,
      impact: 63,
      tickers: ['AAPL.US'],
      enrichedBy: 'llm',
    });
    const params = create.mock.calls[0]![0];
    expect(params.model).toBe('claude-opus-5-5');
    expect(params.output_config.format.type).toBe('json_schema');
    expect(params.fallbacks).toBe('default');
  });

  it('returns null on refusal or invalid JSON', async () => {
    const create = vi
      .fn()
      .mockResolvedValueOnce({ stop_reason: 'refusal', content: [] })
      .mockResolvedValueOnce({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'not json' }] });
    const client = { beta: { messages: { create } } } as unknown as Anthropic;
    const e = new ClaudeEnricher(client, 'm', INSTRUMENTS);
    expect(await e.enrich(article('x'))).toBeNull();
    expect(await e.enrich(article('x'))).toBeNull();
  });
});
