import { fmtTime } from '../lib/format';
import { useNotifications } from '../state/notifications';
import { useUi } from '../state/ui';
import { openPanel } from '../workspace/controller';

export function Toasts() {
  const toasts = useNotifications((s) => s.toasts);
  const dismiss = useNotifications((s) => s.dismiss);
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          className="toast"
          style={{ borderLeftColor: t.kind === 'flash' || t.kind === 'error' ? 'var(--flash)' : t.kind === 'info' ? 'var(--info)' : 'var(--accent)' }}
          onClick={() => {
            if (t.articleId) useUi.getState().openArticle(t.articleId);
            else if (t.instrumentId) openPanel('chart', { symbol: t.instrumentId });
            dismiss(t.id);
          }}
        >
          <div className="t-title">
            {t.title} <span className="dim num">{fmtTime(t.ts)}</span>
          </div>
          <div>{t.message}</div>
        </div>
      ))}
    </div>
  );
}

export function NotificationCenter() {
  const open = useUi((s) => s.notificationsOpen);
  const setOpen = useUi((s) => s.setNotificationsOpen);
  const history = useNotifications((s) => s.history);
  if (!open) return null;
  return (
    <div className="modal-backdrop" onClick={() => setOpen(false)} style={{ justifyContent: 'flex-end', paddingTop: 50 }}>
      <div className="modal" style={{ width: 380 }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="通知センター">
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 6 }}>
          <b>通知</b>
          <span className="spacer" style={{ flex: 1 }} />
          <button className="icon-btn" onClick={() => setOpen(false)} aria-label="閉じる">
            ✕
          </button>
        </div>
        {history.length === 0 && <div className="dim">通知はまだありません</div>}
        {history.map((h) => (
          <div
            key={h.id}
            className="alert-item"
            style={{ cursor: 'pointer', alignItems: 'flex-start' }}
            onClick={() => {
              if (h.articleId) useUi.getState().openArticle(h.articleId);
              else if (h.instrumentId) openPanel('chart', { symbol: h.instrumentId });
              setOpen(false);
            }}
          >
            <span className="dim num">{fmtTime(h.ts)}</span>
            <span style={{ flex: 1 }}>
              <span style={{ color: h.kind === 'flash' ? 'var(--flash)' : 'var(--accent)', fontSize: 10.5 }}>{h.title}</span>
              <br />
              {h.message}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
