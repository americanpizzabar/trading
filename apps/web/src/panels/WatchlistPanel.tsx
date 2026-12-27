import { useEffect, useMemo, useState } from 'react';
import { INSTRUMENTS, displayTicker, getInstrument, type Instrument } from '@atlas/shared';
import { api } from '../lib/api';
import { arrow, dirClass, flag, fmtPct, fmtPrice, fmtSigned, fmtVolume } from '../lib/format';
import { useQuote } from '../state/market';
import { useSettings } from '../state/settings';
import { sourceOf, useSources } from '../state/sources';
import { Flash } from '../components/Flash';
import { SourceTag } from '../components/SourceTag';
import { LinkPicker } from '../components/LinkPicker';
import { Sparkline } from '../components/Sparkline';
import { SymbolPicker } from '../components/SymbolPicker';
import { openPanel, usePanelConfig, useLinkedSymbol } from '../workspace/controller';
import type { PanelConfig, PanelHandle } from '../workspace/types';

// ウォッチリスト（仕様書 4.2）

type Group = 'mine' | 'index' | 'fx' | 'crypto' | 'macro';
interface WatchConfig extends PanelConfig {
  group: Group;
}
const GROUPS: Array<[Group, string]> = [
  ['mine', 'マイリスト'],
  ['index', '指数'],
  ['fx', '為替'],
  ['crypto', '暗号資産'],
  ['macro', '商品・金利'],
];

function useSparklines(ids: string[]) {
  const [data, setData] = useState<Record<string, number[]>>({});
  const info = useSources((s) => s.info);
  // 分足のない銘柄（J-Quants・FRED）は、日足の終値で描く
  const intervals = ids.map((id) => [id, sourceOf(info, id).dailyOnly ? '1d' : '15m'] as const);
  const key = intervals.join(';');
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      Promise.all(intervals.map(([id, interval]) => api.bars(id, interval, 64).then((b) => [id, b.map((x) => x.close)] as const).catch(() => [id, []] as const))).then((entries) => {
        if (!cancelled) setData(Object.fromEntries(entries));
      });
    void load();
    const t = setInterval(load, 120_000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return data;
}

function Row({
  inst,
  selected,
  spark,
  onSelect,
  onRemove,
}: {
  inst: Instrument;
  selected: boolean;
  spark: number[] | undefined;
  onSelect: () => void;
  onRemove?: () => void;
}) {
  const q = useQuote(inst.id);
  const values = spark && q ? [...spark.slice(0, -1), q.last] : (spark ?? []);
  return (
    <tr className={`row ${selected ? 'selected' : ''}`} onClick={onSelect} onDoubleClick={() => openPanel('chart', { symbol: inst.id })}>
      <td style={{ position: 'relative' }}>
        <div className="sym">
          <span className="code">
            <span style={{ marginRight: 4 }}>{flag(inst.country)}</span>
            {displayTicker(inst)}
            <SourceTag id={inst.id} />
          </span>
          <span className="nm">{inst.nameJa}</span>
        </div>
        {onRemove && (
          <button
            className="icon-btn row-x"
            style={{ position: 'absolute', right: 0, top: '50%', transform: 'translateY(-50%)', width: 20, height: 20, background: 'var(--bg-elev)' }}
            onClick={(e) => {
              e.stopPropagation();
              onRemove();
            }}
            aria-label={`${inst.nameJa} をウォッチリストから削除`}
            title="削除"
          >
            ×
          </button>
        )}
      </td>
      <td className="cq-420" style={{ width: 80 }}>
        <Sparkline values={values} up={(q?.change ?? 0) >= 0} />
      </td>
      <td className="num">
        <Flash value={q?.last}>{fmtPrice(q?.last, inst.decimals)}</Flash>
      </td>
      <td className={`num cq-500 ${dirClass(q?.change)}`}>{fmtSigned(q?.change, inst.decimals)}</td>
      <td className="num">
        <span className={`chg-pill ${dirClass(q?.changePct)}`}>
          {arrow(q?.changePct)} {fmtPct(q?.changePct)}
        </span>
      </td>
      <td className="num muted cq-600">{inst.assetClass === 'fx' || inst.assetClass === 'rate' ? '—' : fmtVolume(q?.volume)}</td>
    </tr>
  );
}

export function WatchlistPanel({ panel }: { panel: PanelHandle }) {
  const [cfg, update] = usePanelConfig<WatchConfig>(panel, { link: 'red', group: 'mine' });
  const { symbol, link, setSymbol, setLink } = useLinkedSymbol(cfg, update, '7203.T');
  const watchlist = useSettings((s) => s.watchlist);
  const add = useSettings((s) => s.addToWatchlist);
  const remove = useSettings((s) => s.removeFromWatchlist);

  const list = useMemo(() => {
    switch (cfg.group) {
      case 'mine':
        return watchlist.map((id) => getInstrument(id)).filter((x): x is Instrument => !!x);
      case 'index':
        return INSTRUMENTS.filter((i) => i.assetClass === 'index');
      case 'fx':
        return INSTRUMENTS.filter((i) => i.assetClass === 'fx');
      case 'crypto':
        return INSTRUMENTS.filter((i) => i.assetClass === 'crypto');
      case 'macro':
        return INSTRUMENTS.filter((i) => i.assetClass === 'commodity' || i.assetClass === 'rate');
    }
  }, [cfg.group, watchlist]);

  const sparks = useSparklines(list.map((i) => i.id));

  const onKey = (e: React.KeyboardEvent) => {
    const idx = list.findIndex((i) => i.id === symbol);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = list[Math.max(0, Math.min(list.length - 1, idx + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (next) setSymbol(next.id);
    } else if (e.key === 'Enter' && idx >= 0) {
      openPanel('chart', { symbol });
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && cfg.group === 'mine' && idx >= 0) {
      remove(symbol);
    }
  };

  return (
    <div className="panel">
      <div className="panel-toolbar">
        <LinkPicker value={link} onChange={setLink} />
        <div className="seg">
          {GROUPS.map(([g, label]) => (
            <button key={g} className={cfg.group === g ? 'on' : ''} onClick={() => update({ group: g })}>
              {label}
            </button>
          ))}
        </div>
        <span className="spacer" />
        {cfg.group === 'mine' && <SymbolPicker buttonLabel="＋ 追加" onChange={add} />}
      </div>
      <div className="panel-body" tabIndex={0} onKeyDown={onKey} style={{ outline: 'none' }}>
        <table className="grid">
          <thead>
            <tr>
              <th>銘柄</th>
              <th className="cq-420" title="直近 64 本の値動き。分足のある銘柄は 15 分足、日次データの銘柄は日足">
                推移
              </th>
              <th>現在値</th>
              <th className="cq-500">前日比</th>
              <th>騰落率</th>
              <th className="cq-600">出来高</th>
            </tr>
          </thead>
          <tbody>
            {list.map((inst) => (
              <Row
                key={inst.id}
                inst={inst}
                selected={inst.id === symbol}
                spark={sparks[inst.id]}
                onSelect={() => setSymbol(inst.id)}
                onRemove={cfg.group === 'mine' ? () => remove(inst.id) : undefined}
              />
            ))}
          </tbody>
        </table>
        {list.length === 0 && <div className="empty">銘柄がありません。「＋ 追加」から登録してください。</div>}
      </div>
    </div>
  );
}
