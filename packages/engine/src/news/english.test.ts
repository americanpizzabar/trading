import { describe, expect, it } from 'vitest';
import { INSTRUMENTS, type NewsArticle } from '@atlas/shared';
import { HeuristicEnricher } from './enrich';

const enricher = new HeuristicEnricher(INSTRUMENTS);
const tags = (text: string) => enricher.tagTickers(text, 'en');

const article = (headline: string, body = ''): NewsArticle => ({
  id: 'x',
  source: 'Test',
  publishedAt: 0,
  receivedAt: 0,
  language: 'en',
  headline,
  body,
  url: null,
  urgency: 'NORMAL',
  topics: [],
  regions: [],
  tickers: [],
  sentiment: null,
  impact: null,
  headlineJa: null,
  summaryJa: null,
  enrichedBy: null,
  demo: false,
});

// 見出しはすべて架空
describe('English news tagging', () => {
  it.each([
    ['Nvidia Slides as Export Curbs Widen', 'NVDA.US'],
    ['Costco Raises Membership Fees', 'COST.US'],
    ['Visa and Mastercard Settle Merchant Case', 'V.US'],
    ['Amazon to Hire 10,000 Warehouse Workers', 'AMZN.US'],
    ['Lilly Gains on Obesity Drug Data', 'LLY.US'],
    ['Uniqlo Owner Lifts Profit Forecast', '9983.T'],
    ['Toyota Recalls SUVs in North America', '7203.T'],
    ['Nippon Steel Weighs New Plant', '5401.T'],
    ['BOJ Signals Patience', 'JP10Y'],
    ['Yen Falls Past 155', 'USDJPY'],
    ['Pound Steadies After Budget', 'GBPUSD'],
    ['Oil Rises as OPEC+ Delays Output Hike', 'WTI'],
    ['Gold Hits Record on Haven Demand', 'GOLD'],
    ['Bitcoin Extends Losses', 'BTCUSD'],
    ['Treasuries Rally After Weak Auction', 'US10Y'],
    ['Japanese Stocks Fall From Record', 'NKY'],
    ['Investors Return to Stocks in Hong Kong', 'HSI'],
    ['US Inflation Cools More Than Expected', 'SPX'],
  ])('tags "%s" with %s', (headline, id) => {
    expect(tags(headline)).toContain(id);
  });

  it.each([
    ['Rising Cost of Living Hits Families', 'COST.US'],
    ['The cost of borrowing is climbing', 'COST.US'],
    ['Trump Raises H-1B Visa Fee', 'V.US'],
    ['Greece Tightens Golden Visa Rules', 'V.US'],
    ['Amazon Rainforest Fires Spread', 'AMZN.US'],
    ['The Oracle of Omaha Steps Back', 'ORCL.US'],
    ['Farmers pick apple crops early', 'AAPL.US'],
    ['Meta-Analysis Questions Diet Drugs', 'META.US'],
    ['Silver Lake Agrees to Buy Software Firm', 'SILVER'],
    ['Olympic Gold Medal Winner Retires', 'GOLD'],
    ['Olive Oil Prices Ease', 'WTI'],
    ['A Billion-Dollar Bet on Offices', 'USDJPY'],
    ['Turkey Inflation Slows', 'SPX'],
    ['Chinese Premier Visits Paris', 'SHCOMP'],
    ['This gives us more shares to sell', 'SPX'],
    ['Blue-Chip Firms Cut Costs', 'NVDA.US'],
  ])('does not tag "%s" with %s', (headline, id) => {
    expect(tags(headline)).not.toContain(id);
  });

  it('derives regions from places and companies, falling back to GLOBAL', () => {
    expect(enricher.enrich(article('Tokyo Office Rents Climb')).regions).toEqual(['JP']);
    expect(enricher.enrich(article('Germany and China Discuss Trade')).regions).toEqual(['EU', 'ASIA']);
    expect(enricher.enrich(article('Netflix Adds Live Sports')).regions).toEqual(['US']);
    expect(enricher.enrich(article('Shipping Rates Ease')).regions).toEqual(['GLOBAL']);
    expect(enricher.enrich(article('Cuban Port Reopens After Storm')).regions).toEqual(['AMERICAS']);
    expect(enricher.enrich(article('Croatian Hotels Report Busy Summer')).regions).toEqual(['EU']);
    expect(enricher.enrich(article('Samsung Unveils New Memory Line')).regions).toEqual(['ASIA']);
    expect(enricher.enrich({ ...article('Tokyo Office Rents Climb'), regions: ['GLOBAL'] }).regions).toEqual(['GLOBAL']);
  });

  it('labels topics without matching inside other words', () => {
    const topics = (h: string) => enricher.topics(h, []);
    expect(topics('Fed Signals Interest-Rate Cut')).toContain('金融政策');
    expect(topics('Governor Hints at Next Rate Move')).toContain('金融政策');
    expect(topics('Corporate Bonds Rally')).toEqual(['債券']);
    expect(topics('Drone Strikes Hit Pipeline')).toContain('地政学');
    expect(topics('Market Turmoil Spreads')).toEqual([]);
    expect(topics('Economic Outlook Darkens')).not.toContain('業績修正');
    expect(topics('Retailer Cuts Full-Year Forecast')).toContain('業績修正');
    expect(topics('EU Agrees New Tariffs on Steel')).toContain('関税');
  });

  it('does not count interest-rate cuts as bad news', () => {
    expect(enricher.sentiment('Fed Cuts Rates')).toBe(0);
    expect(enricher.sentiment('Two More Rate Cuts Seen')).toBe(0);
    expect(enricher.sentiment('Automaker Cuts 5,000 Jobs')).toBeLessThan(0);
    expect(enricher.sentiment('Shares Plunge After Fraud Probe')).toBeLessThan(-0.6);
    expect(enricher.sentiment('Hackers Attack Exchange')).toBeLessThan(-0.4);
    expect(enricher.sentiment('Urban Planners Meet')).toBe(0);
    expect(enricher.sentiment('Chipmaker Soars on Record Profit')).toBeGreaterThan(0.4);
  });
});
