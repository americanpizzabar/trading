import type { BarInterval, InstrumentSource } from '@atlas/shared';

export type ChartStyle = 'candle' | 'heikin' | 'bar' | 'line' | 'area';

export const isDaily = (interval: BarInterval): boolean => interval === '1d' || interval === '1w';

/**
 * 実際に表示する時間足と種類を決める。選ばれた設定は変えず、別の銘柄に移ったときにまた使う。
 * - 分足のない銘柄（J-Quants・FRED）は日足にする
 * - 終値しかない銘柄（FRED）は、ローソク足だと横線が並ぶだけになるため、ラインにする
 * - 比較中は、変化率をラインで重ねる
 */
export function chartView(
  source: Pick<InstrumentSource, 'dailyOnly' | 'closeOnly'>,
  wanted: { interval: BarInterval; style: ChartStyle },
  comparing: boolean,
): { interval: BarInterval; style: ChartStyle } {
  return {
    interval: source.dailyOnly && !isDaily(wanted.interval) ? '1d' : wanted.interval,
    style: comparing || (source.closeOnly && wanted.style !== 'area') ? 'line' : wanted.style,
  };
}
