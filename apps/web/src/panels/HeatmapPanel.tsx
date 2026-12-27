import { useMemo, useRef } from 'react';
import { hierarchy, treemap, treemapSquarify } from 'd3-hierarchy';
import { INSTRUMENTS, displayTicker, type Instrument } from '@atlas/shared';
import { heatColor } from '../lib/color';
import { fmtPct, fmtPrice } from '../lib/format';
import { useSize } from '../lib/hooks';
import { useMarket } from '../state/market';
import { useWorkspace } from '../state/workspace';
import { SimMark } from '../components/SourceTag';
import { openPanel, usePanelConfig } from '../workspace/controller';
import type { PanelConfig, PanelHandle } from '../workspace/types';

// セクターヒートマップ（仕様書 4.5）。面積 = 時価総額、色 = 騰落率。

interface HeatConfig extends PanelConfig {
  region: 'US' | 'JP';
  sector: string | null;
}

const equityIds = (region: 'US' | 'JP') => INSTRUMENTS.filter((i) => i.assetClass === 'equity' && i.region === region).map((i) => i.id);
const EQUITY_IDS = { US: equityIds('US'), JP: equityIds('JP') };

interface Leaf {
  name: string;
  inst?: Instrument;
  value?: number;
  children?: Leaf[];
}

export function HeatmapPanel({ panel }: { panel: PanelHandle }) {
  const [cfg, update] = usePanelConfig<HeatConfig>(panel, { region: 'US', sector: null });
  const boxRef = useRef<HTMLDivElement>(null);
  const { width, height } = useSize(boxRef);
  const quotes = useMarket((s) => s.quotes);

  const layout = useMemo(() => {
    if (width < 10 || height < 10) return { leaves: [], sectors: [] };
    const equities = INSTRUMENTS.filter((i) => i.assetClass === 'equity' && i.region === cfg.region && (!cfg.sector || i.sector === cfg.sector));
    const bySector = new Map<string, Instrument[]>();
    for (const i of equities) {
      const s = i.sector ?? 'その他';
      bySector.set(s, [...(bySector.get(s) ?? []), i]);
    }
    const root: Leaf = {
      name: 'root',
      children: [...bySector.entries()].map(([name, list]) => ({
        name,
        children: list.map((inst) => ({ name: inst.symbol, inst, value: Math.max(1, inst.marketCapUsdBn ?? 1) })),
      })),
    };
    const h = hierarchy(root)
      .sum((d) => d.value ?? 0)
      .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
    const t = treemap<Leaf>().size([width, height]).tile(treemapSquarify.ratio(1.3)).paddingInner(1).paddingTop(cfg.sector ? 0 : 16).round(true);
    const r = t(h);
    return {
      leaves: r.leaves().map((l) => ({ inst: l.data.inst as Instrument, x0: l.x0, y0: l.y0, x1: l.x1, y1: l.y1 })),
      sectors: cfg.sector ? [] : (r.children ?? []).map((c) => ({ name: c.data.name, x0: c.x0, y0: c.y0, x1: c.x1 })),
    };
  }, [width, height, cfg.region, cfg.sector]);

  // セクター平均（時価総額加重）
  const sectorChange = (name: string) => {
    let w = 0;
    let s = 0;
    for (const i of INSTRUMENTS) {
      if (i.assetClass !== 'equity' || i.region !== cfg.region || i.sector !== name) continue;
      const q = quotes[i.id];
      if (!q) continue;
      const mc = i.marketCapUsdBn ?? 1;
      w += mc;
      s += mc * q.changePct;
    }
    return w ? s / w : null;
  };

  return (
    <div className="panel">
      <div className="panel-toolbar">
        <div className="seg">
          {(['US', 'JP'] as const).map((r) => (
            <button key={r} className={cfg.region === r ? 'on' : ''} onClick={() => update({ region: r, sector: null })}>
              {r === 'US' ? '米国株' : '日本株'}
            </button>
          ))}
        </div>
        {cfg.sector && (
          <button className="btn" onClick={() => update({ sector: null })}>
            ← 全セクター
          </button>
        )}
        {cfg.sector && <span className="title">{cfg.sector}</span>}
        <SimMark ids={EQUITY_IDS[cfg.region]} />
        <span className="spacer" />
        <span className="heat-scale" aria-hidden="true">
          {[-3, -2, -1, 0, 1, 2, 3].map((v) => (
            <span key={v} style={{ background: heatColor(v) }}>
              {v > 0 ? `+${v}` : v}%
            </span>
          ))}
        </span>
      </div>
      <div className="panel-body" ref={boxRef} style={{ overflow: 'hidden' }}>
        <div className="treemap">
          {layout.sectors.map((s) => {
            const chg = sectorChange(s.name);
            return (
              <div key={s.name} className="tm-sector" style={{ left: s.x0, top: s.y0, width: s.x1 - s.x0 }} onClick={() => update({ sector: s.name })} title={`${s.name} を拡大`}>
                {s.name} <span className={chg != null && chg >= 0 ? 'up' : 'down'}>{fmtPct(chg, 1)}</span>
              </div>
            );
          })}
          {layout.leaves.map(({ inst, x0, y0, x1, y1 }) => {
            const q = quotes[inst.id];
            const w = x1 - x0;
            const h = y1 - y0;
            const big = w > 70 && h > 44;
            const mid = w > 36 && h > 24;
            return (
              <div
                key={inst.id}
                className="tm-cell"
                style={{ left: x0, top: y0, width: w, height: h, backgroundColor: heatColor(q?.changePct), fontSize: Math.max(9, Math.min(16, Math.sqrt(w * h) / 7)) }}
                title={`${displayTicker(inst)} ${inst.nameJa}\n${fmtPrice(q?.last, inst.decimals)}  ${fmtPct(q?.changePct)}`}
                onClick={() => useWorkspace.getState().setLink('red', inst.id)}
                onDoubleClick={() => openPanel('chart', { symbol: inst.id })}
              >
                {mid && <span className="n">{inst.region === 'JP' ? inst.nameJa.slice(0, Math.max(2, Math.floor(w / 13))) : inst.symbol}</span>}
                {mid && <span className="num" style={{ fontSize: '0.85em', opacity: 0.95 }}>{fmtPct(q?.changePct)}</span>}
                {big && inst.region === 'JP' && <span className="num" style={{ fontSize: '0.7em', opacity: 0.75 }}>{inst.symbol}</span>}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
