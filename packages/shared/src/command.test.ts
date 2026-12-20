import { describe, expect, it } from 'vitest';
import { parseCommand, resolveSecurity, searchInstruments, tokenize } from './command';
import { INSTRUMENTS, isMarketOpen } from './instruments';
import { matchesConditions, parseScreenerExpression, ScreenerParseError } from './screener';
import type { ScreenerRow } from './types';

describe('parseCommand', () => {
  it('parses Japanese equity chart with interval', () => {
    expect(parseCommand('7203 JP CHART 1D')).toEqual({ kind: 'open', panel: 'chart', instrumentId: '7203.T', interval: '1d' });
  });

  it('parses US equity news and strips the prompt marker', () => {
    expect(parseCommand('> AAPL US NEWS')).toEqual({ kind: 'open', panel: 'news', instrumentId: 'AAPL.US' });
  });

  it('defaults to chart when only a security is given', () => {
    expect(parseCommand('usdjpy')).toMatchObject({ kind: 'open', panel: 'chart', instrumentId: 'USDJPY' });
  });

  it('accepts an interval directly after the security', () => {
    expect(parseCommand('USDJPY 5M')).toMatchObject({ panel: 'chart', instrumentId: 'USDJPY', interval: '5m' });
  });

  it('resolves crypto shorthand and Japanese names', () => {
    expect(parseCommand('BTC CHART')).toMatchObject({ instrumentId: 'BTCUSD' });
    expect(parseCommand('トヨタ NEWS')).toMatchObject({ panel: 'news', instrumentId: '7203.T' });
  });

  it('parses global functions', () => {
    expect(parseCommand('ECO JP')).toEqual({ kind: 'open', panel: 'economic', arg: 'JP' });
    expect(parseCommand('HEAT US')).toEqual({ kind: 'open', panel: 'heatmap', arg: 'US' });
    expect(parseCommand('WORLD')).toMatchObject({ kind: 'open', panel: 'world' });
  });

  it('parses SCREEN with a quoted expression', () => {
    expect(parseCommand('SCREEN "PER<15 RSI<30"')).toEqual({ kind: 'screen', expression: 'PER<15 RSI<30' });
  });

  it('parses ASK and routes free-form questions to the assistant', () => {
    expect(parseCommand('ASK 半導体株が下がった理由は？')).toEqual({ kind: 'ask', question: '半導体株が下がった理由は？' });
    expect(parseCommand('今日なぜ円安なの？')).toMatchObject({ kind: 'ask' });
  });

  it('parses alerts', () => {
    expect(parseCommand('USDJPY ALERT >155')).toEqual({ kind: 'alert', instrumentId: 'USDJPY', op: 'above', value: 155 });
    expect(parseCommand('7203 JP ALERT < 2800.5')).toEqual({ kind: 'alert', instrumentId: '7203.T', op: 'below', value: 2800.5 });
    expect(parseCommand('USDJPY ALERT foo')).toMatchObject({ kind: 'error' });
  });

  it('reports unknown securities and missing securities', () => {
    expect(parseCommand('ZZZZ')).toMatchObject({ kind: 'error' });
    expect(parseCommand('CHART')).toMatchObject({ kind: 'error' });
  });
});

describe('security resolution & search', () => {
  it('tokenizes quoted strings', () => {
    expect(tokenize('SCREEN "A B" C')).toEqual(['SCREEN', 'A B', 'C']);
  });

  it('resolves code without market suffix', () => {
    expect(resolveSecurity(['6758'])?.instrument.id).toBe('6758.T');
    expect(resolveSecurity(['NVDA'])?.instrument.id).toBe('NVDA.US');
  });

  it('ranks exact symbol matches first', () => {
    expect(searchInstruments('NVDA')[0]?.instrument.id).toBe('NVDA.US');
    expect(searchInstruments('ソニー')[0]?.instrument.id).toBe('6758.T');
    expect(searchInstruments('')).toEqual([]);
  });

  it('instrument ids are unique', () => {
    expect(new Set(INSTRUMENTS.map((i) => i.id)).size).toBe(INSTRUMENTS.length);
  });
});

describe('isMarketOpen', () => {
  const tse = INSTRUMENTS.find((i) => i.id === 'NKY')?.hours;
  it('is open during the Tokyo morning session on a weekday', () => {
    // 2026-12-21 (Mon) 10:00 JST = 01:00 UTC
    expect(isMarketOpen(tse, new Date('2026-12-21T01:00:00Z'))).toBe(true);
  });
  it('is closed during lunch break and weekends', () => {
    expect(isMarketOpen(tse, new Date('2026-12-21T03:00:00Z'))).toBe(false); // 12:00 JST
    expect(isMarketOpen(tse, new Date('2026-12-20T01:00:00Z'))).toBe(false); // Sunday
  });
  it('treats instruments without hours as always open', () => {
    expect(isMarketOpen(undefined)).toBe(true);
  });
});

describe('screener expressions', () => {
  const row: ScreenerRow = {
    instrumentId: '7203.T',
    symbol: '7203',
    nameJa: 'トヨタ自動車',
    region: 'JP',
    sector: '輸送用機器',
    assetClass: 'equity',
    last: 2900,
    changePct: 1.2,
    per: 9.5,
    pbr: 1.1,
    dividendYield: 2.9,
    marketCapUsdBn: 260,
    rsi14: 28,
    volumeRatio: 1.1,
    newsSentiment: null,
    distFrom52wHigh: -8,
  };

  it('parses numeric and string conditions', () => {
    expect(parseScreenerExpression('PER<15 RSI<=30 REGION=jp')).toEqual([
      { field: 'per', op: '<', value: 15 },
      { field: 'rsi14', op: '<=', value: 30 },
      { field: 'region', op: '=', value: 'JP' },
    ]);
  });

  it('supports AND keyword and Japanese field names', () => {
    expect(parseScreenerExpression('時価総額>=100 AND 配当>=2.5%')).toHaveLength(2);
  });

  it('rejects unknown fields and garbage', () => {
    expect(() => parseScreenerExpression('FOO<1')).toThrow(ScreenerParseError);
    expect(() => parseScreenerExpression('PER<15 garbage')).toThrow(ScreenerParseError);
    expect(() => parseScreenerExpression('REGION>JP')).toThrow(ScreenerParseError);
  });

  it('evaluates conditions and treats missing values as non-matching', () => {
    expect(matchesConditions(row, parseScreenerExpression('PER<15 RSI<30 REGION=JP'))).toBe(true);
    expect(matchesConditions(row, parseScreenerExpression('PER>15'))).toBe(false);
    expect(matchesConditions(row, parseScreenerExpression('SENT>0'))).toBe(false);
  });
});
