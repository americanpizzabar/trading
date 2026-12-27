import { useCallback, useEffect, useMemo, useState } from 'react';
import { SCREENER_FIELD_LABELS, SCREENER_PRESETS, displayTicker, getInstrument, type ScreenerCondition, type ScreenerRow } from '@atlas/shared';
import { api } from '../lib/api';
import { dirClass, fmtMcapUsdBn, fmtNum, fmtPct, fmtPrice } from '../lib/format';
import { useWorkspace } from '../state/workspace';
import { LinkPicker } from '../components/LinkPicker';
import { SentimentBar } from '../components/SentimentBar';
import { SourceTag } from '../components/SourceTag';
import { openPanel, usePanelConfig, useLinkedSymbol } from '../workspace/controller';
import type { PanelConfig, PanelHandle } from '../workspace/types';

// スクリーナー（仕様書 4.4）

interface ScreenConfig extends PanelConfig {
  expression: string;
  preset: string | null;
}

type SortKey = keyof ScreenerRow;
const COLS: Array<{ key: SortKey; label: string; render: (r: ScreenerRow) => React.ReactNode; hideSm?: boolean; cq?: string }> = [
  { key: 'last', label: '現在値', render: (r) => fmtPrice(r.last, getInstrument(r.instrumentId)?.decimals ?? 2) },
  { key: 'changePct', label: '騰落率', render: (r) => <span className={`chg-pill ${dirClass(r.changePct)}`}>{fmtPct(r.changePct)}</span> },
  { key: 'per', label: 'PER', render: (r) => fmtNum(r.per, 1), cq: 'cq-500' },
  { key: 'pbr', label: 'PBR', render: (r) => fmtNum(r.pbr, 2), hideSm: true },
  { key: 'dividendYield', label: '配当%', render: (r) => fmtNum(r.dividendYield, 2), hideSm: true },
  { key: 'marketCapUsdBn', label: '時価総額', render: (r) => fmtMcapUsdBn(r.marketCapUsdBn), hideSm: true },
  {
    key: 'rsi14',
    label: 'RSI',
    render: (r) => <span style={{ color: r.rsi14 == null ? undefined : r.rsi14 < 30 ? 'var(--up)' : r.rsi14 > 70 ? 'var(--down)' : undefined }}>{fmtNum(r.rsi14, 1)}</span>,
  },
  { key: 'volumeRatio', label: '出来高比', render: (r) => (r.volumeRatio == null ? '—' : `${fmtNum(r.volumeRatio, 2)}x`), hideSm: true },
  { key: 'newsSentiment', label: 'ニュース', render: (r) => <SentimentBar value={r.newsSentiment} />, cq: 'cq-600' },
  { key: 'distFrom52wHigh', label: '52週高値比', render: (r) => fmtPct(r.distFrom52wHigh, 1), hideSm: true },
];

function describe(c: ScreenerCondition) {
  return `${SCREENER_FIELD_LABELS[c.field]} ${c.op} ${c.value}`;
}

