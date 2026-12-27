import { useState, type ReactNode } from 'react';
import { useBackend } from '../lib/backend';
import { loadJson, saveJson } from '../lib/user';
import { useSources } from '../state/sources';

// いま表示しているのがデモ（架空の値）であることと、実データに切り替える方法を、画面の上部で知らせる

const KEY = 'atlas.notice.v1';

interface Notice {
  /** 閉じたことを覚えておくための名前 */
  id: string;
  text: string;
  action?: ReactNode;
  /** 直す必要のある問題（閉じられない） */
  urgent?: boolean;
}

const openSources = () => useSources.getState().setDialogOpen(true);
const loginLink = (
  <a className="btn btn-sm" href="/login">
    ログイン
  </a>
);
const sourcesButton = (label: string) => (
  <button className="btn btn-sm" onClick={openSources}>
    {label}
  </button>
);

function useNotice(): Notice | null {
  const { mode, relay, problem } = useBackend();
  if (mode !== 'browser') return null;
  switch (problem) {
    case 'broken':
      return {
        id: 'broken',
        urgent: true,
        text: '画面が古くなっています。読み込み直してください。',
        action: (
          <button className="btn btn-sm" onClick={() => location.reload()}>
            再読み込み
          </button>
        ),
      };
    case 'signed-out':
      return { id: 'signed-out', urgent: true, text: 'ログインの期限が切れたため、新しいニュースと価格を取得できません。', action: loginLink };
    case 'unreachable':
      return { id: 'unreachable', urgent: true, text: 'サーバーから応答がないため、デモ（架空の値）を表示しています。自動でつなぎ直します。' };
    case 'absent':
      return { id: 'absent', text: 'いまはデモ（架空の値）です。この公開先には、実データを取りに行くサーバーがありません。', action: sourcesButton('くわしく') };
    default:
  }
  if (!relay || relay.signedIn) return null;
  if (relay.problem) return { id: 'problem', urgent: true, text: `サーバーの設定に誤りがあります: ${relay.problem}`, action: sourcesButton('設定のしかた') };
  if (relay.access === 'password') return { id: 'login', text: 'いまはデモ（架空の値）です。ログインすると、Bloomberg のニュースと実際の価格に切り替わります。', action: loginLink };
  return { id: 'setup', text: 'いまはデモ（架空の値）です。パスワードを設定すると、Bloomberg のニュースと実際の価格を表示できます。', action: sourcesButton('設定のしかた') };
}

export function ModeNotice() {
  const notice = useNotice();
  const [closed, setClosed] = useState<string[]>(() => loadJson<string[]>(KEY, []));
  if (!notice || (!notice.urgent && closed.includes(notice.id))) return <div />;
  const close = () => {
    const next = [...closed, notice.id];
    setClosed(next);
    saveJson(KEY, next);
  };
  return (
    <div className={`mode-notice ${notice.urgent ? 'urgent' : ''}`} role="status">
      <span className="mode-text">{notice.text}</span>
      {notice.action}
      {!notice.urgent && (
        <button className="icon-btn" onClick={close} aria-label="このお知らせを閉じる" title="閉じる（あとから左上の DEMO でも確認できます）">
          ✕
        </button>
      )}
    </div>
  );
}
