import type { IJsonModel, IJsonTabNode } from 'flexlayout-react';
import { PANEL_TITLES, type AppPanelKind, type PanelConfig } from './types';

let n = 0;
export function tabJson(kind: AppPanelKind, config: PanelConfig = {}): IJsonTabNode {
  return {
    type: 'tab',
    id: `${kind}-${Date.now().toString(36)}-${(n++).toString(36)}`,
    name: PANEL_TITLES[kind],
    component: kind,
    config,
  };
}

const t = (kind: AppPanelKind, config: PanelConfig = {}, id?: string): IJsonTabNode => ({
  type: 'tab',
  id: id ?? `${kind}-default`,
  name: PANEL_TITLES[kind],
  component: kind,
  config,
});

export const LAYOUT_VERSION = 1;

/** 仕様書 5.2 のデフォルトワークスペース */
export function defaultLayout(): IJsonModel {
  return {
    global: {
      tabEnableClose: true,
      tabEnableRename: false,
      tabSetEnableMaximize: true,
      tabSetMinWidth: 160,
      tabSetMinHeight: 100,
      tabEnablePopout: false,
      tabEnableFloat: false,
      enableEdgeDock: true,
    },
    borders: [],
    layout: {
      type: 'row',
      weight: 100,
      children: [
        {
          type: 'row',
          weight: 22,
          children: [
            { type: 'tabset', weight: 62, children: [t('watchlist', { link: 'red' }), t('screener', { link: 'red' })] },
            { type: 'tabset', weight: 38, children: [t('sentiment'), t('alerts', { link: 'red' })] },
          ],
        },
        {
          type: 'row',
          weight: 48,
          children: [
            { type: 'tabset', id: 'main-tabset', weight: 62, active: true, children: [t('chart', { link: 'red', interval: '5m' }), t('detail', { link: 'red' })] },
            { type: 'tabset', weight: 38, children: [t('heatmap', { region: 'US' }), t('world'), t('earnings')] },
          ],
        },
        {
          type: 'row',
          weight: 30,
          children: [
            { type: 'tabset', weight: 60, children: [t('news', { link: null })] },
            { type: 'tabset', weight: 40, children: [t('economic'), t('assistant')] },
          ],
        },
      ],
    },
  };
}
