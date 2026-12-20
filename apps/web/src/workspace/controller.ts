import { useCallback, useEffect, useState } from 'react';
import { create } from 'zustand';
import { Actions, DockLocation, Model, TabNode, TabSetNode } from 'flexlayout-react';
import type { BarInterval } from '@atlas/shared';
import { useWorkspace } from '../state/workspace';
import { loadJson, removeKey, saveJson } from '../lib/user';
import { defaultLayout, LAYOUT_VERSION, tabJson } from './defaultLayout';
import { SYMBOL_PANELS, type AppPanelKind, type LinkColor, type PanelConfig, type PanelHandle } from './types';

// ワークスペースの操作窓口。デスクトップはドッキングレイアウトのモデル、
// モバイルは単一パネル表示を同じインターフェースで扱う。

export const LAYOUT_KEY = 'atlas.layout.v1';

let model: Model | null = null;

export function setModel(m: Model | null): void {
  model = m;
}

export function loadModel(): Model {
  const saved = loadJson<{ v: number; json: unknown } | null>(LAYOUT_KEY, null);
  if (saved && saved.v === LAYOUT_VERSION && saved.json) {
    try {
      return Model.fromJson(saved.json as Parameters<typeof Model.fromJson>[0]);
    } catch {
      removeKey(LAYOUT_KEY);
    }
  }
  return Model.fromJson(defaultLayout());
}

export function saveModel(m: Model): void {
  saveJson(LAYOUT_KEY, { v: LAYOUT_VERSION, json: m.toJson() });
}

export function resetLayout(): void {
  removeKey(LAYOUT_KEY);
  location.reload();
}

// ---- 設定変更の通知（タブ設定はモデル内にあるため、版数で再描画を促す） ----

const useConfigVersion = create<{ v: Record<string, number>; bump: (id: string) => void }>()((set) => ({
  v: {},
  bump: (id) => set((s) => ({ v: { ...s.v, [id]: (s.v[id] ?? 0) + 1 } })),
}));

export function nodeHandle(node: TabNode): PanelHandle {
  return {
    id: node.getId(),
    kind: node.getComponent() as AppPanelKind,
    getConfig: () => ({ ...((node.getConfig() as PanelConfig | undefined) ?? {}) }),
    setConfig: (config) => {
      node.getModel().doAction(Actions.updateNodeAttributes(node.getId(), { config }));
      useConfigVersion.getState().bump(node.getId());
    },
  };
}

const mobileConfigs = new Map<AppPanelKind, PanelConfig>();
const mobileHandles = new Map<AppPanelKind, PanelHandle>();

export function mobileHandle(kind: AppPanelKind): PanelHandle {
  let h = mobileHandles.get(kind);
  if (!h) {
    const id = `mobile-${kind}`;
    if (!mobileConfigs.has(kind)) mobileConfigs.set(kind, SYMBOL_PANELS.has(kind) && kind !== 'news' ? { link: 'red' } : {});
    h = {
      id,
      kind,
      getConfig: () => ({ ...(mobileConfigs.get(kind) ?? {}) }),
      setConfig: (config) => {
        mobileConfigs.set(kind, config);
        useConfigVersion.getState().bump(id);
      },
    };
    mobileHandles.set(kind, h);
  }
  return h;
}

/** パネル設定を読み書きするフック */
export function usePanelConfig<T extends PanelConfig>(panel: PanelHandle, defaults: T): [T, (patch: Partial<T>) => void] {
  useConfigVersion((s) => s.v[panel.id] ?? 0);
  const cfg = { ...defaults, ...panel.getConfig() } as T;
  const update = useCallback(
    (patch: Partial<T>) => {
      panel.setConfig({ ...panel.getConfig(), ...patch });
    },
    [panel],
  );
  return [cfg, update];
}

