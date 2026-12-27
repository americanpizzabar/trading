import { createHash, createHmac, scryptSync, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { AccessMode } from '@atlas/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AccessSettings } from './config';

// サーバーへのアクセス制限（自分専用にするためのパスワード）
// - セッションは署名付き Cookie だけで管理する。サーバーを再起動しても有効で、パスワードを変えると無効になる
// - パスワードの総当たりは、接続元ごとと全体の両方で回数を制限する

const LOOPBACK_NAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export const isLoopbackHost = (host: string): boolean => LOOPBACK_NAMES.has(host.toLowerCase()) || /^127(?:\.\d{1,3}){3}$/.test(host);

/** Origin ヘッダーがこのパソコンのページを指しているか */
export function isLoopbackOrigin(origin: string): boolean {
  try {
    return isLoopbackHost(new URL(origin).hostname);
  } catch {
    return false;
  }
}

/** WebSocket の接続元のページが、このサーバー自身のページか（ブラウザのページは Host も X-Forwarded-Host も偽れない） */
function sameSite(req: IncomingMessage): boolean {
  const forwarded = req.headers['x-forwarded-host'];
  const hosts = [req.headers.host, ...(typeof forwarded === 'string' ? forwarded.split(',') : [])].map((h) => h?.trim().toLowerCase());
  try {
    return hosts.includes(new URL(req.headers.origin ?? '').host);
  } catch {
    return false;
  }
}

export const SESSION_COOKIE = 'atlas_session';
const SESSION_MS = 30 * 86_400_000;

export function cookieValue(header: string | undefined, name: string): string | null {
  for (const part of (header ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

const digest = (s: string) => createHash('sha256').update(s).digest();

/** パスワードの照合と、署名付きセッションの発行・検証 */
export class SessionGate {
  private readonly expected: Buffer;
  private readonly key: Buffer;

  constructor(
    password: string,
    private readonly now: () => number = Date.now,
  ) {
    this.expected = digest(password);
    // Cookie が漏れても総当たりでパスワードを割り出しにくいよう、計算の重い関数で鍵を作る
    this.key = scryptSync(password, 'atlas-terminal/session', 32);
  }

  check(password: string): boolean {
    return timingSafeEqual(digest(password), this.expected);
  }

  private sign(expires: string): Buffer {
    return createHmac('sha256', this.key).update(expires).digest();
  }

  issue(): string {
    const expires = (this.now() + SESSION_MS).toString(36);
    return `${expires}.${this.sign(expires).toString('base64url')}`;
  }

  verify(token: string | null): boolean {
    const m = /^([0-9a-z]{1,12})\.([\w-]{43})$/.exec(token ?? '');
    if (!m) return false;
    const signature = Buffer.from(m[2] as string, 'base64url');
    const expected = this.sign(m[1] as string);
    return signature.length === expected.length && timingSafeEqual(signature, expected) && Number.parseInt(m[1] as string, 36) > this.now();
  }
}

/** ログイン失敗の回数制限（一定時間あたり） */
export class FailureLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly perClient = 10,
    private readonly total = 200,
    private readonly windowMs = 10 * 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  private recent(key: string): number[] {
    const from = this.now() - this.windowMs;
    const list = (this.hits.get(key) ?? []).filter((t) => t > from);
    if (list.length > 0) this.hits.set(key, list);
    else this.hits.delete(key);
    return list;
  }

  blocked(client: string): boolean {
    return this.recent(`c:${client}`).length >= this.perClient || this.recent('total').length >= this.total;
  }

  fail(client: string): void {
    for (const key of [`c:${client}`, 'total']) this.hits.set(key, [...this.recent(key), this.now()]);
    // 古い接続元の記録をためない
    if (this.hits.size > 1_000) for (const key of [...this.hits.keys()]) this.recent(key);
  }
}

function loginPage(message: string | null): string {
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>ATLAS Terminal ログイン</title>
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0e14;color:#e6e9ef;font:15px/1.6 system-ui,"Hiragino Sans","Noto Sans JP",sans-serif}
form{width:min(340px,calc(100vw - 32px));padding:24px;border:1px solid #232a36;border-radius:10px;background:#121722}
h1{margin:0 0 16px;font-size:18px;letter-spacing:.08em}
label{display:block;margin-bottom:6px;font-size:13px;color:#a8b0bf}
input[type=password]{width:100%;padding:10px 12px;border:1px solid #334055;border-radius:6px;background:#0b0e14;color:inherit;font:inherit}
input:focus-visible,button:focus-visible{outline:2px solid #f5a623;outline-offset:1px}
button{width:100%;margin-top:14px;padding:10px;border:0;border-radius:6px;background:#f5a623;color:#0b0e14;font:inherit;font-weight:600;cursor:pointer}
p{margin:12px 0 0;font-size:13px;color:#ff9a8a}
</style>
</head>
<body>
<form method="post" action="/login">
<h1>ATLAS Terminal</h1>
<input type="text" name="username" value="atlas" autocomplete="username" hidden>
<label for="password">パスワード</label>
<input id="password" type="password" name="password" autocomplete="current-password" required autofocus>
<button type="submit">ログイン</button>
${message ? `<p role="alert">${message}</p>` : ''}
</form>
</body>
</html>`;
}

const LOGIN_CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

/** ログイン画面を返す */
export function sendLoginPage(reply: FastifyReply, status: number, message: string | null): FastifyReply {
  return reply.code(status).header('content-security-policy', LOGIN_CSP).header('cache-control', 'no-store').type('text/html; charset=utf-8').send(loginPage(message));
}

/** ログインの送信内容（application/x-www-form-urlencoded）を読めるようにする */
export function acceptForms(app: FastifyInstance): void {
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 4_096 }, (_req, body, done) => {
    done(null, Object.fromEntries(new URLSearchParams(String(body))));
  });
}

/** 送信されたパスワード。設定側のパスワードも前後の空白を除いているため、入力側でも除く */
export function submittedPassword(req: FastifyRequest): string {
  const { password } = (req.body ?? {}) as { password?: unknown };
  return typeof password === 'string' ? password.trim() : '';
}

/** どの応答にも付けるヘッダー（検索に載せない・ほかのサイトに埋め込ませない） */
export function privateHeaders(reply: FastifyReply): void {
  reply.header('x-robots-tag', 'noindex, nofollow').header('x-frame-options', 'DENY').header('x-content-type-options', 'nosniff');
}

export interface AccessControl {
  mode: AccessMode;
  /** パスワード制で、ログイン済みか */
  signedIn(cookie: string | undefined): boolean;
  /** WebSocket の接続を受け付けてよいか */
  allowUpgrade(req: IncomingMessage): boolean;
}

/** アクセス範囲に応じた制限をアプリに組み込む。ルートを登録する前に呼ぶ */
export function installAccessControl(app: FastifyInstance, settings: AccessSettings, now: () => number = Date.now): AccessControl {
  if (settings.mode === 'public') return { mode: 'public', signedIn: () => false, allowUpgrade: () => true };
  if (settings.mode === 'loopback' || !settings.password) {
    // ほかのサイトのページから、このパソコンのサーバーに接続させない
    return { mode: 'loopback', signedIn: () => false, allowUpgrade: (req) => !req.headers.origin || isLoopbackOrigin(req.headers.origin) || sameSite(req) };
  }

  const gate = new SessionGate(settings.password, now);
  const limiter = new FailureLimiter(undefined, undefined, undefined, now);
  const signedIn = (cookie: string | undefined) => gate.verify(cookieValue(cookie, SESSION_COOKIE));
  // X-Forwarded-Proto を偽っても、変わるのは送った本人の Cookie の属性だけ
  const isHttps = (req: FastifyRequest) => req.protocol === 'https' || String(req.headers['x-forwarded-proto'] ?? '').split(',')[0]?.trim() === 'https';
  const setCookie = (req: FastifyRequest, reply: FastifyReply, value: string, maxAgeSec: number) =>
    reply.header('set-cookie', `${SESSION_COOKIE}=${value}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; SameSite=Lax${isHttps(req) ? '; Secure' : ''}`);
  acceptForms(app);

  app.addHook('onRequest', async (req, reply) => {
    privateHeaders(reply);
    const path = req.url.split('?')[0] ?? '';
    if (path === '/login' || path === '/logout' || path === '/v1/health') return;
    if (signedIn(req.headers.cookie)) return;
    if (path.startsWith('/v1/') || req.method !== 'GET') return reply.code(401).send({ error: 'ログインが必要です' });
    return reply.redirect('/login', 302);
  });

  app.get('/login', async (req, reply) => (signedIn(req.headers.cookie) ? reply.redirect('/', 302) : sendLoginPage(reply, 200, null)));

  app.post('/login', async (req, reply) => {
    if (limiter.blocked(req.ip)) return sendLoginPage(reply, 429, '失敗が続いたため、一時的にログインを止めています。10 分ほど待ってからお試しください。');
    if (!gate.check(submittedPassword(req))) {
      limiter.fail(req.ip);
      return sendLoginPage(reply, 401, 'パスワードが違います。');
    }
    setCookie(req, reply, gate.issue(), SESSION_MS / 1000);
    return reply.redirect('/', 303);
  });

  app.post('/logout', async (req, reply) => {
    setCookie(req, reply, '', 0);
    return reply.redirect('/login', 303);
  });

  return {
    mode: 'password',
    signedIn,
    allowUpgrade: (req) => signedIn(req.headers.cookie) && (!req.headers.origin || sameSite(req)),
  };
}
