// 外部 API 呼び出しの共通処理（タイムアウト、エラー整形、キーの伏せ字化、レート制御）

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export const USER_AGENT = 'atlas-terminal/0.3';

/**
 * アプリの名乗り。ブラウザーの中ではブラウザー自身が名乗るので付けない
 * （付けると、ほかのサイトからの取得が事前確認の対象になって断られることがある）
 */
const IDENTITY: Record<string, string> = 'window' in globalThis || 'WorkerGlobalScope' in globalThis ? {} : { 'user-agent': USER_AGENT };

/** URL に含まれる API キーをログ・エラーに出さないよう伏せ字にする */
export function redactUrl(url: string): string {
  return url.replace(/([?&](?:api_key|Subscription-Key|apikey|token)=)[^&]*/gi, '$1***');
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
    readonly body: string,
    /** サーバーが指定した再試行までの待ち時間（Retry-After ヘッダー） */
    readonly retryAfterMs: number | null = null,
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
  /** 条件付き取得（If-None-Match など）で、304 をエラーにせずそのまま返す */
  allowNotModified?: boolean;
  /** 'manual' = 転送（3xx）を追わずエラーにする */
  redirect?: 'follow' | 'manual' | 'error';
}

/** Retry-After（秒数または日時）をミリ秒に変換する */
export function parseRetryAfter(v: string | null, now = Date.now()): number | null {
  if (!v) return null;
  const sec = Number(v);
  const ms = Number.isFinite(sec) ? sec * 1000 : Date.parse(v) - now;
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

/** リクエストを送り、read で本文を読み終えるまでをタイムアウトの対象にする */
async function send<T>(fetchFn: FetchFn, url: string, opts: RequestOptions, read: (res: Response) => T | Promise<T>): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 15_000);
  try {
    const res = await fetchFn(url, {
      headers: { ...IDENTITY, ...opts.headers },
      signal: ctrl.signal,
      ...(opts.redirect ? { redirect: opts.redirect } : {}),
    });
    if (!res.ok && !(res.status === 304 && opts.allowNotModified)) {
      throw new HttpError(res.status, url, await res.text().catch(() => ''), parseRetryAfter(res.headers.get('retry-after')));
    }
    return await read(res);
  } catch (err) {
    if (err instanceof HttpError) throw err;
    // fetch 自体のエラーは URL（キーを含みうる）を伏せて投げ直す
    const reason = err instanceof Error ? (err.name === 'AbortError' ? 'timeout' : err.message) : String(err);
    throw new Error(`request failed (${redactUrl(url)}): ${reason}`);
  } finally {
    clearTimeout(timer);
  }
}

/** ヘッダーを受け取った時点で返す（本文は呼び出し側で読む） */
export function fetchWithTimeout(fetchFn: FetchFn, url: string, opts: RequestOptions = {}): Promise<Response> {
  return send(fetchFn, url, opts, (res) => res);
}

export function getJson<T>(fetchFn: FetchFn, url: string, opts: RequestOptions = {}): Promise<T> {
  return send(fetchFn, url, opts, (res) => res.json() as Promise<T>);
}

export interface TextResponse {
  status: number;
  headers: Headers;
  text: string;
}

export function getText(fetchFn: FetchFn, url: string, opts: RequestOptions = {}): Promise<TextResponse> {
  return send(fetchFn, url, opts, async (res) => ({ status: res.status, headers: res.headers, text: res.status === 304 ? '' : await res.text() }));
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
