import { Fragment, useEffect, useMemo, useRef } from 'react';
import { dirClass, flag, fmtCountdown, fmtDate, fmtHm, fmtNum, jstDayKey } from '../lib/format';
import { useNow } from '../lib/hooks';
import { useCalendar } from '../state/calendar';
import { SimMark } from '../components/SourceTag';
import { Stars } from '../components/Stars';
import { usePanelConfig } from '../workspace/controller';
import type { PanelConfig, PanelHandle } from '../workspace/types';

// 経済指標カレンダー（仕様書 4.1.4）

interface EcoConfig extends PanelConfig {
  country: string;
  minImportance: number;
}
const COUNTRIES: Array<[string, string]> = [
  ['ALL', '全て'],
  ['US', '🇺🇸 米国'],
  ['JP', '🇯🇵 日本'],
  ['EU', '🇪🇺 欧州'],
  ['CN', '🇨🇳 中国'],
  ['GB', '🇬🇧 英国'],
];

const fmtVal = (v: number | null, unit: string) => (v == null ? '—' : `${fmtNum(v, 2)}${unit}`);

export function EconomicPanel({ panel }: { panel: PanelHandle }) {
  const [cfg, update] = usePanelConfig<EcoConfig>(panel, { country: 'ALL', minImportance: 1 });
  const events = useCalendar((s) => s.economic);
  const released = useCalendar((s) => s.released);
  const loaded = useCalendar((s) => s.loaded);
  const now = useNow(1000);
  const nowRowRef = useRef<HTMLTableRowElement>(null);
  const scrolled = useRef(false);

  const list = useMemo(
    () => events.filter((e) => (cfg.country === 'ALL' || e.country === cfg.country) && e.importance >= cfg.minImportance),
    [events, cfg.country, cfg.minImportance],
  );
  const firstUpcoming = list.findIndex((e) => e.scheduledAt > now);

  useEffect(() => {
    if (!scrolled.current && loaded && nowRowRef.current) {
      nowRowRef.current.scrollIntoView({ block: 'center' });
      scrolled.current = true;
    }
  }, [loaded, list.length]);

  let lastDay = '';
  return (
    <div className="panel">
      <div className="panel-toolbar">
        <div className="seg">
          {COUNTRIES.map(([c, label]) => (
            <button key={c} className={cfg.country === c ? 'on' : ''} onClick={() => update({ country: c })}>
              {label}
            </button>
          ))}
        </div>
        <select className="select" value={cfg.minImportance} onChange={(e) => update({ minImportance: Number(e.target.value) })} aria-label="重要度">
          <option value={1}>★ 以上</option>
          <option value={2}>★★ 以上</option>
          <option value={3}>★★★ のみ</option>
        </select>
        <SimMark note="経済指標の日程・予想・結果はシミュレーションです。実際の発表とは異なります" />
        <span className="spacer" />
        <button className="btn" onClick={() => nowRowRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })}>
          現在へ
        </button>
      </div>
      <div className="panel-body">
        <table className="grid">
          <thead>
            <tr>
              <th>時刻</th>
              <th style={{ textAlign: 'left' }}>指標</th>
              <th>重要度</th>
              <th>予想</th>
              <th className="cq-500">前回</th>
              <th>結果</th>
            </tr>
          </thead>
          <tbody>
            {list.map((e, idx) => {
              const day = jstDayKey(e.scheduledAt);
              const header = day !== lastDay;
              lastDay = day;
              const until = e.scheduledAt - now;
              const just = released[e.id] != null && now - (released[e.id] as number) < 4000;
              const surprise = e.actual != null && e.forecast != null ? e.actual - e.forecast : null;
              return (
                <Fragment key={e.id}>
                  {header && (
                    <tr>
                      <td colSpan={6} className="cal-day">
                        {fmtDate(e.scheduledAt)}
                      </td>
                    </tr>
                  )}
                  {idx === firstUpcoming && (
                    <tr ref={nowRowRef}>
                      <td colSpan={6} style={{ padding: 0 }}>
                        <div className="now-line">
                          <span>現在 {fmtHm(now)}</span>
                        </div>
                      </td>
                    </tr>
                  )}
                  <tr className={just ? 'just-released' : ''} style={{ opacity: e.actual == null && until < 0 ? 0.6 : 1 }}>
                    <td className="num">
                      {fmtHm(e.scheduledAt)}
                      {until > 0 && until < 3 * 3600_000 && (
                        <div className="countdown" style={{ color: until < 10 * 60_000 ? 'var(--accent)' : undefined }}>
                          {fmtCountdown(until)}
                        </div>
                      )}
                    </td>
                    <td style={{ textAlign: 'left', whiteSpace: 'normal', minWidth: 110 }}>
                      {flag(e.country)} {e.name}
                    </td>
                    <td>
                      <Stars n={e.importance} />
                    </td>
                    <td className="num muted">{fmtVal(e.forecast, e.unit)}</td>
                    <td className="num muted cq-500">{fmtVal(e.previous, e.unit)}</td>
                    <td className={`num ${dirClass(surprise)}`} style={{ fontWeight: 600 }}>
                      {e.actual != null ? <span className={just ? 'released' : ''} style={{ display: 'inline-block' }}>{fmtVal(e.actual, e.unit)}</span> : until <= 0 ? '集計中' : ''}
                    </td>
                  </tr>
                </Fragment>
              );
            })}
          </tbody>
        </table>
        {loaded && list.length === 0 && <div className="empty">該当する指標はありません</div>}
      </div>
    </div>
  );
}
