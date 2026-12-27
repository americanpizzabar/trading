// 一時的な確認用（結果が分かったら消す）: 提供元に Vercel のサーバーから接続できるかを調べる。
// 合言葉を知っている人だけが呼べる。返すのは応答の状態だけで、記事や価格は返さない。
import { createHash } from 'node:crypto';

const KEY_SHA256 = '8f98f64ea7ef72030ae599b2eaa6a50ee3f2b0101ae5b4abf8e023e6b4c471ca';
const TARGETS = {
  bloomberg: 'https://www.bloomberg.com/feeds/markets/news.rss',
  // キーなしで呼ぶので、つながれば「キーがない」という応答になる
  fred: 'https://api.stlouisfed.org/fred/series/observations?series_id=DGS10&file_type=json',
  jquants: 'https://api.jquants.com/v2/equities/bars/daily?code=72030',
  edinet: 'https://api.edinet-fsa.go.jp/api/v2/documents.json?date=2026-12-25&type=2',
};

export default async function handler(req, res) {
  const key = String(req.headers['x-check-key'] ?? '');
  if (createHash('sha256').update(key).digest('hex') !== KEY_SHA256) {
    res.statusCode = 404;
    return res.end();
  }
  const check = async (url) => {
    try {
      const r = await fetch(url, { headers: { 'user-agent': 'atlas-terminal/0.3', accept: 'application/rss+xml, application/json;q=0.9, */*;q=0.5' }, redirect: 'manual', signal: AbortSignal.timeout(15_000) });
      const body = await r.text();
      return { status: r.status, type: r.headers.get('content-type'), items: body.split('<item>').length - 1, bytes: body.length };
    } catch (err) {
      return { error: String(err.cause?.code ?? err.name) };
    }
  };
  const results = Object.fromEntries(await Promise.all(Object.entries(TARGETS).map(async ([name, url]) => [name, await check(url)])));
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  return res.end(JSON.stringify({ region: process.env.VERCEL_REGION, ...results }));
}
