import { useEffect, useMemo, useState } from 'react';
import { displayTicker, getInstrument, isMarketOpen, type FinancialYear, type Fundamentals } from '@atlas/shared';
import { api } from '../lib/api';
import { ASSET_CLASS_LABEL, arrow, dirClass, flag, fmtDate, fmtLargeJa, fmtMcapUsdBn, fmtNum, fmtPct, fmtPrice, fmtRelative, fmtSigned, fmtVolume } from '../lib/format';
import { useQuote } from '../state/market';
import { useNews } from '../state/news';
import { useCalendar } from '../state/calendar';
import { useSettings } from '../state/settings';
import { useUi } from '../state/ui';
import { Flash } from '../components/Flash';
import { SourceTag, sourceTitle } from '../components/SourceTag';
import { useRealData, useSource } from '../state/sources';
import { LinkPicker } from '../components/LinkPicker';
import { SymbolPicker } from '../components/SymbolPicker';
import { openPanel, usePanelConfig, useLinkedSymbol } from '../workspace/controller';
import type { PanelConfig, PanelHandle } from '../workspace/types';

// 銘柄詳細（仕様書 4.4）

function FinancialChart({ data, currency }: { data: FinancialYear[]; currency: string }) {
  const [hover, setHover] = useState<number | null>(null);
  if (data.length === 0) return null;
  const W = 560;
  const H = 170;
  const padL = 8;
  const padB = 20;
  const max = Math.max(...data.map((d) => d.revenue)) * 1.08;
  const min = Math.min(0, ...data.map((d) => d.netIncome));
  const range = max - min || 1;
  const y = (v: number) => (H - padB) * (1 - (v - min) / range);
  const slot = (W - padL) / data.length;
  const bw = Math.min(16, slot / 3);
  const unit = currency === 'JPY' ? (v: number) => `${fmtLargeJa(v)}円` : (v: number) => `${fmtNum(v / 1e9, 1)}B ${currency}`;
  const h = hover != null ? data[hover] : data[data.length - 1];
  return (
    <div>
      <div className="fin-legend">
        <span>
          <i style={{ background: 'var(--info)' }} />
          売上高
        </span>
        <span>
          <i style={{ background: 'var(--accent)' }} />
          営業利益
        </span>
        <span>
          <i style={{ background: 'var(--up)', height: 2 }} />
          純利益
        </span>
        {h && (
          <span className="num" style={{ marginLeft: 'auto' }}>
            {h.year}年度: 売上 {unit(h.revenue)} ・ 営業利益 {unit(h.operatingIncome)}（{fmtNum((h.operatingIncome / h.revenue) * 100, 1)}%）
          </span>
        )}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="過去10年の業績推移" onMouseLeave={() => setHover(null)}>
        <line x1={padL} x2={W} y1={y(0)} y2={y(0)} stroke="var(--border-strong)" />
        {data.map((d, i) => {
          const cx = padL + slot * i + slot / 2;
          return (
            <g key={d.year} onMouseEnter={() => setHover(i)} style={{ cursor: 'default' }}>
              <rect x={cx - slot / 2} y={0} width={slot} height={H - padB} fill={hover === i ? 'var(--bg-hover)' : 'transparent'} />
              <rect className="fin-bar" x={cx - bw - 1} y={y(d.revenue)} width={bw} height={Math.max(0, y(0) - y(d.revenue))} fill="var(--info)" rx="1" style={{ animationDelay: `${i * 30}ms` }} />
              <rect
                className="fin-bar"
                x={cx + 1}
                y={Math.min(y(d.operatingIncome), y(0))}
                width={bw}
                height={Math.abs(y(0) - y(d.operatingIncome))}
                fill="var(--accent)"
                rx="1"
                style={{ animationDelay: `${i * 30 + 60}ms` }}
              />
              <text x={cx} y={H - 6} textAnchor="middle" fontSize="10" fill="var(--text-muted)">
                {String(d.year).slice(2)}
              </text>
            </g>
          );
        })}
        <polyline
          points={data.map((d, i) => `${padL + slot * i + slot / 2},${y(d.netIncome)}`).join(' ')}
          fill="none"
          stroke="var(--up)"
          strokeWidth="1.5"
          pointerEvents="none"
        />
      </svg>
    </div>
  );
}

