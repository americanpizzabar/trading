// サーバー（Node.js）とブラウザーの両方で動かすための、最小限のイベント配信

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Listener = (...args: any[]) => void;

export class Emitter {
  private readonly listeners = new Map<string, Set<Listener>>();

  on(event: string, fn: Listener): this {
    const set = this.listeners.get(event) ?? new Set();
    set.add(fn);
    this.listeners.set(event, set);
    return this;
  }

  off(event: string, fn: Listener): this {
    this.listeners.get(event)?.delete(fn);
    return this;
  }

  /** 登録した順に同期で呼ぶ。受け手がいなければ false */
  emit(event: string, ...args: unknown[]): boolean {
    const set = this.listeners.get(event);
    if (!set || set.size === 0) return false;
    // 呼び出し中に登録・解除されても影響を受けないよう、写しを使う
    for (const fn of [...set]) fn(...args);
    return true;
  }
}
