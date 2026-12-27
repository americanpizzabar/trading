import { useEffect, useMemo, useRef, useState } from 'react';
import { geoGraticule10, geoNaturalEarth1, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import type { Feature, FeatureCollection, Geometry } from 'geojson';
import type { GeometryCollection, Topology } from 'topojson-specification';
import { INSTRUMENTS, isMarketOpen, type Instrument } from '@atlas/shared';
import { heatColor } from '../lib/color';
import { dirClass, fmtPct, fmtPrice } from '../lib/format';
import { useSize } from '../lib/hooks';
import { useMarket } from '../state/market';
import { SimMark, SourceTag } from '../components/SourceTag';
import { openPanel } from '../workspace/controller';
import type { PanelHandle } from '../workspace/types';

// 世界市場マップ（仕様書 4.5）

const SHORT: Record<string, string> = {
  NKY: '日経平均',
  TPX: 'TOPIX',
  SPX: 'S&P500',
  NDX: 'NASDAQ100',
  DJI: 'ダウ平均',
  TSX: 'S&P/TSX',
  IBOV: 'ボベスパ',
  UKX: 'FTSE100',
  DAX: 'DAX',
  CAC: 'CAC40',
  SHCOMP: '上海総合',
  HSI: 'ハンセン',
  KOSPI: 'KOSPI',
  TWSE: '台湾加権',
  SENSEX: 'SENSEX',
  AS51: 'ASX200',
};
const LEFT = new Set(['UKX', 'CAC', 'KOSPI', 'SHCOMP', 'HSI', 'TSX', 'SPX', 'NDX', 'DJI', 'SENSEX']);
const NUDGE: Record<string, number> = { UKX: -9, CAC: 9, KOSPI: -12, SHCOMP: 2, HSI: 14, TWSE: 6, DAX: -4, TSX: -30, SPX: 4, NDX: 4, DJI: 4 };

const INDICES = INSTRUMENTS.filter((i): i is Instrument & { geo: NonNullable<Instrument['geo']> } => i.assetClass === 'index' && !!i.geo);

const INDEX_IDS = INDICES.map((i) => i.id);

const REGION_GROUPS: Array<[string, (i: Instrument) => boolean]> = [
  ['アジア・太平洋', (i) => ['JP', 'CN', 'HK', 'KR', 'TW', 'IN', 'AU'].includes(i.country)],
  ['欧州', (i) => ['GB', 'DE', 'FR'].includes(i.country)],
  ['米州', (i) => ['US', 'CA', 'BR'].includes(i.country)],
];

export function WorldPanel(_props: { panel: PanelHandle }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const { width, height } = useSize(boxRef);
  const [countries, setCountries] = useState<FeatureCollection<Geometry, { name: string }> | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const quotes = useMarket((s) => s.quotes);

  useEffect(() => {
    let cancelled = false;
    import('world-atlas/countries-110m.json').then((m) => {
      if (cancelled) return;
      const topo = (m.default ?? m) as unknown as Topology<{ countries: GeometryCollection<{ name: string }> }>;
      setCountries(feature(topo, topo.objects.countries) as FeatureCollection<Geometry, { name: string }>);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const mapH = Math.max(0, height - 30);
  const geo = useMemo(() => {
    if (!countries || width < 50 || mapH < 50) return null;
    const projection = geoNaturalEarth1().fitExtent(
      [
        [6, 6],
        [width - 6, mapH - 6],
      ],
      { type: 'Sphere' },
    );
    const path = geoPath(projection);
    return {
      sphere: path({ type: 'Sphere' }) ?? '',
      graticule: path(geoGraticule10()) ?? '',
      countries: countries.features
        .filter((f: Feature<Geometry, { name: string }>) => f.properties.name !== 'Antarctica')
        .map((f) => ({ id: String(f.id ?? ''), name: f.properties.name, d: path(f) ?? '' })),
      points: Object.fromEntries(INDICES.map((i) => [i.id, projection([i.geo.lon, i.geo.lat]) ?? [0, 0]])) as Record<string, [number, number]>,
    };
  }, [countries, width, mapH]);

  // 国別の色（複数指数がある国は先頭の指数）
  const byCountry = new Map<string, Instrument>();
  for (const i of INDICES) if (!byCountry.has(i.geo.isoNumeric)) byCountry.set(i.geo.isoNumeric, i);

  // 同一地点の指数ラベルを縦に積む
  const stacks = new Map<string, string[]>();
  for (const i of INDICES) {
    const key = `${i.geo.lat.toFixed(0)},${i.geo.lon.toFixed(0)}`;
    stacks.set(key, [...(stacks.get(key) ?? []), i.id]);
  }
  const stackOffset = (i: Instrument & { geo: NonNullable<Instrument['geo']> }) => {
    const list = stacks.get(`${i.geo.lat.toFixed(0)},${i.geo.lon.toFixed(0)}`) ?? [i.id];
    const k = list.indexOf(i.id);
    return (k - (list.length - 1) / 2) * 15 + (NUDGE[i.id] ?? 0);
  };
  const now = new Date();
  const hovered = hover ? INDICES.find((i) => i.id === hover) : undefined;

  return (
    <div className="panel">
      <div className="panel-body world" ref={boxRef} style={{ overflow: 'hidden' }}>
        {geo ? (
          <svg width={width} height={mapH} role="img" aria-label="世界の株価指数マップ">
            <path d={geo.sphere} fill="var(--bg-base)" stroke="var(--border)" />
            <path d={geo.graticule} fill="none" stroke="var(--border)" strokeWidth="0.4" opacity="0.6" />
            {geo.countries.map((c) => {
              const inst = byCountry.get(c.id);
              const q = inst ? quotes[inst.id] : undefined;
              return (
                <path
                  key={c.id + c.name}
                  className="country"
                  d={c.d}
                  fill={inst ? heatColor(q?.changePct, 2) : 'var(--bg-elev)'}
                  opacity={inst ? 0.95 : 1}
                  onMouseEnter={() => inst && setHover(inst.id)}
                  onMouseLeave={() => setHover(null)}
                  onClick={() => inst && openPanel('chart', { symbol: inst.id })}
                  style={{ cursor: inst ? 'pointer' : 'default' }}
                >
                  <title>{c.name}</title>
                </path>
              );
            })}
            {INDICES.map((i) => {
              const p = geo.points[i.id];
              if (!p) return null;
              const [x, y] = p;
              const q = quotes[i.id];
              const open = isMarketOpen(i.hours, now);
              const left = LEFT.has(i.id);
              const dy = stackOffset(i);
              const label = `${SHORT[i.id] ?? i.symbol} ${fmtPct(q?.changePct)}`;
              const tw = label.length * 6.2 + 8;
              const lx = left ? x - 8 - tw : x + 8;
              return (
                <g key={i.id} className="marker" onClick={() => openPanel('chart', { symbol: i.id })} onMouseEnter={() => setHover(i.id)} onMouseLeave={() => setHover(null)}>
                  {open && <circle className="pulse" cx={x} cy={y} r={3.5} fill="var(--accent)" />}
                  <circle cx={x} cy={y} r={3} fill={open ? 'var(--accent)' : 'var(--text-muted)'} stroke="var(--bg-panel)" strokeWidth="1" />
                  <line x1={x} y1={y} x2={left ? lx + tw : lx} y2={y + dy} stroke="var(--border-strong)" strokeWidth="0.6" />
                  <rect x={lx} y={y + dy - 7} width={tw} height={14} rx={2} fill="var(--bg-panel)" opacity={hover === i.id ? 1 : 0.85} stroke={hover === i.id ? 'var(--accent)' : 'var(--border)'} />
                  <text x={lx + 4} y={y + dy + 3.5} fontSize="10" fill="var(--text-primary)" fontFamily="var(--font-ui)">
                    {SHORT[i.id] ?? i.symbol}{' '}
                    <tspan fill={q && q.changePct < 0 ? 'var(--down)' : 'var(--up)'} fontFamily="var(--font-mono)">
                      {fmtPct(q?.changePct)}
                    </tspan>
                  </text>
                </g>
              );
            })}
          </svg>
        ) : (
          <div className="empty">地図を読み込み中…</div>
        )}
        {hovered && (
          <div className="world-tip">
            <div style={{ fontWeight: 600 }}>
              {hovered.nameJa}
              <SourceTag id={hovered.id} />
            </div>
            <div className="num">
              {fmtPrice(quotes[hovered.id]?.last, hovered.decimals)} <span className={dirClass(quotes[hovered.id]?.changePct)}>{fmtPct(quotes[hovered.id]?.changePct)}</span>
            </div>
            <div className="dim">{isMarketOpen(hovered.hours, now) ? '● 取引中' : '○ 取引時間外'}・クリックでチャート</div>
          </div>
        )}
        <div className="world-strip">
          <SimMark ids={INDEX_IDS} />
          {REGION_GROUPS.map(([name, pred]) => {
            const list = INDICES.filter(pred);
            const vals = list.map((i) => quotes[i.id]?.changePct).filter((v): v is number => v != null);
            const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
            const openCount = list.filter((i) => isMarketOpen(i.hours, now)).length;
            return (
              <span key={name}>
                {name} <b className={`num ${dirClass(avg)}`}>{fmtPct(avg)}</b> <span className="dim">取引中 {openCount}/{list.length}</span>
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}
