/** setTimeout / setInterval の戻り値（Node.js ではオブジェクト、ブラウザーでは数値） */
export type Timer = ReturnType<typeof setTimeout>;

/** このタイマーだけのためにプロセスを動かし続けない（ブラウザーでは何もしない） */
export function background<T>(timer: T): T {
  (timer as { unref?: () => void }).unref?.();
  return timer;
}