/** リンクグループに応じて銘柄を解決する */
export function useLinkedSymbol(
  cfg: PanelConfig,
  update: (patch: Partial<PanelConfig>) => void,
  fallback: string,
): { symbol: string; link: LinkColor | null; setSymbol: (id: string) => void; setLink: (c: LinkColor | null) => void } {
  const link = cfg.link ?? null;
  const linked = useWorkspace((s) => (link ? s.links[link] : null));
  const symbol = (link ? linked : cfg.symbol) ?? fallback;
  const setSymbol = useCallback(
    (id: string) => {
      if (link) useWorkspace.getState().setLink(link, id);
      else update({ symbol: id });
    },
    [link, update],
  );
  const setLink = useCallback(
    (c: LinkColor | null) => {
      if (c) useWorkspace.getState().setLink(c, symbol);
      update({ link: c, symbol });
    },
    [symbol, update],
  );
  return { symbol, link, setSymbol, setLink };
}

// ---- パネルを開く ----

export interface OpenOptions {
  symbol?: string;
  interval?: BarInterval;
  config?: PanelConfig;
  /** 既存タブを再利用せず新規に開く */
  newTab?: boolean;
}

function findTab(kind: AppPanelKind): TabNode | null {
  if (!model) return null;
  let best: TabNode | null = null;
  model.visitNodes((node) => {
    if (!(node instanceof TabNode) || node.getComponent() !== kind) return;
    const cfg = (node.getConfig() as PanelConfig | undefined) ?? {};
    if (!best || (cfg.link === 'red' && ((best.getConfig() as PanelConfig | undefined)?.link ?? null) !== 'red')) best = node;
  });
  return best;
}

function targetTabset(): string | null {
  if (!model) return null;
  const active = model.getActiveTabset();
  if (active) return active.getId();
  const main = model.getNodeById('main-tabset');
  if (main instanceof TabSetNode) return main.getId();
  return model.getFirstTabSet()?.getId() ?? null;
}

function applyOptions(handle: PanelHandle, kind: AppPanelKind, opts: OpenOptions): void {
  let cfg = handle.getConfig();
  let changed = false;
  if (opts.symbol) {
    if (cfg.link) useWorkspace.getState().setLink(cfg.link, opts.symbol);
    else {
      cfg = { ...cfg, symbol: opts.symbol };
      changed = true;
    }
    if (kind !== 'news') useWorkspace.getState().setLink('red', opts.symbol);
  }
  if (opts.interval) {
    cfg = { ...cfg, interval: opts.interval };
    changed = true;
  }
  if (opts.config) {
    cfg = { ...cfg, ...opts.config };
    changed = true;
  }
  if (changed) handle.setConfig(cfg);
}

export function openPanel(kind: AppPanelKind, opts: OpenOptions = {}): void {
  if (!model) {
    // モバイル
    const h = mobileHandle(kind);
    applyOptions(h, kind, opts);
    useWorkspace.getState().setMobileKind(kind);
    return;
  }
  const existing = opts.newTab ? null : findTab(kind);
  if (existing) {
    applyOptions(nodeHandle(existing), kind, opts);
    model.doAction(Actions.selectTab(existing.getId()));
    return;
  }
  const tabset = targetTabset();
  if (!tabset) return;
  const config: PanelConfig = {
    ...(SYMBOL_PANELS.has(kind) && kind !== 'news' ? { link: 'red' as const } : {}),
    ...(opts.symbol && kind === 'news' ? { symbol: opts.symbol } : {}),
    ...(opts.interval ? { interval: opts.interval } : {}),
    ...opts.config,
  };
  if (opts.symbol && kind !== 'news') useWorkspace.getState().setLink('red', opts.symbol);
  model.doAction(Actions.addNode(tabJson(kind, config), tabset, DockLocation.CENTER, -1, true));
}

/** 画面幅でモバイル表示に切り替える（仕様書 5.3） */
export function useIsMobile(): boolean {
  const query = '(max-width: 760px)';
  const [mobile, setMobile] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const onChange = () => setMobile(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return mobile;
}
