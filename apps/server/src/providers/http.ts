// 外部 API 呼び出しの共通処理（タイムアウト、エラー整形、キーの伏せ字化、レート制御）

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

/** URL に含まれる API キーをログ・エラーに出さないよう伏せ字にする */
export function redactUrl(url: string): string {
  return url.replace(/([?&](?:api_key|Subscription-Key|apikey|token)=)[^&]*/gi, '$1***');
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
    readonly body: string,
  ) {
    super(`HTTP ${status} (${redactUrl(url)})${body ? `: ${body.slice(0, 200)}` : ''}`);
    this.name = 'HttpError';
  }

  /** 認証・権限・プラン外など、再試行しても解決しないエラー */
  get permanent(): boolean {
    return this.status === 400 || this.status === 401 || this.status === 403 || this.status === 404;
  }
}

export interface RequestOptions {
  headers?: Record<string, string>;
  timeoutMs?: number;
}

export async function fetchWithTimeout(fetchFn: FetchFn, url: string, opts: RequestOptions = {}): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 15_000);
  try {
    const res = await fetchFn(url, { headers: { 'user-agent': 'atlas-terminal/0.1', ...opts.headers }, signal: ctrl.signal });
    if (!res.ok) throw new HttpError(res.status, url, await res.text().catch(() => ''));
    return res;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    // fetch 自体のエラーは URL（キーを含みうる）を伏せて投げ直す
    const reason = err instanceof Error ? (err.name === 'AbortError' ? 'timeout' : err.message) : String(err);
    throw new Error(`request failed (${redactUrl(url)}): ${reason}`);
  } finally {
    clearTimeout(timer);
  }
}

export async function getJson<T>(fetchFn: FetchFn, url: string, opts: RequestOptions = {}): Promise<T> {
  const res = await fetchWithTimeout(fetchFn, url, opts);
  return (await res.json()) as T;
}

/** 直列実行・最小間隔付きのリクエストキュー（無料プランのレート制限対策） */
export class RequestQueue {
  private tail: Promise<unknown> = Promise.resolve();
  private last = 0;

  constructor(
    private readonly minIntervalMs: number,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.tail.then(async () => {
      const wait = this.last + this.minIntervalMs - Date.now();
      if (wait > 0) await this.sleep(wait);
      try {
        return await task();
      } finally {
        this.last = Date.now();
      }
    });
    this.tail = next.catch(() => undefined);
    return next;
  }
}

export const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));
