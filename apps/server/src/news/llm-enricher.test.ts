import { describe, expect, it, vi } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import { INSTRUMENTS, type NewsArticle } from '@atlas/shared';
import { ClaudeEnricher } from './llm-enricher';

const article = (headline: string, body = '', language: 'ja' | 'en' = 'ja'): NewsArticle => ({
  id: 'n_test',
  source: 'Test',
  publishedAt: 0,
  receivedAt: 0,
  language,
  headline,
  body,
  urgency: 'NORMAL',
  topics: [],
  regions: ['JP'],
  tickers: [],
  sentiment: null,
  impact: null,
  headlineJa: null,
  summaryJa: null,
  enrichedBy: null,
  demo: true,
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