function RangeBar({ low, high, value, label }: { low: number; high: number; value: number | undefined; label: string }) {
  const pct = value == null || high <= low ? 50 : Math.max(0, Math.min(100, ((value - low) / (high - low)) * 100));
  return (
    <div className="range">
      <div className="range-labels">
        <span className="dim">{label}</span>
      </div>
      <div className="range-track">
        <div className="range-dot" style={{ left: `${pct}%` }} />
      </div>
      <div className="range-labels num">
        <span>{fmtNum(low, 2)}</span>
        <span>{fmtNum(high, 2)}</span>
      </div>
    </div>
  );
}

export function DetailPanel({ panel }: { panel: PanelHandle }) {
  const [cfg, update] = usePanelConfig<PanelConfig>(panel, { link: 'red' });
  const { symbol, link, setSymbol, setLink } = useLinkedSymbol(cfg, update, '7203.T');
  const inst = getInstrument(symbol);
  const q = useQuote(symbol);
  const real = useRealData();
  const src = useSource(symbol);
  const [fund, setFund] = useState<Fundamentals | null>(null);
  const articles = useNews((s) => s.articles);
  const earnings = useCalendar((s) => s.earnings);
  const inWatch = useSettings((s) => s.watchlist.includes(symbol));

  useEffect(() => {
    let cancelled = false;
    setFund(null);
    api
      .instrument(symbol)
      .then((r) => {
        if (!cancelled) setFund(r.fundamentals);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [symbol]);

  const news = useMemo(() => articles.filter((a) => a.tickers.includes(symbol)).slice(0, 6), [articles, symbol]);
  const nextEarnings = earnings.find((e) => e.instrumentId === symbol && e.scheduledAt > Date.now());
  if (!inst) return <div className="empty">銘柄が見つかりません</div>;
  const open = isMarketOpen(inst.hours);
  const d = inst.decimals;

  return (
    <div className="panel">
      <div className="panel-toolbar">
        <LinkPicker value={link} onChange={setLink} />
        <SymbolPicker value={symbol} onChange={setSymbol} />
        <span className="spacer" />
        <button className="btn" onClick={() => openPanel('chart', { symbol })}>
          チャート
        </button>
        <button
          className="btn"
          onClick={() => (inWatch ? useSettings.getState().removeFromWatchlist(symbol) : useSettings.getState().addToWatchlist(symbol))}
        >
          {inWatch ? '★ ウォッチ中' : '☆ ウォッチに追加'}
        </button>
      </div>
      <div className="panel-body" style={{ padding: 12 }}>
        <div className="des-head">
          <div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <span style={{ fontSize: 18 }}>{flag(inst.country)}</span>
              <span className="num" style={{ fontSize: 16, fontWeight: 700, color: 'var(--accent)' }}>
                {displayTicker(inst)}
              </span>
              <span className="badge">{ASSET_CLASS_LABEL[inst.assetClass]}</span>
              {inst.sector && <span className="badge">{inst.sector}</span>}
              <span className="badge" style={{ color: open ? 'var(--up)' : 'var(--text-muted)' }}>
                {open ? '● 取引中' : '○ 取引時間外'}
              </span>
            </div>
            <div style={{ fontSize: 15, fontWeight: 600, marginTop: 4 }}>{inst.nameJa}</div>
            <div className="muted" style={{ fontSize: 11 }}>
              {inst.nameEn} ・ {inst.exchange} ・ {inst.currency}
            </div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div className="num" style={{ fontSize: 26, fontWeight: 600 }}>
              <Flash value={q?.last}>{fmtPrice(q?.last, d)}</Flash>
            </div>
            <div className={`num ${dirClass(q?.change)}`} style={{ fontSize: 13 }}>
              {arrow(q?.change)} {fmtSigned(q?.change, d)} ({fmtPct(q?.changePct)})
            </div>
          </div>
        </div>
        {real && (
          <div className="dim" style={{ fontSize: 10.5, marginTop: 6 }}>
            <SourceTag id={symbol} /> {sourceTitle(src, q?.ts)}
            {src.provider === 'coinbase' && '。前日比・始値・高値・安値・出来高は直近 24 時間の値'}
            {inst.assetClass === 'equity' && '。時価総額・PER などの指標と業績はデモ用の参考値'}
          </div>
        )}

        <div className="kv" style={{ marginTop: 12 }}>
          <div>
            <div className="k">始値</div>
            <div className="v">{fmtPrice(q?.open, d)}</div>
          </div>
          <div>
            <div className="k">高値</div>
            <div className="v">{fmtPrice(q?.high, d)}</div>
          </div>
          <div>
            <div className="k">安値</div>
            <div className="v">{fmtPrice(q?.low, d)}</div>
          </div>
          <div>
            <div className="k">前日終値</div>
            <div className="v">{fmtPrice(q?.prevClose, d)}</div>
          </div>
          <div>
            <div className="k">出来高</div>
            <div className="v">{fmtVolume(q?.volume)}</div>
          </div>
          <div>
            <div className="k">売気配 / 買気配</div>
            <div className="v" style={{ fontSize: 12 }}>
              {fmtPrice(q?.bid, d)} / {fmtPrice(q?.ask, d)}
            </div>
          </div>
          {inst.marketCapUsdBn != null && (
            <div>
              <div className="k">時価総額</div>
              <div className="v">{fmtMcapUsdBn(inst.marketCapUsdBn)}</div>
            </div>
          )}
          {fund && (
            <>
              <div>
                <div className="k">PER</div>
                <div className="v">{fund.per != null ? `${fmtNum(fund.per, 1)}倍` : '—'}</div>
              </div>
              <div>
                <div className="k">PBR</div>
                <div className="v">{fund.pbr != null ? `${fmtNum(fund.pbr, 2)}倍` : '—'}</div>
              </div>
              <div>
                <div className="k">配当利回り</div>
                <div className="v">{fund.dividendYield != null ? `${fmtNum(fund.dividendYield, 2)}%` : '—'}</div>
              </div>
              <div>
                <div className="k">ROE</div>
                <div className="v">{fund.roe != null ? `${fmtNum(fund.roe, 1)}%` : '—'}</div>
              </div>
              <div>
                <div className="k">EPS</div>
                <div className="v">{fund.eps != null ? fmtNum(fund.eps, 2) : '—'}</div>
              </div>
            </>
          )}
          {nextEarnings && (
            <div>
              <div className="k">次回決算</div>
              <div className="v" style={{ fontSize: 12 }}>
                {fmtDate(nextEarnings.scheduledAt)} {nextEarnings.fiscalPeriod}
              </div>
            </div>
          )}
        </div>

        {fund && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 12 }}>
            <RangeBar low={q?.low ?? 0} high={q?.high ?? 0} value={q?.last} label="本日のレンジ" />
            <RangeBar low={fund.week52Low} high={fund.week52High} value={q?.last} label="52週レンジ" />
          </div>
        )}

        {fund && fund.financials.length > 0 && (
          <section style={{ marginTop: 14 }}>
            <h4 className="sec-title">業績推移（過去10年・デモデータ）</h4>
            <FinancialChart data={fund.financials} currency={fund.currency} />
          </section>
        )}

        <section style={{ marginTop: 14 }}>
          <h4 className="sec-title">関連ニュース</h4>
          {news.length === 0 && <div className="dim">関連ニュースはまだありません</div>}
          {news.map((a) => (
            <div key={a.id} className="des-news" onClick={() => useUi.getState().openArticle(a.id)}>
              <span className="dim num">{fmtRelative(a.publishedAt)}</span>
              <span className={dirClass(a.sentiment)}>●</span>
              <span>{a.headlineJa ?? a.headline}</span>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
