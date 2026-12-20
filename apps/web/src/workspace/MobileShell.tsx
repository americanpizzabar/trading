import { useMemo } from 'react';
import { useWorkspace } from '../state/workspace';
import { mobileHandle } from './controller';
import { PanelView } from './PanelView';
import type { AppPanelKind } from './types';

// スマートフォン向け：1 パネル表示 + 下部タブバー（仕様書 5.3）

const TABS: Array<[AppPanelKind, string, string]> = [
  ['watchlist', '★', '銘柄'],
  ['chart', '📈', 'チャート'],
  ['news', '📰', 'ニュース'],
  ['heatmap', '▦', 'マップ'],
  ['economic', '📅', '指標'],
  ['assistant', '✦', 'AI'],
];

export function MobileShell() {
  const kind = useWorkspace((s) => s.mobileKind);
  const setKind = useWorkspace((s) => s.setMobileKind);
  const handle = useMemo(() => mobileHandle(kind), [kind]);
  return (
    <div className="mobile-shell">
      <div className="mobile-body">
        <PanelView key={kind} panel={handle} />
      </div>
      <nav className="mobile-tabs" aria-label="パネル切替">
        {TABS.map(([k, icon, label]) => (
          <button key={k} className={k === kind ? 'on' : ''} onClick={() => setKind(k)} aria-current={k === kind ? 'page' : undefined}>
            <span aria-hidden="true">{icon}</span>
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}