export function ScreenerPanel({ panel }: { panel: PanelHandle }) {
  const [cfg, update] = usePanelConfig<ScreenConfig>(panel, { link: 'red', expression: '', preset: 'gainers' });
  const { symbol, link, setSymbol, setLink } = useLinkedSymbol(cfg, update, '7203.T');
  const [input, setInput] = useState(cfg.expression);
  const [rows, setRows] = useState<ScreenerRow[]>([]);
  const [conditions, setConditions] = useState<ScreenerCondition[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' } | null>(null);
  const [auto, setAuto] = useState(true);
  const pending = useWorkspace((s) => s.pendingScreen);

  const run = useCallback(
    async (opts: { expression?: string; preset?: string | null }) => {
      try {
        const res = opts.preset ? await api.screen({ preset: opts.preset, limit: 100 }) : await api.screen({ expression: opts.expression ?? '', limit: 100 });
        setRows(res.rows);
        setConditions(res.conditions);
        setError(null);
      } catch (e) {
        setError((e as Error).message);
      }
    },
    [],
  );

  // 初回・条件変更時・自動更新
  useEffect(() => {
    void run({ expression: cfg.expression, preset: cfg.preset });
    if (!auto) return;
    const t = setInterval(() => void run({ expression: cfg.expression, preset: cfg.preset }), 5000);
    return () => clearInterval(t);
  }, [cfg.expression, cfg.preset, auto, run]);

  // コマンドバーからの SCREEN
  useEffect(() => {
    if (!pending) return;
    setInput(pending.expression);
    update({ expression: pending.expression, preset: null });
    useWorkspace.setState({ pendingScreen: null });
  }, [pending, update]);

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const dir = sort.dir === 'asc' ? 1 : -1;
    return rows.slice().sort((a, b) => {
      const va = a[sort.key];
      const vb = b[sort.key];
      if (va == null) return 1;
      if (vb == null) return -1;
      return (va < vb ? -1 : va > vb ? 1 : 0) * dir;
    });
  }, [rows, sort]);

  const toggleSort = (key: SortKey) => setSort((s) => (s?.key === key ? { key, dir: s.dir === 'desc' ? 'asc' : 'desc' } : { key, dir: 'desc' }));

  return (
    <div className="panel">
      <div className="panel-toolbar">
        <LinkPicker value={link} onChange={setLink} />
        <select
          className="select"
          value={cfg.preset ?? ''}
          onChange={(e) => {
            setSort(null);
            update({ preset: e.target.value || null });
          }}
          aria-label="プリセット"
        >
          <option value="">カスタム条件</option>
          {SCREENER_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
        <form
          style={{ display: 'flex', gap: 4, flex: 1, minWidth: 160 }}
          onSubmit={(e) => {
            e.preventDefault();
            setSort(null);
            update({ expression: input, preset: null });
          }}
        >
          <input className="input num" style={{ flex: 1 }} value={input} onChange={(e) => setInput(e.target.value)} placeholder='例: PER<15 RSI<30 REGION=JP' aria-label="スクリーニング条件" />
          <button className="btn primary" type="submit">
            実行
          </button>
        </form>
        <button className={`btn ${auto ? 'active' : ''}`} onClick={() => setAuto(!auto)} title="5 秒ごとに再計算">
          自動更新
        </button>
      </div>
      <div className="screen-conds">
        {error ? (
          <span className="down">{error}</span>
        ) : (
          <>
            {conditions.map((c, i) => (
              <span key={i} className="chip" style={{ cursor: 'default' }}>
                {describe(c)}
              </span>
            ))}
            <span className="dim">{rows.length} 銘柄が該当</span>
            <span className="dim cq-720" style={{ marginLeft: 'auto' }}>
              項目: PER PBR DY MCAP CHG RSI VOL SENT HIGH52 REGION SECTOR CLASS
            </span>
          </>
        )}
      </div>
      <div className="panel-body">
        <table className="grid">
          <thead>
            <tr>
              <th>銘柄</th>
              {COLS.map((c) => (
                <th key={c.key} className={`sortable ${c.hideSm ? 'cq-720' : (c.cq ?? '')}`} onClick={() => toggleSort(c.key)} aria-sort={sort?.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                  {c.label}
                  {sort?.key === c.key ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => {
              const inst = getInstrument(r.instrumentId);
              return (
                <tr key={r.instrumentId} className={`row ${r.instrumentId === symbol ? 'selected' : ''}`} onClick={() => setSymbol(r.instrumentId)} onDoubleClick={() => openPanel('chart', { symbol: r.instrumentId })}>
                  <td>
                    <div className="sym">
                      <span className="code">
                        {inst ? displayTicker(inst) : r.symbol}
                        <SourceTag id={r.instrumentId} />
                      </span>
                      <span className="nm">{r.nameJa}</span>
                    </div>
                  </td>
                  {COLS.map((c) => (
                    <td key={c.key} className={`num ${c.hideSm ? 'cq-720' : (c.cq ?? '')}`}>
                      {c.render(r)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
        {!error && rows.length === 0 && <div className="empty">条件に合う銘柄はありません</div>}
      </div>
    </div>
  );
}
