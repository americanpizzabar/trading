import { useEffect } from 'react';
import { useBackend } from './lib/backend';
import { fmtTime } from './lib/format';
import { useMarket } from './state/market';
import { useNotifications } from './state/notifications';
import { applySettingsToDocument, useSettings } from './state/settings';
import { useUi } from './state/ui';
import { useDemoNews, useRealData, useSources } from './state/sources';
import { ArticleModal } from './components/ArticleModal';
import { DataSourcesDialog } from './components/DataSourcesDialog';
import { Clocks } from './components/Clocks';
import { CommandBar } from './components/CommandBar';
import { ModeNotice } from './components/ModeNotice';
import { NotificationCenter, Toasts } from './components/Toasts';
import { TickerTape } from './components/TickerTape';
import { SettingsContent } from './panels/SettingsPanel';
import { MobileShell } from './workspace/MobileShell';
import { Workspace } from './workspace/Workspace';
import { openPanel, useIsMobile } from './workspace/controller';

function Logo() {
  return (
    <div className="logo" aria-label="ATLAS Terminal">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 2 22 12 12 22 2 12Z" fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="M12 7 17 12 12 17 7 12Z" fill="currentColor" />
      </svg>
      <span>ATLAS</span>
    </div>
  );
}

/** データの出所を示すバッジ（クリックでデータソース画面） */
function DataBadge() {
  const info = useSources((s) => s.info);
  const open = () => useSources.getState().setDialogOpen(true);
  if (!info?.realData) {
    return (
      <button className="badge demo badge-btn" onClick={open} title="価格・ニュースはシミュレーションです（クリックで詳細）">
        DEMO
      </button>
    );
  }
  const live = info.providers.filter((p) => p.id !== 'sim' && (p.state === 'ok' || p.state === 'degraded'));
  const errors = info.providers.some((p) => p.state === 'error');
  const n = Object.keys(info.instruments).length;
  return (
    <button
      className={`badge badge-btn ${errors ? 'warn' : 'live'}`}
      onClick={open}
      title={`実データ: ${live.map((p) => p.name).join('・') || (errors ? '取得できていません' : '読み込み中')}（価格は ${n} 銘柄）。その他はシミュレーション。クリックで詳細`}
    >
      実データ<span className="hide-sm">＋DEMO</span>
    </button>
  );
}

function Header() {
  const status = useMarket((s) => s.status);
  const latency = useMarket((s) => s.latencyMs);
  const unread = useNotifications((s) => s.unread);
  const inBrowser = useBackend((s) => s.mode === 'browser');
  const statusLabel = inBrowser && status === 'open' ? 'この画面の中で計算しています' : status === 'open' ? `接続中${latency != null ? `（${latency}ms）` : ''}` : status === 'connecting' ? '接続しています…' : '切断';
  return (
    <header className="header">
      <Logo />
      <DataBadge />
      <CommandBar />
      <Clocks />
      <span className={`conn ${status}`} title={statusLabel} aria-label={statusLabel} role="status" />
      <button
        className="icon-btn"
        onClick={() => {
          useUi.getState().setNotificationsOpen(true);
          useNotifications.getState().markRead();
        }}
        aria-label={`通知（未読 ${unread} 件）`}
        title="通知"
      >
        🔔{unread > 0 && <span className="count">{unread > 99 ? '99+' : unread}</span>}
      </button>
      <button className="icon-btn" onClick={() => openPanel('help')} aria-label="ヘルプ" title="ヘルプ・コマンド一覧">
        ?
      </button>
      <button className="icon-btn" onClick={() => useUi.getState().setSettingsOpen(true)} aria-label="設定" title="設定">
        ⚙
      </button>
    </header>
  );
}

function StatusBar() {
  const status = useMarket((s) => s.status);
  const llm = useMarket((s) => s.llm);
  const lastTick = useMarket((s) => s.lastTickAt);
  const real = useRealData();
  const demoNews = useDemoNews();
  const inBrowser = useBackend((s) => s.mode === 'browser');
  return (
    <footer className="statusbar">
      {real ? (
        <>
          <span className="warn hide-sm">一部のみ実データ（LIVE・終値表示の銘柄{demoNews ? '' : 'とニュース'}）。SIM 表示の値{demoNews ? '・DEMO 記事' : ''}はシミュレーションです。</span>
          <span className="warn show-sm">一部のみ実データ・他はシミュレーション</span>
        </>
      ) : (
        <>
          <span className="warn hide-sm">デモモード: 価格・ニュースはシミュレーションです。投資判断には使用しないでください。</span>
          <span className="warn show-sm">デモ（シミュレーション）・投資判断には使用不可</span>
        </>
      )}
      <span className="hide-sm">AI: {llm ? 'Claude 接続' : inBrowser ? '簡易モード' : '簡易モード（API キー未設定）'}</span>
      <span className="hide-sm">配信: {status === 'open' ? 'リアルタイム' : status === 'connecting' ? '再接続中' : '停止'}</span>
      {lastTick > 0 && <span className="hide-sm num">最終更新 {fmtTime(lastTick)}</span>}
      <span style={{ marginLeft: 'auto' }}>ATLAS Terminal v0.3</span>
    </footer>
  );
}

function SettingsDialog() {
  const open = useUi((s) => s.settingsOpen);
  const setOpen = useUi((s) => s.setSettingsOpen);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);
  if (!open) return null;
  return (
    <div className="modal-backdrop" onClick={() => setOpen(false)}>
      <div className="modal" style={{ padding: 0 }} role="dialog" aria-modal="true" aria-label="設定" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', padding: '10px 12px', borderBottom: '1px solid var(--border)' }}>
          <b>設定</b>
          <span style={{ flex: 1 }} />
          <button className="icon-btn" onClick={() => setOpen(false)} aria-label="閉じる">
            ✕
          </button>
        </div>
        <SettingsContent />
      </div>
    </div>
  );
}

export function App() {
  const theme = useSettings((s) => s.theme);
  const scheme = useSettings((s) => s.scheme);
  const motion = useSettings((s) => s.motion);
  const fontSize = useSettings((s) => s.fontSize);
  const mobile = useIsMobile();
  // 接続先が変わったら、部品を作り直して新しい値を読み込む
  const generation = useBackend((s) => s.generation);

  useEffect(() => {
    applySettingsToDocument(useSettings.getState());
  }, [theme, scheme, motion, fontSize]);

  return (
    <div className="app">
      <Header />
      <TickerTape />
      <ModeNotice />
      {mobile ? <MobileShell key={generation} /> : <Workspace key={generation} />}
      <StatusBar />
      <Toasts />
      <ArticleModal />
      <NotificationCenter />
      <SettingsDialog />
      <DataSourcesDialog />
    </div>
  );
}
