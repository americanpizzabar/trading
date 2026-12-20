import { FUNCTIONS } from '@atlas/shared';
import type { PanelHandle } from '../workspace/types';

const SHORTCUTS: Array<[string, string]> = [
  ['Ctrl / ⌘ + K、/', 'コマンドバーにフォーカス'],
  ['↑ ↓（ウォッチリスト）', '銘柄を移動（リンク中のパネルが連動）'],
  ['Enter（ウォッチリスト）', 'チャートを開く'],
  ['Esc', 'ダイアログ・描画モードを閉じる'],
  ['ダブルクリック（各表）', 'チャートを開く'],
];

export function HelpContent() {
  return (
    <div style={{ padding: 12, lineHeight: 1.6 }}>
      <h4 className="sec-title">コマンド</h4>
      <p className="muted" style={{ marginTop: 0 }}>
        画面上部のコマンドバーに「銘柄 + 機能」の順で入力します。銘柄はコード（7203 JP / AAPL US）、名称（トヨタ）、ティッカー（USDJPY）で指定できます。疑問文はそのまま AI アシスタントに送られます。
      </p>
      <table className="grid">
        <tbody>
          {FUNCTIONS.map((f) => (
            <tr key={f.code}>
              <td className="num" style={{ color: 'var(--accent)', width: 80 }}>
                {f.code}
              </td>
              <td style={{ textAlign: 'left' }}>{f.label}</td>
              <td className="num muted" style={{ textAlign: 'left' }}>
                {f.example}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <h4 className="sec-title" style={{ marginTop: 14 }}>
        キーボード
      </h4>
      <table className="grid">
        <tbody>
          {SHORTCUTS.map(([k, v]) => (
            <tr key={k}>
              <td className="num" style={{ width: 200 }}>
                {k}
              </td>
              <td style={{ textAlign: 'left' }}>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h4 className="sec-title" style={{ marginTop: 14 }}>
        リンクグループ
      </h4>
      <p className="muted" style={{ marginTop: 0 }}>
        各パネル左上の丸ボタンで色（赤・青・緑・黄）を選ぶと、同じ色のパネル同士で銘柄が連動します。灰色は独立表示です。パネルはタブをドラッグして自由に配置でき、配置はブラウザに保存されます。
      </p>
      <h4 className="sec-title" style={{ marginTop: 14 }}>
        データについて
      </h4>
      <p className="muted" style={{ marginTop: 0 }}>
        この MVP の価格・ニュース・経済指標・決算はすべてシミュレーションで生成したデモデータです。実在の企業名を使用していますが、内容は架空であり投資判断には使用できません。
      </p>
    </div>
  );
}

export function HelpPanel(_props: { panel: PanelHandle }) {
  return (
    <div className="panel">
      <div className="panel-body">
        <HelpContent />
      </div>
    </div>
  );
}
