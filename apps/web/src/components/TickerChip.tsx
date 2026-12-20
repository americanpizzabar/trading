import { displayTicker, getInstrument } from '@atlas/shared';
import { dirClass, fmtPct } from '../lib/format';
import { useQuote } from '../state/market';
import { openPanel } from '../workspace/controller';

/** 銘柄タグ（ライブ騰落率付き）。クリックでチャートを開く */
export function TickerChip({ id }: { id: string }) {
  const inst = getInstrument(id);
  const q = useQuote(id);
  if (!inst) return null;
  return (
    <button
      className="chip"
      title={`${inst.nameJa} のチャートを開く`}
      onClick={(e) => {
        e.stopPropagation();
        openPanel('chart', { symbol: id });
      }}
    >
      {displayTicker(inst)} <span className={dirClass(q?.changePct)}>{fmtPct(q?.changePct, 1)}</span>
    </button>
  );
}
