import type { InstrumentSource } from '@atlas/shared';
import { useQuote } from '../state/market';
import { PROVIDER_LABEL, sourceOf, useRealData, useSource, useSources } from '../state/sources';

/** 日次データの日付（取引日）。終値の時刻は各市場の引け（UTC）なので UTC の日付で表示する */
export const tradeDate = (ts: number) =>
  new Date(ts).toLocaleDateString('ja-JP', { timeZone: 'UTC', month: '2-digit', day: '2-digit' });

export function sourceTitle(src: InstrumentSource, ts?: number): string {
  const name = PROVIDER_LABEL[src.provider] ?? src.provider;
  if (src.kind === 'sim') return 'シミュレーション（DEMO）。実際の価格ではありません';
  if (src.kind === 'realtime') return `実データ: ${name}（リアルタイム）`;
  const parts = [`実データ: ${name}（日次${src.closeOnly ? '・終値のみ' : ''}）`];
  if (ts) parts.push(`${tradeDate(ts)} 時点`);
  if (src.ref) parts.push(`系列/コード: ${src.ref}`);
  if (src.note) parts.push(src.note);
  return parts.join(' / ');
}

/**
 * 銘柄の価格の出所を示す小さなタグ。
 * LIVE = リアルタイムの実データ、終値 MM/DD = 日次の実データ、SIM = シミュレーション。
 * すべてシミュレーション（デモモード）の場合は表示しない。
 */
export function SourceTag({ id }: { id: string }) {
  const real = useRealData();
  const src = useSource(id);
  const q = useQuote(id);
  if (!real) return null;
  const title = sourceTitle(src, q?.ts);
  if (src.kind === 'realtime') {
    return (
      <span className="src-tag live" title={title}>
        LIVE
      </span>
    );
  }
  if (src.kind === 'eod') {
    return (
      <span className="src-tag eod" title={title}>
        {q ? `終値 ${tradeDate(q.ts)}` : '取得中'}
      </span>
    );
  }
  return (
    <span className="src-tag sim" title={title}>
      SIM
    </span>
  );
}

/**
 * 表やグラフ全体にシミュレーションの値が含まれることを示すタグ。
 * ids を渡すと、その銘柄の中にシミュレーションがある場合だけ表示する。省略時は常に SIM。
 */
export function SimMark({ ids, note }: { ids?: string[]; note?: string }) {
  const sim = useSources((s) => (s.info?.realData ? (ids ? ids.filter((id) => sourceOf(s.info, id).kind === 'sim').length : 1) : 0));
  if (sim === 0) return null;
  const partial = ids !== undefined && sim < ids.length;
  return (
    <span className="src-tag sim" title={note ?? (partial ? `${ids.length} 銘柄中 ${sim} 銘柄はシミュレーションです` : 'シミュレーションです。実際の値ではありません')}>
      {partial ? '一部 SIM' : 'SIM'}
    </span>
  );
}
