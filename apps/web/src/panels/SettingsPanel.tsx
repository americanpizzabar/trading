import { useSettings, type ColorScheme, type MotionPref } from '../state/settings';
import { useSources } from '../state/sources';
import { resetLayout } from '../workspace/controller';
import type { PanelHandle } from '../workspace/types';

// 設定（仕様書 6.5・4.12）

export function SettingsContent() {
  const s = useSettings();
  const access = useSources((st) => st.info?.access);
  const requestNotify = async (on: boolean) => {
    if (on && 'Notification' in window && Notification.permission === 'default') {
      const p = await Notification.requestPermission();
      s.update({ desktopNotify: p === 'granted' });
      return;
    }
    s.update({ desktopNotify: on && 'Notification' in window && Notification.permission === 'granted' });
  };
  return (
    <div>
      <div className="settings-row">
        <div>
          <div>テーマ</div>
          <div className="dim" style={{ fontSize: 11 }}>
            長時間の監視にはダークを推奨
          </div>
        </div>
        <div className="seg">
          {(['dark', 'light'] as const).map((t) => (
            <button key={t} className={s.theme === t ? 'on' : ''} onClick={() => s.update({ theme: t })}>
              {t === 'dark' ? 'ダーク' : 'ライト'}
            </button>
          ))}
        </div>
      </div>
      <div className="settings-row">
        <div>
          <div>上昇・下落の配色</div>
          <div className="dim" style={{ fontSize: 11 }}>
            <span className="up">▲ 上昇</span> / <span className="down">▼ 下落</span>
          </div>
        </div>
        <div className="seg">
          {(
            [
              ['western', '緑↑ 赤↓'],
              ['asian', '赤↑ 緑↓'],
              ['cvd', '色覚対応（青/橙）'],
            ] as Array<[ColorScheme, string]>
          ).map(([v, label]) => (
            <button key={v} className={s.scheme === v ? 'on' : ''} onClick={() => s.update({ scheme: v })}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="settings-row">
        <div>
          <div>アニメーション</div>
          <div className="dim" style={{ fontSize: 11 }}>
            「軽減」で価格フラッシュ・スクロール等を停止
          </div>
        </div>
        <div className="seg">
          {(
            [
              ['system', 'OS に従う'],
              ['full', 'すべて'],
              ['reduced', '軽減'],
            ] as Array<[MotionPref, string]>
          ).map(([v, label]) => (
            <button key={v} className={s.motion === v ? 'on' : ''} onClick={() => s.update({ motion: v })}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="settings-row">
        <div>文字サイズ</div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input type="range" min={11} max={15} step={0.5} value={s.fontSize} onChange={(e) => s.update({ fontSize: Number(e.target.value) })} aria-label="文字サイズ" />
          <span className="num">{s.fontSize}px</span>
        </div>
      </div>
      <div className="settings-row">
        <div>アラート音</div>
        <input type="checkbox" checked={s.sound} onChange={(e) => s.update({ sound: e.target.checked })} aria-label="アラート音" />
      </div>
      <div className="settings-row">
        <div>
          <div>デスクトップ通知</div>
          <div className="dim" style={{ fontSize: 11 }}>
            アラート発火時・FLASH ニュース受信時
          </div>
        </div>
        <input type="checkbox" checked={s.desktopNotify} onChange={(e) => void requestNotify(e.target.checked)} aria-label="デスクトップ通知" />
      </div>
      <div className="settings-row">
        <div>
          <div>ワークスペース</div>
          <div className="dim" style={{ fontSize: 11 }}>
            パネル配置を初期状態に戻します
          </div>
        </div>
        <button className="btn" onClick={resetLayout}>
          レイアウトをリセット
        </button>
      </div>
      {access === 'password' && (
        <div className="settings-row">
          <div>
            <div>ログイン</div>
            <div className="dim" style={{ fontSize: 11 }}>
              このブラウザは 30 日間ログインしたままになります
            </div>
          </div>
          <form method="post" action="/logout">
            <button className="btn" type="submit">
              ログアウト
            </button>
          </form>
        </div>
      )}
      <div className="dim" style={{ fontSize: 10.5, padding: 12, lineHeight: 1.6 }}>
        設定はこのブラウザに保存されます。ほかの端末とは同期しません。
      </div>
    </div>
  );
}

export function SettingsPanel(_props: { panel: PanelHandle }) {
  return (
    <div className="panel">
      <div className="panel-body">
        <SettingsContent />
      </div>
    </div>
  );
}
