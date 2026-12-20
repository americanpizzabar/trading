import { useCallback, useEffect, useMemo, useState } from 'react';
import { Layout, type ITabRenderValues, type Model, type TabNode } from 'flexlayout-react';
import { loadModel, nodeHandle, saveModel, setModel } from './controller';
import { PanelView } from './PanelView';
import type { PanelConfig } from './types';

const LABELS: Record<string, string> = {
  'flexlayout.ui.close.tab': '閉じる',
  'flexlayout.ui.close.tabset': 'タブセットを閉じる',
  'flexlayout.ui.maximize.tabset': '最大化',
  'flexlayout.ui.restore.tabset': '元に戻す',
  'flexlayout.ui.overflow.menu.tooltip': 'その他のタブ',
  'flexlayout.ui.move.tabset': 'タブセットを移動',
  'flexlayout.ui.error.rendering.component': '表示エラー',
  'flexlayout.ui.error.rendering.component.retry': '再試行',
};

function TabContent({ node }: { node: TabNode }) {
  const handle = useMemo(() => nodeHandle(node), [node]);
  return <PanelView panel={handle} />;
}

/** ドッキング可能なワークスペース（仕様書 5.1） */
export function Workspace() {
  const [model] = useState<Model>(() => loadModel());

  useEffect(() => {
    setModel(model);
    return () => setModel(null);
  }, [model]);

  const factory = useCallback((node: TabNode) => <TabContent node={node} />, []);

  const onModelChange = useMemo(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    return (m: Model) => {
      if (t) clearTimeout(t);
      t = setTimeout(() => saveModel(m), 400);
    };
  }, []);

  const onRenderTab = useCallback((node: TabNode, rv: ITabRenderValues) => {
    const cfg = node.getConfig() as PanelConfig | undefined;
    if (cfg?.link) rv.leading = <span className="tab-link" data-link={cfg.link} />;
  }, []);

  return (
    <div className="workspace">
      <Layout
        model={model}
        factory={factory}
        onModelChange={onModelChange}
        onRenderTab={onRenderTab}
        i18nTranslator={(k) => LABELS[k] ?? k}
        realtimeResize
      />
    </div>
  );
}
