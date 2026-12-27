import { create } from 'zustand';
import type { HealthInfo, RelayInfo } from '@atlas/shared';
import type { EngineClient } from '../engine/client';
import { apiUrl } from './base';

// データをどこから受け取るか
// - server:  常時動いている ATLAS サーバー（自分のパソコン・Cloud Run など）。計算もサーバーが行う
// - browser: この画面の中で計算する。中継サーバー（Vercel など）にログインしていれば実データを、
//            サーバーがなければデモを表示する。サーバーの有無にかかわらず、画面が空のままになることはない

export type BackendMode = 'detecting' | 'server' | 'browser';

/**
 * 画面に知らせる状態
 * - absent: この公開先にはサーバーがない
 * - unreachable: サーバーの応答がない、またはエラー
 * - signed-out: 使っている途中でログインの期限が切れた
 * - broken: 画面のプログラムを読み込めない（公開し直した直後の古い画面など）
 */
export type BackendProblem = 'absent' | 'unreachable' | 'signed-out' | 'broken';

interface BackendState {
  mode: BackendMode;
  relay: RelayInfo | null;
  problem: BackendProblem | null;
  /** 接続先が変わるたびに増える。画面の部品を作り直して、前の接続先の値を残さないために使う */
  generation: number;
}

export const useBackend = create<BackendState>()(() => ({ mode: 'detecting', relay: null, problem: null, generation: 0 }));

export type Probe =
  | { kind: 'server'; health: HealthInfo }
  | { kind: 'relay'; relay: RelayInfo }
  | { kind: 'absent' }
  | { kind: 'unreachable' };

const PROBE_TIMEOUT_MS = 6_000;

/** サーバーがあるか、あればどの種類かを調べる */
export async function probe(fetchFn: typeof fetch = fetch): Promise<Probe> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT_MS);
  try {
    const res = await fetchFn(apiUrl('/v1/health'), { cache: 'no-store', credentials: 'same-origin', signal: ctrl.signal });
    const json = (res.headers.get('content-type') ?? '').includes('json');
    const health = json ? ((await res.json()) as Partial<HealthInfo> | null) : null;
    if (res.ok && health?.ok === true) return health.relay ? { kind: 'relay', relay: health.relay } : { kind: 'server', health: health as HealthInfo };
    // 画面だけを配信している場所では、404 か、画面の HTML が返る
    if (res.status === 404 || (res.ok && !json)) return { kind: 'absent' };
    return { kind: 'unreachable' };
  } catch {
    return { kind: 'unreachable' };
  } finally {
    clearTimeout(timer);
  }
}

let engine: EngineClient | null = null;
let settle: () => void = () => undefined;
const settled = new Promise<void>((resolve) => {
  settle = resolve;
});

/** 接続先を決める。engine があれば、この画面の中のエンジンを使う */
export function setEngine(next: EngineClient | null): void {
  if (engine !== next) engine?.close();
  engine = next;
  settle();
}

/** 接続先が決まるまで待つ。サーバーにつないでいる場合は null */
export async function currentEngine(): Promise<EngineClient | null> {
  await settled;
  return engine;
}
