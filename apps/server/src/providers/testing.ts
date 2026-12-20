// テスト用の偽 fetch（外部 API の代わりに固定のレスポンスを返す）
import type { FetchFn } from './http';

export interface FakeResponse {
  status?: number;
  body: unknown;
  headers?: Record<string, string>;
}

export type FakeRoute = (url: URL, init?: RequestInit) => FakeResponse | undefined;

export interface FakeFetch extends FetchFn {
  calls: Array<{ url: string; headers: Record<string, string> }>;
}

export function fakeFetch(route: FakeRoute): FakeFetch {
  const calls: FakeFetch['calls'] = [];
  const fn = async (input: string, init?: RequestInit) => {
    calls.push({ url: input, headers: { ...(init?.headers as Record<string, string> | undefined) } });
    const r = route(new URL(input), init) ?? { status: 404, body: { message: 'NotFound' } };
    const body = typeof r.body === 'string' || r.body instanceof Uint8Array ? r.body : JSON.stringify(r.body);
    return new Response(body as ConstructorParameters<typeof Response>[0], { status: r.status ?? 200, headers: r.headers ?? { 'content-type': 'application/json' } });
  };
  return Object.assign(fn, { calls });
}

export async function waitFor(cond: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor: timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}
