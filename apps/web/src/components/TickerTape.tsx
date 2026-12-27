import { TICKER_TAPE_IDS, getInstrument } from '@atlas/shared';
import { arrow, dirClass, fmtPct, fmtPrice } from '../lib/format';
import { useQuote } from '../state/market';
import { openPanel } from '../workspace/controller';
import { SourceTag } from './SourceTag';

const SHORT: Record<string, string> = {
  NKY: '日経平均',
  TPX: 'TOPIX',
  SPX: 'S&P500',
  NDX: 'NASDAQ100',
  DJI: 'NYダウ',
  DAX: 'DAX',
  UKX: 'FTSE100',
  HSI: 'ハンセン',
  SHCOMP: '上海総合',
  USDJPY: 'ドル/円',
  EURUSD: 'ユーロ/ドル',
  EURJPY: 'ユーロ/円',
  BTCUSD: 'ビットコイン',
  ETHUSD: 'イーサリアム',
  WTI: 'WTI原油',
  GOLD: '金',
  US10Y: '米10年債',
  JP10Y: '日10年債',
};

function Item({ id }: { id: string }) {
  const inst = getInstrument(id);
  const q = useQuote(id);
  if (!inst) return null;
  return (
    <span className="ticker-item" onClick={() => openPanel('chart', { symbol: id })}>
      <span className="name">{SHORT[id] ?? inst.nameJa}</span>
      <span className="num">{fmtPrice(q?.last, inst.decimals)}</span>
      <span className={`num ${dirClass(q?.changePct)}`}>
        {arrow(q?.changePct)}
        {fmtPct(q?.changePct)}
      </span>
      <SourceTag id={id} />
    </span>
  );
}

/** ティッカーテープ（ANM-05：等速スクロール、ホバーで停止） */
export function TickerTape() {
  return (
    <div className="ticker" aria-label="主要指標">
      <div className="ticker-track">
        {[0, 1].map((k) => (
          <span key={k} style={{ display: 'inline-flex' }} aria-hidden={k === 1}>
            {TICKER_TAPE_IDS.map((id) => (
              <Item key={`${k}-${id}`} id={id} />
            ))}
          </span>
        ))}
      </div>
    </div>
  );
}
