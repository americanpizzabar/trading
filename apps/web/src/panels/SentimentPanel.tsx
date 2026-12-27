import { useEffect, useMemo, useState } from 'react';
import { INSTRUMENTS, displayTicker, type MarketSentiment } from '@atlas/shared';
import { api } from '../lib/api';
import { SimMark } from '../components/SourceTag';
import { dirClass, fmtPct } from '../lib/format';
import { useMarket } from '../state/market';
import { openPanel } from '../workspace/controller';
import type { PanelHandle } from '../workspace/types';

// マーケットセンチメント（仕様書 4.5）＋ 騰落・値動きランキング

const EQUITIES = INSTRUMENTS.filter((i) => i.assetClass === 'equity');
const EQUITY_IDS = EQUITIES.map((i) => i.id);

function Gauge({ score, label }: { score: number; label: string }) {
  // 0 → 左（-90°）、100 → 右（+90°）
  const angle = -90 + (Math.max(0, Math.min(100, score)) / 100) * 180;
  const arc = (from: number, to: number) => {
    const r = 80;
    const a0 = Math.PI * (1 - from / 100);
    const a1 = Math.PI * (1 - to / 100);
    return `M ${100 + r * Math.cos(a0)} ${100 - r * Math.sin(a0)} A ${r} ${r} 0 0 1 ${100 + r * Math.cos(a1)} ${100 - r * Math.sin(a1)}`;
  };
  const bands: Array<[number, number, string]> = [
    [0, 25, 'var(--down)'],
    [25, 45, 'color-mix(in srgb, var(--down) 55%, var(--heat-neutral))'],
    [45, 55, 'var(--heat-neutral)'],
    [55, 75, 'color-mix(in srgb, var(--up) 55%, var(--heat-neutral))'],
    [75, 100, 'var(--up)'],
  ];
  return (
    <svg viewBox="0 0 200 132" width="100%" style={{ maxWidth: 240, display: 'block', margin: '0 auto' }} role="img" aria-label={`センチメント ${Math.round(score)}（${label}）`}>
      {bands.map(([a, b, c]) => (
        <path key={a} d={arc(a + 0.6, b - 0.6)} stroke={c} strokeWidth="14" fill="none" />
      ))}
      <text x="14" y="114" fontSize="8" fill="var(--text-muted)">
        恐怖
      </text>
      <text x="170" y="114" fontSize="8" fill="var(--text-muted)">
        強欲
      </text>
      <g className="gauge-needle" style={{ transform: `rotate(${angle}deg)` }}>
        <line x1="100" y1="100" x2="100" y2="40" stroke="var(--text-primary)" strokeWidth="2.5" strokeLinecap="round" />
      </g>
      <circle cx="100" cy="100" r="6" fill="var(--text-primary)" />
      <text x="100" y="128" textAnchor="middle" fontSize="20" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
        {Math.round(score)}
      </text>
    </svg>
  );
}

export function SentimentPanel(_props: { panel: PanelHandle }) {
  const [s, setS] = useState<MarketSentiment | null>(null);
  const quotes = useMarket((st) => st.quotes);

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      api
        .sentiment()
        .then((r) => {
          if (!cancelled) setS(r);
        })
        .catch(() => undefined);
    void load();
    const t = setInterval(load, 5000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, []);

  const { up, down, flat, gainers, losers } = useMemo(() => {
    let up = 0;
    let down = 0;
    let flat = 0;
    const rows = EQUITIES.map((i) => ({ inst: i, chg: quotes[i.id]?.changePct ?? null })).filter((r) => r.chg != null) as Array<{ inst: (typeof EQUITIES)[number]; chg: number }>;
    for (const r of rows) {
      if (r.chg > 0.05) up++;
      else if (r.chg < -0.05) down++;
      else flat++;
    }
    const sorted = rows.slice().sort((a, b) => b.chg - a.chg);
    return { up, down, flat, gainers: sorted.slice(0, 5), losers: sorted.slice(-5).reverse() };
  }, [quotes]);
  const total = up + down + flat || 1;

  return (
    <div className="panel">
      <div className="panel-body" style={{ padding: 10 }}>
        {s ? (
          <>
            <Gauge score={s.score} label={s.label} />
            <div style={{ textAlign: 'center', fontWeight: 600, marginTop: -2 }}>
              {s.label}
              <SimMark note="VIX などシミュレーションの値から計算しています。実際の相場の指標ではありません" />
            </div>
            <div className="sent-comps">
              {s.components.map((c) => (
                <div key={c.name} className="sent-comp">
                  <span className="muted">{c.name}</span>
                  <span className="sent-track">
                    <span style={{ width: `${c.score}%`, background: c.score >= 55 ? 'var(--up)' : c.score <= 45 ? 'var(--down)' : 'var(--text-muted)' }} />
                  </span>
                  <span className="num">{Math.round(c.score)}</span>
                </div>
              ))}
            </div>
          </>
        ) : (
          <div className="empty">計算中…</div>
        )}

        <h4 className="sec-title" style={{ marginTop: 12 }}>
          騰落（株式 {total} 銘柄）
          <SimMark ids={EQUITY_IDS} />
        </h4>
        <div className="breadth" aria-label={`値上がり ${up}、値下がり ${down}、変わらず ${flat}`}>
          <span style={{ flex: up, background: 'var(--up)' }} />
          <span style={{ flex: flat, background: 'var(--heat-neutral)' }} />
          <span style={{ flex: down, background: 'var(--down)' }} />
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11 }} className="num">
          <span className="up">▲ {up}</span>
          <span className="dim">変わらず {flat}</span>
          <span className="down">▼ {down}</span>
        </div>

        <div className="movers">
          {[
            ['値上がり率', gainers],
            ['値下がり率', losers],
          ].map(([title, list]) => (
            <div key={title as string}>
              <h4 className="sec-title" style={{ marginTop: 12 }}>
                {title as string}
              </h4>
              {(list as typeof gainers).map((r) => (
                <div key={r.inst.id} className="mover" onClick={() => openPanel('chart', { symbol: r.inst.id })}>
                  <span className="num" style={{ fontWeight: 600 }}>
                    {displayTicker(r.inst)}
                  </span>
                  <span className="muted" style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {r.inst.nameJa}
                  </span>
                  <span className={`num ${dirClass(r.chg)}`}>{fmtPct(r.chg)}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
