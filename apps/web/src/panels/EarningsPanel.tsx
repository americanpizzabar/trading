import { useMemo } from 'react';
import { displayTicker, getInstrument } from '@atlas/shared';
import { dirClass, flag, fmtCountdown, fmtDate, fmtHm, fmtLargeJa, fmtNum, fmtPct } from '../lib/format';
import { useNow } from '../lib/hooks';
import { useCalendar } from '../state/calendar';
import { SimMark } from '../components/SourceTag';
import { openPanel, usePanelConfig } from '../workspace/controller';
import type { PanelConfig, PanelHandle } from '../workspace/types';

// 決算カレンダー（仕様書 4.1.4）

interface EarnConfig extends PanelConfig {
  region: 'ALL' | 'JP' | 'US';
  view: 'upcoming' | 'recent';
}

const fmtRevenue = (v: number | null, currency: string) => (v == null ? '—' : currency === 'JPY' ? `${fmtLargeJa(v)}` : `${fmtNum(v / 1e9, 1)}B`);

export function EarningsPanel({ panel }: { panel: PanelHandle }) {
  const [cfg, update] = usePanelConfig<EarnConfig>(panel, { region: 'ALL', view: 'upcoming' });
  const events = useCalendar((s) => s.earnings);
  const released = useCalendar((s) => s.released);
  const now = useNow(1000);

  const list = useMemo(() => {
    const filtered = events.filter((e) => {
      const inst = getInstrument(e.instrumentId);
      if (!inst) return false;
      if (cfg.region !== 'ALL' && inst.region !== cfg.region) return false;
      return cfg.view === 'upcoming' ? e.epsActual == null : e.epsActual != null;
    });
    return cfg.view === 'upcoming' ? filtered : filtered.slice().reverse();
  }, [events, cfg.region, cfg.view]);

  return (
    <div className="panel">
      <div className="panel-toolbar">
        <div className="seg">
          {(
            [
              ['upcoming', '発表予定'],
              ['recent', '発表済み'],
            ] as const
          ).map(([v, label]) => (
            <button key={v} className={cfg.view === v ? 'on' : ''} onClick={() => update({ view: v })}>
              {label}
            </button>
          ))}
        </div>
        <div className="seg">
          {(['ALL', 'JP', 'US'] as const).map((r) => (
            <button key={r} className={cfg.region === r ? 'on' : ''} onClick={() => update({ region: r })}>
              {r === 'ALL' ? '全て' : r === 'JP' ? '日本' : '米国'}
            </button>
          ))}
        </div>
        <SimMark note="決算の日程・予想・実績はシミュレーションです。実際の発表とは異なります" />
      </div>
      <div className="panel-body">
        <table className="grid">
          <thead>
            <tr>
              <th>日時</th>
              <th style={{ textAlign: 'left' }}>銘柄</th>
              <th>期</th>
              <th className="cq-500">EPS予想</th>
              <th>EPS実績</th>
              <th>サプライズ</th>
              <th className="cq-720">売上予想</th>
              <th className="cq-600">売上実績</th>
            </tr>
          </thead>
          <tbody>
            {list.slice(0, 200).map((e) => {
              const inst = getInstrument(e.instrumentId);
              if (!inst) return null;
              const until = e.scheduledAt - now;
              const just = released[e.id] != null && now - (released[e.id] as number) < 4000;
              return (
                <tr key={e.id} className={`row ${just ? 'just-released' : ''}`} onClick={() => openPanel('detail', { symbol: inst.id })}>
                  <td className="num">
                    {fmtDate(e.scheduledAt)} {fmtHm(e.scheduledAt)}
                    {until > 0 && until < 6 * 3600_000 && (
                      <div className="countdown" style={{ color: until < 10 * 60_000 ? 'var(--accent)' : undefined }}>
                        {fmtCountdown(until)}
                      </div>
                    )}
                  </td>
                  <td style={{ textAlign: 'left' }}>
                    <div className="sym">
                      <span className="code">
                        {flag(inst.country)} {displayTicker(inst)}
                      </span>
                      <span className="nm">{inst.nameJa}</span>
                    </div>
                  </td>
                  <td className="muted">{e.fiscalPeriod}</td>
                  <td className="num muted cq-500">{fmtNum(e.epsEstimate, 2)}</td>
                  <td className="num" style={{ fontWeight: 600 }}>
                    {e.epsActual != null ? <span className={just ? 'released' : ''} style={{ display: 'inline-block' }}>{fmtNum(e.epsActual, 2)}</span> : '—'}
                  </td>
                  <td className={`num ${dirClass(e.surprisePct)}`}>
                    {e.surprisePct != null ? (
                      <span className={`chg-pill ${dirClass(e.surprisePct)}`} style={{ minWidth: 0 }}>
                        {e.surprisePct >= 0 ? '予想超え ' : '予想未達 '}
                        {fmtPct(e.surprisePct, 1)}
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="num muted cq-720">{fmtRevenue(e.revenueEstimate, inst.currency)}</td>
                  <td className="num cq-600">{fmtRevenue(e.revenueActual, inst.currency)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {list.length === 0 && <div className="empty">該当する決算はありません</div>}
      </div>
    </div>
  );
}
