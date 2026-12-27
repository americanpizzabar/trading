import { useEffect } from 'react';
import { getInstrument, type DataSourcesInfo, type ProviderState, type ProviderStatus } from '@atlas/shared';
import { useBackend } from '../lib/backend';
import { fmtDateTime } from '../lib/format';
import { useSources } from '../state/sources';

const STATE_LABEL: Record<ProviderState, string> = {
  ok: '稼働中',
  degraded: '一部制限',
  starting: '読み込み中',
  error: 'エラー',
  disabled: '無効',
};

function ProviderRow({ p }: { p: ProviderStatus }) {
  const names = p.instruments.slice(0, 12).map((id) => getInstrument(id)?.nameJa ?? id);
  return (
    <li className={`src-row state-${p.state}`}>
      <div className="src-head">
        <b>{p.name}</b>
        <span className={`src-state ${p.state}`}>{STATE_LABEL[p.state]}</span>
        <span className="dim">{p.description}</span>
      </div>
      {p.message && <div className="src-msg">{p.message}</div>}
      {p.instruments.length > 0 && (
        <div className="src-insts dim">
          対象 {p.instruments.length} 銘柄: {names.join('、')}
          {p.instruments.length > names.length ? ' ほか' : ''}
        </div>
      )}
      {p.lastUpdate && <div className="dim num">最終取得 {fmtDateTime(p.lastUpdate)}</div>}
      {p.attribution && <div className="src-attr">{p.attribution}</div>}
      {p.termsUrl && (
        <a className="src-link" href={p.termsUrl} target="_blank" rel="noreferrer noopener">
          利用規約・出典
        </a>
      )}
    </li>
  );
}

/** Vercel が案内用に用意している、プロジェクトを選んで環境変数の画面を開くリンク */
const VERCEL_ENV_PAGE = 'https://vercel.com/d?to=%2F%5Bteam%5D%2F%5Bproject%5D%2Fsettings%2Fenvironment-variables&title=ATLAS+Terminal';

/** この画面の中で動かしているとき（Vercel など）の、実データへの切り替え方 */
function BrowserModeGuide() {
  const { mode, relay, problem } = useBackend();
  if (mode !== 'browser' || relay?.signedIn) return null;
  if (problem === 'absent') {
    return (
      <p className="mode-guide dim">
        価格とニュースは、すべて架空の値（デモ）です。この公開先には、実データを取りに行くサーバーがありません。
      </p>
    );
  }
  if (!relay) {
    return (
      <p className="mode-guide dim">
        価格とニュースは、すべて架空の値（デモ）です。サーバーから応答がないため、間をおいてつなぎ直しています。
      </p>
    );
  }
  if (relay.access === 'password' && !relay.problem) {
    return (
      <p className="mode-guide dim">
        価格とニュースは、すべて架空の値（デモ）です。<a href="/login">ログイン</a>すると、実データに切り替わります。
      </p>
    );
  }
  return (
    <div className="mode-guide">
      <p className="dim" style={{ margin: 0 }}>
        価格とニュースは、すべて架空の値（デモ）です。Bloomberg などのデータは個人利用に限られるため、パスワードを設定して自分専用にすると、実データに切り替わります（無料）。
      </p>
      {relay.problem && <p style={{ margin: '6px 0 0', color: 'var(--flash)' }}>{relay.problem}</p>}
      <ol className="setup-steps">
        <li>
          <a href={VERCEL_ENV_PAGE} target="_blank" rel="noreferrer noopener">
            Vercel の環境変数の画面
          </a>
          を開く（プロジェクトを聞かれたら、このサイトのものを選ぶ）
        </li>
        <li>
          Name に <code>ATLAS_PASSWORD</code>、Value に自分で決めたパスワード（12 文字以上）を入れて、Save を押す
        </li>
        <li>Deployments を開き、いちばん上の行の「…」から Redeploy を押す</li>
        <li>終わったらこのページを読み込み直し、「ログイン」からパスワードを入れる</li>
      </ol>
      <p className="dim" style={{ margin: '6px 0 0' }}>
        これで Bloomberg のニュースと暗号資産の価格が本物になります。為替・金利・主要指数は、無料の{' '}
        <a href="https://fred.stlouisfed.org/docs/api/api_key.html" target="_blank" rel="noreferrer noopener">
          FRED の API キー
        </a>
        を <code>FRED_API_KEY</code> という名前で追加すると本物になります。
      </p>
      <p className="dim" style={{ margin: '6px 0 0' }}>
        設定したのにこの案内が出る場合は、Redeploy がまだか、Name のつづりが違っています。
      </p>
    </div>
  );
}

