import type { FetchFn, ProviderBaseUrls } from '@atlas/engine';

// 中継サーバーを通した外部 API の呼び出し。
// API キーは中継サーバーだけが持つ。提供元の応答（ステータスなど）は x-upstream-* ヘッダーで届くので、元の形に戻す

export const relayUrls = (origin: string): ProviderBaseUrls => ({
  bloomberg: `${origin}/v1/relay/bloomberg`,
  fred: `${origin}/v1/relay/fred`,
  jquants: `${origin}/v1/relay/jquants`,
  edinet: `${origin}/v1/relay/edinet`,
});

const UPSTREAM_HEADERS = ['content-type', 'etag', 'retry-after'];

/** onSignedOut: ログインの期限が切れていたとき（そのあとは中継サーバーに問い合わせない） */
export function relayFetch(onSignedOut: () => void, fetchFn: FetchFn = (u, i) => fetch(u, i)): FetchFn {
  let signedOut = false;
  return async (input, init) => {
    if (signedOut) throw new Error('ログインの期限が切れています');
    const etag = new Headers(init?.headers).get('if-none-match');
    const res = await fetchFn(input, {
      ...(init?.signal ? { signal: init.signal } : {}),
      ...(etag ? { headers: { 'x-if-none-match': etag } } : {}),
      credentials: 'same-origin',
      cache: 'no-store',
    });
    const status = Number(res.headers.get('x-upstream-status'));
    if (!status) {
      // 提供元ではなく、中継サーバー自身の応答
      if (res.status === 401) {
        signedOut = true;
        onSignedOut();
        throw new Error('ログインの期限が切れています');
      }
      const reason = await res
        .json()
        .then((data: { error?: unknown }) => (typeof data.error === 'string' ? data.error : null))
        .catch(() => null);
      throw new Error(`${reason ?? '中継サーバーのエラー'}（HTTP ${res.status}）`);
    }
    const headers = new Headers();
    for (const name of UPSTREAM_HEADERS) {
      const v = res.headers.get(`x-upstream-${name}`);
      if (v) headers.set(name, v);
    }
    return new Response(status === 204 || status === 304 ? null : await res.text(), { status, headers });
  };
}
