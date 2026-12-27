import { describe, expect, it } from 'vitest';
import type { NewsArticle, Quote } from '@atlas/shared';
import { AlertEngine, AlertValidationError, validateCondition, type AlertFire } from './engine';

const quote = (id: string, last: number, changePct = 0): Quote => ({
  id, seq: 1, ts: 0, last, bid: last, ask: last, open: last, high: last, low: last, prevClose: last, change: 0, changePct, volume: 0,
});

function setup() {
  const engine = new AlertEngine(() => 1000);
  const fired: AlertFire[] = [];
  engine.on('fire', (f) => fired.push(f));
  return { engine, fired };
}

describe('AlertEngine', () => {
  it('fires a one-shot price alert once when crossing', () => {
    const { engine, fired } = setup();
    const a = engine.create('user-0001', { kind: 'price', instrumentId: 'USDJPY', op: 'above', value: 155 });
    engine.onQuotes([quote('USDJPY', 154.9)]);
    expect(fired).toHaveLength(0);
    engine.onQuotes([quote('USDJPY', 155.1)]);
    engine.onQuotes([quote('USDJPY', 155.3)]);
    expect(fired).toHaveLength(1);
    expect(fired[0]!.userId).toBe('user-0001');
    expect(engine.list('user-0001')[0]!.status).toBe('triggered');
    expect(a.repeat).toBe(false);
  });

  it('re-arms repeat alerts only after the condition turns false', () => {
    const { engine, fired } = setup();
    engine.create('user-0001', { kind: 'changePct', instrumentId: '7203.T', op: 'below', value: -3 }, { repeat: true });
    engine.onQuotes([quote('7203.T', 1, -3.5)]);
    engine.onQuotes([quote('7203.T', 1, -4)]);
    expect(fired).toHaveLength(1);
    engine.onQuotes([quote('7203.T', 1, -1)]);
    engine.onQuotes([quote('7203.T', 1, -3.2)]);
    expect(fired).toHaveLength(2);
  });

  it('matches news alerts by ticker, keyword and impact', () => {
    const { engine, fired } = setup();
    engine.create('user-0002', { kind: 'news', instrumentId: '7203.T', minImpact: 40 });
    engine.create('user-0002', { kind: 'news', keyword: '日銀' });
    const base = { headline: 'トヨタ、増配', body: '', tickers: ['7203.T'], impact: 30, headlineJa: null } as unknown as NewsArticle;
    engine.onNews(base);
    expect(fired).toHaveLength(0);
    engine.onNews({ ...base, impact: 55 });
    expect(fired).toHaveLength(1);
    engine.onNews({ ...base, tickers: [], headline: '日銀が会合' });
    expect(fired).toHaveLength(2);
  });

  it('isolates users and supports deletion', () => {
    const { engine } = setup();
    const a = engine.create('user-0001', { kind: 'price', instrumentId: 'USDJPY', op: 'above', value: 1 });
    expect(engine.list('user-0002')).toHaveLength(0);
    expect(engine.delete('user-0002', a.id)).toBe(false);
    expect(engine.delete('user-0001', a.id)).toBe(true);
  });
});

describe('validateCondition', () => {
  it('accepts valid conditions and rejects invalid ones', () => {
    expect(validateCondition({ kind: 'price', instrumentId: 'USDJPY', op: 'above', value: 150 })).toMatchObject({ kind: 'price' });
    expect(() => validateCondition({ kind: 'price', instrumentId: 'NOPE', op: 'above', value: 1 })).toThrow(AlertValidationError);
    expect(() => validateCondition({ kind: 'price', instrumentId: 'USDJPY', op: 'up', value: 1 })).toThrow(AlertValidationError);
    expect(() => validateCondition({ kind: 'news' })).toThrow(AlertValidationError);
    expect(() => validateCondition(null)).toThrow(AlertValidationError);
  });
});