function summary(info: DataSourcesInfo): string {
  if (info.realData) {
    const sim = ['SIM 表示の銘柄', ...(info.demoNews === false ? [] : ['DEMO 記事']), '経済・決算カレンダー', '財務データ'].join('、');
    return `一部の銘柄${info.demoNews === false ? 'とニュース' : ''}は、外部から取得した実データです。それ以外（${sim}）はシミュレーションです。日次データは公表の遅れがあり、リアルタイムの価格ではありません。`;
  }
  const demo = 'すべての価格・ニュース・カレンダーはシミュレーション（デモ）です。';
  if (info.access === 'public') return `${demo}実データは個人利用に限られるため、誰でも見られるこのサーバーでは使いません。使うには、サーバーに ATLAS_PASSWORD（自分専用のパスワード）と ATLAS_REAL_DATA=on を設定してください。`;
  return `${demo}実データを使うには、サーバーを ATLAS_REAL_DATA=on で起動してください。Bloomberg のニュースと Coinbase の暗号資産は、API キーなしで使えます。`;
}

/** データの出所（実データ / シミュレーション）と、提供元ごとの状態・出典表示 */
export function DataSourcesDialog() {
  const open = useSources((s) => s.dialogOpen);
  const setOpen = useSources((s) => s.setDialogOpen);
  const info = useSources((s) => s.info);
  const load = useSources((s) => s.load);
  const demoInBrowser = useBackend((s) => s.mode === 'browser' && !s.relay?.signedIn);

  useEffect(() => {
    if (!open) return;
    void load();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen, load]);

  if (!open) return null;
  const providers = info?.providers ?? [];
  const real = providers.filter((p) => p.id !== 'sim');
  const sim = providers.find((p) => p.id === 'sim');
  const notes = Object.entries(info?.instruments ?? {}).filter(([, s]) => s.note);
  return (
    <div className="modal-backdrop" onClick={() => setOpen(false)}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="データソース" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 8 }}>
          <b>データソース</b>
          <span style={{ flex: 1 }} />
          <button className="icon-btn" onClick={() => setOpen(false)} aria-label="閉じる">
            ✕
          </button>
        </div>
        {!info ? (
          <div className="empty">サーバーからデータソースの情報を取得できません</div>
        ) : (
          <>
            {demoInBrowser ? (
              <BrowserModeGuide />
            ) : (
              <p className="dim" style={{ marginTop: 0, lineHeight: 1.7 }}>
                {summary(info)}
              </p>
            )}
            <ul className="src-list">
              {real.map((p) => (
                <ProviderRow key={p.id} p={p} />
              ))}
              {sim && (
                <li className="src-row">
                  <div className="src-head">
                    <b>{sim.name}</b>
                    <span className="src-state sim">DEMO</span>
                    <span className="dim">
                      {sim.instruments.length} 銘柄{info.demoNews === false ? '' : '・ニュース'}・カレンダー・財務データ
                    </span>
                  </div>
                </li>
              )}
            </ul>
            {notes.length > 0 && (
              <div className="src-attr" style={{ marginTop: 8 }}>
                {notes.map(([id, s]) => (
                  <div key={id}>
                    {getInstrument(id)?.nameJa ?? id}: {s.note}
                  </div>
                ))}
              </div>
            )}
            <p className="dim" style={{ fontSize: 10.5, marginBottom: 0 }}>
              表示内容は情報提供のみを目的としており、投資勧誘や助言ではありません。
            </p>
          </>
        )}
      </div>
    </div>
  );
}
