import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import {
  BLOOMBERG_SECTIONS,
  EDINET_DOC_ID,
  errorMessage,
  FRED_PERSONAL_SERIES,
  FRED_SERIES,
  jquantsCode,
  parseRetryAfter,
  RATE_LIMITED_WAIT_MS,
  redactUrl,
  REFUSED_STATUSES,
  REFUSED_WAIT_MS,
  trimEdinetList,
  UPSTREAM_URLS,
  USER_AGENT,
  type FetchFn,
} from '@atlas/engine';
import { INSTRUMENTS, type HealthInfo, type RelayInfo, type RelayRealData } from '@atlas/shared';
import { acceptForms, installAccessControl, privateHeaders, sendLoginPage, submittedPassword } from '../access';
import { loadConfig, type Config } from '../config';

// 中継サーバー。価格などの計算はブラウザーの中で行い、ここではブラウザーから直接取れない実データを取りに行くだけ。
// 接続を開いたままにしないので、Vercel のような無料のホスティングで動かせる（docs/deploy-vercel.md）。
//
// - ログインした人だけが使える。パスワードがなければ、実データの中継は一切行わない
// - 決まった API・銘柄・系列だけを中継する。API キーはここから外に出さない
// - 提供元の応答は HTTP 200 で包み、元のステータスを x-upstream-status で伝える
//   （401 は「この中継サーバーへのログインが必要」という意味だけに使う）

export interface RelayOptions {
  fetch?: FetchFn;
  now?: () => number;
}

interface Upstream {
  status: number;
  type?: string | null;
  etag?: string | null;
  /** 次に試してよいまでの秒数 */
  retryAfter?: string | null;
  body: string;
}

const TIMEOUT_MS = 20_000;
/** 書類の PDF は大きいことがある。関数の実行時間の上限（60 秒）より短くする */
const PDF_TIMEOUT_MS = 55_000;
/** ブラウザーは 5 分ごとに取得するため、その間はほぼ 1 回の問い合わせで済む */
const FEED_TTL_MS = 4 * 60_000;

const ETAG_RE = /^(?:W\/)?"[\x21\x23-\x7e]{1,200}"$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 設定の誤りがあっても止めずに画面で知らせる。その場合はパスワードがないものとして扱う（実データは出さない） */
function readConfig(env: NodeJS.ProcessEnv): { config: Config; problem: string | null } {
  // 誰でも開ける場所に置く前提。実データは既定で有効（使えるのはパスワードがある場合だけ）
  const base = { ...env, HOST: '0.0.0.0', ATLAS_REAL_DATA: env.ATLAS_REAL_DATA || 'on' };
  try {
    return { config: loadConfig(base), problem: null };
  } catch (err) {
    return { config: loadConfig({ ...base, ATLAS_PASSWORD: '' }), problem: errorMessage(err) };
  }
}

function describeRealData({ realData: r, demoNews }: Config): RelayRealData | null {
  if (!r.enabled) return null;
  return {
    bloombergFeeds: r.bloomberg ? r.bloombergFeeds : [],
    coinbase: r.coinbase,
    fred: r.fredApiKey !== null,
    fredPersonalSeries: r.fredPersonalSeries,
    jquants: r.jquantsApiKey !== null,
    jquantsPerMinute: r.jquantsPerMinute,
    edinet: r.edinetApiKey !== null,
    demoNews,
  };
}

function forward(reply: FastifyReply, up: Upstream): FastifyReply {
  reply.header('x-upstream-status', String(up.status)).header('cache-control', 'no-store');
  if (up.type) reply.header('x-upstream-content-type', up.type);
  if (up.etag) reply.header('x-upstream-etag', up.etag);
  if (up.retryAfter) reply.header('x-upstream-retry-after', up.retryAfter);
  // 直接開かれても、このサイトのページとして表示・実行されないようにする
  return reply.type('text/plain; charset=utf-8').send(up.body);
}

const badRequest = (reply: FastifyReply, message: string) => reply.code(400).send({ error: message });
const notFound = (reply: FastifyReply, message = 'not found') => reply.code(404).send({ error: message });

/**
 * Bloomberg の RSS。複数の端末で開いても問い合わせを増やさないよう少しの間だけメモリに置き、
 * 断られたら（どの分野も含めて）しばらく問い合わせない
 */
class BloombergFeeds {
  private readonly feeds = new Map<string, Upstream & { at: number }>();
  private refused: { status: number; until: number } | null = null;

  constructor(
    private readonly request: (url: string, headers: Record<string, string>) => Promise<Upstream>,
    private readonly now: () => number,
  ) {}

