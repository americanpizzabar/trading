import { describe, expect, it } from 'vitest';
import { chartView } from './chartView';

const live = { dailyOnly: false, closeOnly: false };
const daily = { dailyOnly: true, closeOnly: false };
const closes = { dailyOnly: true, closeOnly: true };

describe('chartView', () => {
  it('keeps the chosen view for instruments that have everything', () => {
    expect(chartView(live, { interval: '5m', style: 'candle' }, false)).toEqual({ interval: '5m', style: 'candle' });
  });

  it('shows daily bars instead of an empty chart when there are no intraday bars', () => {
    expect(chartView(daily, { interval: '5m', style: 'candle' }, false)).toEqual({ interval: '1d', style: 'candle' });
    expect(chartView(daily, { interval: '1w', style: 'heikin' }, false)).toEqual({ interval: '1w', style: 'heikin' });
  });

  it('draws closing prices as a line, or as an area if chosen', () => {
    expect(chartView(closes, { interval: '1h', style: 'candle' }, false)).toEqual({ interval: '1d', style: 'line' });
    expect(chartView(closes, { interval: '1d', style: 'area' }, false)).toEqual({ interval: '1d', style: 'area' });
  });

  it('compares instruments as lines', () => {
    expect(chartView(live, { interval: '1h', style: 'area' }, true)).toEqual({ interval: '1h', style: 'line' });
  });
});
