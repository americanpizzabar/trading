import type { AccessMode, RelayRealData, ServerMessage } from '@atlas/shared';

// 画面（メインスレッド）と、計算を行うエンジン（Web Worker）のやり取り

export interface EngineOptions {
  /** 中継サーバーのある場所（例: https://example.com） */
  origin: string;
  /** アラートの持ち主を区別する、この端末の ID */
  userId: string;
  access: AccessMode;
  /** 使える実データ。null ならすべてデモ */
  realData: RelayRealData | null;
  /** 実データを使わない理由（データソース画面に表示する） */
  disabledReason: string;
}

export type ToEngine =
  | { type: 'start'; options: EngineOptions }
  | { type: 'request'; id: number; method: string; url: string; body?: unknown }
  /** 画面が見えているか（見えていない間はデモの値動きを止める） */
  | { type: 'visible'; visible: boolean };

export type FromEngine =
  | { type: 'ready' }
  /** エンジンを起動できなかった */
  | { type: 'failed'; reason: string }
  | { type: 'response'; id: number; status: number; body: unknown }
  | { type: 'message'; msg: ServerMessage }
  /** 中継サーバーのログインの期限が切れた */
  | { type: 'signed-out' };

/** Web Worker と MessagePort の共通部分 */
export interface EnginePort {
  postMessage(msg: FromEngine): void;
  onmessage: ((ev: MessageEvent<ToEngine>) => void) | null;
}