  async get(section: string, clientEtag: string | null): Promise<Upstream> {
    const cached = this.feeds.get(section);
    if (cached && this.now() - cached.at < FEED_TTL_MS) return this.answer(cached, clientEtag);
    if (this.refused && this.now() < this.refused.until) return this.refusal(this.refused);

    const etag = cached?.etag ?? clientEtag;
    const up = await this.request(`${UPSTREAM_URLS.bloomberg}/feeds/${section}/news.rss`, {
      accept: 'application/rss+xml, application/xml;q=0.9, text/xml;q=0.8',
      ...(etag ? { 'if-none-match': etag } : {}),
    });
    if (up.status === 304) {
      if (!cached) return up;
      cached.at = this.now();
      return this.answer(cached, clientEtag);
    }
    if (REFUSED_STATUSES.includes(up.status)) {
      const wait = up.status === 429 ? Math.max(parseRetryAfter(up.retryAfter ?? null, this.now()) ?? 0, RATE_LIMITED_WAIT_MS) : REFUSED_WAIT_MS;
      this.refused = { status: up.status, until: this.now() + wait };
      return this.refusal(this.refused);
    }
    if (up.status === 200) this.feeds.set(section, { ...up, at: this.now() });
    return up;
  }

  private answer(feed: Upstream, clientEtag: string | null): Upstream {
    return feed.etag && feed.etag === clientEtag ? { status: 304, etag: feed.etag, body: '' } : feed;
  }

  private refusal({ status, until }: { status: number; until: number }): Upstream {
    return { status, retryAfter: String(Math.ceil((until - this.now()) / 1000)), body: '' };
  }
}

