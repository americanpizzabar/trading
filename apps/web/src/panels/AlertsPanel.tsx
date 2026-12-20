import { useEffect, useState } from 'react';
import { displayTicker, getInstrument, type Alert, type AlertCondition } from '@atlas/shared';
import { api } from '../lib/api';
import { fmtDateTime, fmtPrice, fmtRelative } from '../lib/format';
import { useQuote } from '../state/market';
import { useNotifications } from '../state/notifications';
import { useUi } from '../state/ui';
import { LinkPicker } from '../components/LinkPicker';
import { SymbolPicker } from '../components/SymbolPicker';
import { usePanelConfig, useLinkedSymbol } from '../workspace/controller';
import type { PanelConfig, PanelHandle } from '../workspace/types';

// アラート（仕様書 4.9）

type Kind = AlertCondition['kind'];

export function describeCondition(c: AlertCondition): string {
  const inst = 'instrumentId' in c && c.instrumentId ? getInstrument(c.instrumentId) : undefined;
  const name = inst ? displayTicker(inst) : '';
  switch (c.kind) {
    case 'price':
      return `${name} 価格が ${fmtPrice(c.value, inst?.decimals ?? 2)} ${c.op === 'above' ? '以上' : '以下'}`;
    case 'changePct':
      return `${name} 騰落率が ${c.value}% ${c.op === 'above' ? '以上' : '以下'}`;
    case 'news':
      return `ニュース: ${[name, c.keyword ? `「${c.keyword}」` : '', c.minImpact ? `重要度${c.minImpact}+` : ''].filter(Boolean).join(' ') || 'すべて'}`;
  }
}

export function AlertsPanel({ panel }: { panel: PanelHandle }) {
  const [cfg, update] = usePanelConfig<PanelConfig>(panel, { link: 'red' });
  const { symbol, link, setSymbol, setLink } = useLinkedSymbol(cfg, update, '7203.T');
  const inst = getInstrument(symbol);
  const q = useQuote(symbol);
  const alerts = useNotifications((s) => s.alerts);
  const history = useNotifications((s) => s.history);
  const [kind, setKind] = useState<Kind>('price');
  const [op, setOp] = useState<'above' | 'below'>('above');
  const [value, setValue] = useState('');
  const [keyword, setKeyword] = useState('');
  const [minImpact, setMinImpact] = useState(0);
  const [newsAny, setNewsAny] = useState(false);
  const [repeat, setRepeat] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void useNotifications.getState().loadAlerts();
  }, []);

  // 銘柄が変わったら現在値を初期値にする
  useEffect(() => {
    if (kind === 'price' && q) setValue(String(Number((q.last * (op === 'above' ? 1.01 : 0.99)).toFixed(inst?.decimals ?? 2))));
    if (kind === 'changePct') setValue(op === 'above' ? '3' : '-3');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, kind, op]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    let condition: AlertCondition;
    if (kind === 'news') {
      condition = { kind: 'news', ...(newsAny ? {} : { instrumentId: symbol }), ...(keyword ? { keyword } : {}), ...(minImpact ? { minImpact } : {}) };
    } else {
      const v = Number(value);
      if (!Number.isFinite(v)) {
        setError('数値を入力してください');
        return;
      }
      condition = { kind, instrumentId: symbol, op, value: v };
    }
    setBusy(true);
    try {
      await api.createAlert(condition, { repeat: kind === 'news' ? true : repeat });
      await useNotifications.getState().loadAlerts();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (a: Alert) => {
    await api.deleteAlert(a.id).catch(() => undefined);
    await useNotifications.getState().loadAlerts();
  };

  const fired = history.filter((h) => h.kind === 'alert');

  return (
    <div className="panel">
      <div className="panel-toolbar">
        <LinkPicker value={link} onChange={setLink} />
        <SymbolPicker value={symbol} onChange={setSymbol} />
        <span className="dim num">{q ? `現在値 ${fmtPrice(q.last, inst?.decimals ?? 2)}` : ''}</span>
      </div>
      <div className="panel-body" style={{ padding: 8 }}>
        <form className="alert-form" onSubmit={submit}>
          <div className="seg">
            {(
              [
                ['price', '価格'],
                ['changePct', '騰落率'],
                ['news', 'ニュース'],
              ] as const
            ).map(([k, label]) => (
              <button type="button" key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>
                {label}
              </button>
            ))}
          </div>
          {kind !== 'news' ? (
            <>
              <select className="select" value={op} onChange={(e) => setOp(e.target.value as 'above' | 'below')} aria-label="条件">
                <option value="above">以上になったら</option>
                <option value="below">以下になったら</option>
              </select>
              <input className="input num" style={{ width: 100 }} value={value} onChange={(e) => setValue(e.target.value)} aria-label="しきい値" />
              {kind === 'changePct' && <span className="dim">%</span>}
              <label className="dim" style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                <input type="checkbox" checked={repeat} onChange={(e) => setRepeat(e.target.checked)} /> 繰り返し
              </label>
            </>
          ) : (
            <>
              <label className="dim" style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                <input type="checkbox" checked={newsAny} onChange={(e) => setNewsAny(e.target.checked)} /> 全銘柄
              </label>
              <input className="input" style={{ width: 110 }} placeholder="キーワード" value={keyword} onChange={(e) => setKeyword(e.target.value)} />
              <select className="select" value={minImpact} onChange={(e) => setMinImpact(Number(e.target.value))} aria-label="重要度">
                <option value={0}>重要度: 指定なし</option>
                <option value={50}>50+</option>
                <option value={70}>70+</option>
              </select>
            </>
          )}
          <button className="btn primary" type="submit" disabled={busy}>
            ＋ 設定
          </button>
        </form>
        {error && <div className="down" style={{ fontSize: 11, margin: '4px 0' }}>{error}</div>}

        <h4 className="sec-title" style={{ marginTop: 10 }}>
          設定中のアラート（{alerts.length}）
        </h4>
        {alerts.length === 0 && <div className="dim" style={{ fontSize: 11 }}>まだありません。チャートの「🔔 アラート」からも設定できます。</div>}
        {alerts.map((a) => (
          <div key={a.id} className="alert-item">
            <span className={`badge ${a.status === 'active' ? 'demo' : ''}`}>{a.status === 'active' ? (a.repeat ? '監視中・繰返' : '監視中') : '発火済'}</span>
            <span style={{ flex: 1 }}>{describeCondition(a.condition)}</span>
            {a.triggeredAt && <span className="dim num">{fmtRelative(a.triggeredAt)}</span>}
            <button className="icon-btn" style={{ width: 22, height: 22 }} onClick={() => void remove(a)} aria-label="削除" title="削除">
              ×
            </button>
          </div>
        ))}

        <h4 className="sec-title" style={{ marginTop: 12 }}>
          発火履歴
        </h4>
        {fired.length === 0 && <div className="dim" style={{ fontSize: 11 }}>このセッションではまだ発火していません</div>}
        {fired.slice(0, 30).map((h) => (
          <div key={h.id} className="alert-item" style={{ cursor: h.articleId ? 'pointer' : 'default' }} onClick={() => h.articleId && useUi.getState().openArticle(h.articleId)}>
            <span className="dim num">{fmtDateTime(h.ts)}</span>
            <span style={{ flex: 1 }}>{h.message}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