export async function createRelay(env: NodeJS.ProcessEnv, opts: RelayOptions = {}): Promise<FastifyInstance> {
  const fetchFn: FetchFn = opts.fetch ?? ((u, i) => fetch(u, i));
  const now = opts.now ?? Date.now;
  const { config, problem } = readConfig(env);
  const real = config.realData;

  const app = Fastify({
    logger: env.NODE_ENV === 'test' ? false : { level: 'warn' },
    // 接続元の IP アドレスは、手前にあるホスティング側の入口が付け直したものを使う
    trustProxy: true,
  });
  const access = installAccessControl(app, config.access, now);

  app.get('/v1/health', async (req, reply): Promise<HealthInfo> => {
    const signedIn = access.signedIn(req.headers.cookie);
    const relay: RelayInfo = {
      access: access.mode === 'password' ? 'password' : 'public',
      signedIn,
      problem,
      realData: signedIn ? describeRealData(config) : null,
    };
    reply.header('cache-control', 'no-store');
    return { ok: true, relay };
  });

  app.setNotFoundHandler((_req, reply) => notFound(reply));

  if (access.mode !== 'password') {
    const message = problem ?? 'パスワードがまだ設定されていません。設定のしかたは、トップページ左上の「DEMO」から確認できます。';
    app.addHook('onRequest', async (_req, reply) => privateHeaders(reply));
    acceptForms(app);
    app.get('/login', async (_req, reply) => sendLoginPage(reply, 200, message));
    app.post('/login', async (req, reply) => (submittedPassword(req) ? sendLoginPage(reply, 403, message) : sendLoginPage(reply, 400, 'パスワードを入力してください。')));
    return app;
  }

  // ---- ここから先は、ログイン済みの人だけ（installAccessControl が確認する） ----

  const secrets = [real.fredApiKey, real.jquantsApiKey, real.edinetApiKey].filter((k): k is string => k !== null);
  /** 提供元の応答に、万一 API キーが含まれていても外に出さない */
  const hideKeys = (text: string) => secrets.reduce((t, k) => t.replaceAll(k, '***'), text);

  const request = async (url: string, headers: Record<string, string> = {}): Promise<Upstream> => {
    const res = await fetchFn(url, {
      headers: { 'user-agent': USER_AGENT, ...headers },
      // 確認ページなどへの転送は追わず、そのまま「取得できなかった」と伝える
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return {
      status: res.status,
      type: res.headers.get('content-type'),
      etag: res.headers.get('etag'),
      retryAfter: res.headers.get('retry-after'),
      body: hideKeys(await res.text()),
    };
  };

  /** 通信できなかった場合の応答。URL（キーを含むことがある）は記録しない */
  app.setErrorHandler((err, req, reply) => {
    const status = (err as { statusCode?: number }).statusCode ?? 502;
    if (status >= 500) req.log.warn({ reason: hideKeys(redactUrl(errorMessage(err))) }, 'relay request failed');
    return reply.code(status).send({ error: status >= 500 ? '提供元に接続できませんでした' : 'リクエストを処理できません' });
  });

  if (real.enabled && real.bloomberg) {
    const feeds = new BloombergFeeds(request, now);
    app.get('/v1/relay/bloomberg/feeds/:section/news.rss', async (req, reply) => {
      const { section } = req.params as { section: string };
      if (!(section in BLOOMBERG_SECTIONS) || !real.bloombergFeeds.includes(section)) return notFound(reply);
      const etag = req.headers['x-if-none-match'];
      return forward(reply, await feeds.get(section, typeof etag === 'string' && ETAG_RE.test(etag) ? etag : null));
    });
  }

  if (real.enabled && real.fredApiKey) {
    const key = real.fredApiKey;
    const allowed = new Set(
      [...Object.values(FRED_SERIES), ...(real.fredPersonalSeries ? Object.values(FRED_PERSONAL_SERIES) : [])].flatMap((s) => (s.cross ? [s.series, s.cross] : [s.series])),
    );
    app.get('/v1/relay/fred/series/observations', async (req, reply) => {
      const { series_id: series = '', observation_start: start = '' } = req.query as Record<string, string | undefined>;
      if (!allowed.has(series) || !DATE_RE.test(start)) return badRequest(reply, '対象外の系列または期間です');
      const qs = new URLSearchParams({ series_id: series, api_key: key, file_type: 'json', observation_start: start });
      return forward(reply, await request(`${UPSTREAM_URLS.fred}/series/observations?${qs}`));
    });
  }

  if (real.enabled && real.jquantsApiKey) {
    const headers = { 'x-api-key': real.jquantsApiKey };
    const codes = new Set(INSTRUMENTS.map(jquantsCode));
    const bars = (path: string, needsCode: boolean) =>
      app.get(`/v1/relay/jquants${path}`, async (req, reply) => {
        const q = req.query as Record<string, string | undefined>;
        const params = new URLSearchParams();
        if (needsCode) {
          if (!q.code || !codes.has(q.code)) return badRequest(reply, '対象外の銘柄です');
          params.set('code', q.code);
        }
        if (q.from !== undefined) {
          if (!/^\d{8}$/.test(q.from)) return badRequest(reply, '日付の形式が正しくありません');
          params.set('from', q.from);
        }
        if (q.pagination_key !== undefined) {
          if (!/^[\x20-\x7e]{1,1000}$/.test(q.pagination_key)) return badRequest(reply, 'pagination_key の形式が正しくありません');
          params.set('pagination_key', q.pagination_key);
        }
        const qs = params.toString();
        return forward(reply, await request(`${UPSTREAM_URLS.jquants}${path}${qs ? `?${qs}` : ''}`, headers));
      });
    bars('/equities/bars/daily', true);
    bars('/indices/bars/daily/topix', false);
  }

  if (real.enabled && real.edinetApiKey) {
    const key = real.edinetApiKey;
    app.get('/v1/relay/edinet/documents.json', async (req, reply) => {
      const { date = '' } = req.query as Record<string, string | undefined>;
      if (!DATE_RE.test(date)) return badRequest(reply, '日付の形式が正しくありません');
      const up = await request(`${UPSTREAM_URLS.edinet}/documents.json?${new URLSearchParams({ date, type: '2', 'Subscription-Key': key })}`);
      try {
        up.body = JSON.stringify(trimEdinetList(JSON.parse(up.body)));
      } catch {
        // JSON でない応答（障害時の案内など）はそのまま伝える
      }
      return forward(reply, up);
    });

    app.get('/v1/disclosures/:docID/pdf', async (req, reply) => {
      const { docID } = req.params as { docID: string };
      if (!EDINET_DOC_ID.test(docID)) return notFound(reply, `書類が見つかりません: ${docID}`);
      const res = await fetchFn(`${UPSTREAM_URLS.edinet}/documents/${docID}?${new URLSearchParams({ type: '2', 'Subscription-Key': key })}`, {
        headers: { 'user-agent': USER_AGENT },
        signal: AbortSignal.timeout(PDF_TIMEOUT_MS),
      });
      // 書類がない・キーが無効な場合は、PDF ではなく JSON が返る
      if (!res.ok || !res.body || !(res.headers.get('content-type') ?? '').includes('pdf')) return notFound(reply, `書類が見つかりません: ${docID}`);
      // 応答の大きさの上限（4.5 MB）は、少しずつ送る場合にはかからない
      return reply
        .header('content-type', 'application/pdf')
        .header('content-disposition', `inline; filename="${docID}.pdf"`)
        .header('cache-control', 'private, max-age=86400')
        .send(Readable.fromWeb(res.body as ReadableStream));
    });
  }

  return app;
}
