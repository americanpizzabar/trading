import type { NewsArticle } from '@atlas/shared';
import { hashId } from '../lib/hash';
import { background, type Timer } from '../lib/timers';
import { NewsProvider } from './base';
import { errorMessage, getText, HttpError, RequestQueue, type FetchFn } from './http';
import type { Backoff } from './index';
import { parseRss, type RssItem } from './rss';
import { UPSTREAM_URLS } from './urls';

/**
 * Bloomberg が公開している RSS の分野。URL は https://www.bloomberg.com/feeds/<分野>/news.rss
 * （feeds.bloomberg.com/<分野>/news.rss はここへ転送される）
 */
export const BLOOMBERG_SECTIONS: Record<string, string> = {
  markets: '市場',
  economics: '経済',
  technology: 'テクノロジー',
  industries: '産業',
  politics: '政治',
  crypto: '暗号資産',
};

export const BLOOMBERG_TERMS = 'https://www.bloomberg.com/notices/tos/';

const HOUR = 3_600_000;
/** これより古い記事は取り込まない（更新の止まった分野の古い記事を並べないため） */
const MAX_AGE_MS = 72 * HOUR;
/** フィードに載らなくなってからこの時間が過ぎた記事は消す。蓄積はしない */
const KEEP_MS = 24 * HOUR;
/** アクセスを断られたことを示す応答 */
export const REFUSED_STATUSES: readonly number[] = [401, 403, 429, 451];
/** アクセスを断られたときに、次に試すまでの時間（429 は RATE_LIMITED_WAIT_MS か Retry-After の長いほう） */
export const REFUSED_WAIT_MS = 6 * HOUR;
export const RATE_LIMITED_WAIT_MS = 1 * HOUR;

interface Section {
  id: string;
  label: string;
  etag: string | null;
  /** 最後に取得したフィードに載っていた記事 */
  current: string[];
  /** 一度でも取得できたか */
  loaded: boolean;
  /** 404 など、この分野のフィードがない */
  gone: boolean;
  error: string | null;
}

interface Entry {
  article: NewsArticle;
  item: RssItem;
  labels: string[];
  lastSeen: number;
}

export interface BloombergOptions {
  /** 取得する分野（BLOOMBERG_SECTIONS のキー） */
  sections?: string[];
  /** 銘柄・トピックなどを付ける（ローカルの規則だけを使う。外部の AI には渡さない） */
  tag: (article: NewsArticle) => NewsArticle;
  /** 記事を配信する。silent=true は新着として扱わない取り込み */
  publish: (article: NewsArticle, opts: { silent: boolean }) => boolean;
  /** 見出しなどが更新された記事を差し替える */
  replace: (article: NewsArticle) => void;
  remove: (id: string) => void;
  /** 画面を開いている人がいるか。いない間は取得を休む */
  hasViewers?: () => boolean;
  fetch?: FetchFn;
  baseUrl?: string;
  pollMs?: number;
  /** 分野ごとのリクエストの間隔 */
  minIntervalMs?: number;
  /** 断られたあとに次に試してよい時刻の控え。起動し直してもすぐに試さないようにする */
  backoff?: Backoff;
  now?: () => number;
}

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** 記事 ID。guid が想定外の形ならハッシュにする */
export function bloombergArticleId(guid: string): string {
  return `bbg:${/^[\w-]{1,64}$/.test(guid) ? guid : hashId(guid)}`;
}

/** Bloomberg の記事ページの URL だけを通す */
export function bloombergUrl(link: string): string | null {
  try {
    const u = new URL(link);
    return u.protocol === 'https:' && (u.hostname === 'bloomberg.com' || u.hostname.endsWith('.bloomberg.com')) ? u.href : null;
  } catch {
    return null;
  }
}

/**
 * Bloomberg の公式 RSS（見出し・概要・記事へのリンク）をニュースとして表示する。
 *
 * 個人の非営利利用に限る。利用規約に合わせて次のようにする:
 * - 記事ページは取得しない。続きは Bloomberg のサイトで読む
 * - アプリ自身の User-Agent で取得し、断られたら回避せずに間を空ける
 * - メモリに一時的に置くだけで、保存・再配信はしない（公開サーバーでは無効）
 * - 著作権表示を付け、外部の AI には渡さない（noAi）
 */
export class BloombergProvider extends NewsProvider {
  readonly id = 'bloomberg' as const;
  readonly name = 'Bloomberg';
  readonly description = '世界の金融ニュース（公式 RSS の見出しと概要・英語）';
  override readonly attribution =
    '見出しと概要の著作権は Bloomberg L.P. に帰属します。個人の非営利利用に限ります。続きは Bloomberg のサイトでお読みください。';
  override readonly termsUrl = BLOOMBERG_TERMS;

  private readonly opts: Required<Omit<BloombergOptions, 'sections'>>;
  private readonly sections: Section[];
  private readonly entries = new Map<string, Entry>();
  private readonly queue: RequestQueue;
  private timer: Timer | null = null;
  private stopped = true;
  private polling = false;
  /** 見ている人がいないため取得を休んでいる */
  private sleeping = false;
  private failures = 0;

  constructor(opts: BloombergOptions) {
    super();
    this.opts = {
      tag: opts.tag,
      publish: opts.publish,
      replace: opts.replace,
      remove: opts.remove,
      hasViewers: opts.hasViewers ?? (() => true),
      fetch: opts.fetch ?? ((u, i) => fetch(u, i)),
      baseUrl: (opts.baseUrl ?? UPSTREAM_URLS.bloomberg).replace(/\/$/, ''),
      pollMs: opts.pollMs ?? 5 * 60_000,
      minIntervalMs: opts.minIntervalMs ?? 2_000,
      backoff: opts.backoff ?? { load: async () => 0, save: async () => undefined },
      now: opts.now ?? Date.now,
    };
    this.queue = new RequestQueue(this.opts.minIntervalMs);
    this.sections = (opts.sections ?? Object.keys(BLOOMBERG_SECTIONS))
      .filter((id) => id in BLOOMBERG_SECTIONS)
      .map((id) => ({ id, label: BLOOMBERG_SECTIONS[id] as string, etag: null, current: [], loaded: false, gone: false, error: null }));
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    if (this.sections.length === 0) {
      this.setState('error', '取得する分野がありません（ATLAS_BLOOMBERG_FEEDS を確認してください）');
      return;
    }
    this.setState('starting', '見出しを読み込み中');
    void this.begin();
  }

  private async begin(): Promise<void> {
    const wait = (await this.opts.backoff.load().catch(() => 0)) - this.opts.now();
    if (this.stopped) return;
    if (wait <= 0) return this.poll();
    this.setState('error', `前回アクセスを断られたため、約 ${Math.max(1, Math.round(wait / HOUR))} 時間後まで待っています`);
    this.schedule(Math.min(wait, REFUSED_WAIT_MS));
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** 画面が開かれたときに呼ぶ。休んでいた場合はすぐに取得する */
  wake(): void {
    if (!this.sleeping || this.stopped) return;
    this.sleeping = false;
    void this.poll();
  }

  private schedule(ms: number): void {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.opts.hasViewers()) void this.poll();
      else this.sleeping = true;
    }, ms);
    background(this.timer);
  }

  /** 全分野を 1 回ずつ取得する */
  async poll(): Promise<void> {
    if (this.stopped || this.polling) return;
    this.polling = true;
    let wait = this.opts.pollMs;
    try {
      let ok = 0;
      let refused: HttpError | null = null;
      for (const s of this.sections) {
        if (this.stopped) return;
        if (s.gone) continue;
        try {
          await this.pollSection(s);
          s.error = null;
          ok++;
        } catch (err) {
          s.error = err instanceof HttpError ? `HTTP ${err.status}` : errorMessage(err);
          if (err instanceof HttpError && (err.status === 404 || err.status === 410)) s.gone = true;
          if (err instanceof HttpError && REFUSED_STATUSES.includes(err.status)) {
            // 断られたら、残りの分野も含めてここでやめる
            refused = err;
            break;
          }
        }
      }
      this.expire();
      if (ok > 0) this.touch(this.opts.now());
      if (refused) {
        wait = refused.status === 429 ? Math.max(refused.retryAfterMs ?? 0, RATE_LIMITED_WAIT_MS) : REFUSED_WAIT_MS;
        void this.opts.backoff.save(this.opts.now() + wait).catch(() => undefined);
        this.setState(
          this.entries.size > 0 ? 'degraded' : 'error',
          `アクセスを断られました（HTTP ${refused.status}）。約 ${Math.round(wait / HOUR)} 時間後にもう一度試します`,
        );
        return;
      }
      this.failures = ok > 0 ? 0 : this.failures + 1;
      if (this.failures > 1) wait = Math.min(this.opts.pollMs * 2 ** (this.failures - 1), REFUSED_WAIT_MS);
      this.report(ok);
    } finally {
      this.polling = false;
      this.schedule(wait);
    }
  }

  private report(ok: number): void {
    const failed = this.sections.filter((s) => s.error);
    const detail = clip(failed.map((s) => `${s.label}（${s.error}）`).join('、'), 200);
    if (ok === 0) {
      this.setState(this.entries.size > 0 ? 'degraded' : 'error', `取得に失敗: ${detail}`);
      return;
    }
    const labels = (list: Section[]) => list.map((s) => s.label).join('・');
    const quiet = this.sections.filter((s) => s.loaded && s.current.length === 0);
    const active = this.sections.filter((s) => s.loaded && s.current.length > 0);
    const parts = [`${this.entries.size} 件を表示中${active.length > 0 ? `（${labels(active)}）` : ''}`];
    if (quiet.length > 0) parts.push(`直近 ${MAX_AGE_MS / HOUR} 時間の記事がない分野: ${labels(quiet)}`);
    if (failed.length > 0) parts.push(`取得できない分野: ${detail}`);
    this.setState(failed.length > 0 ? 'degraded' : 'ok', parts.join('。'));
  }

  private async pollSection(s: Section): Promise<void> {
    const url = `${this.opts.baseUrl}/feeds/${s.id}/news.rss`;
    const res = await this.queue.run(() =>
      getText(this.opts.fetch, url, {
        headers: { accept: 'application/rss+xml, application/xml;q=0.9, text/xml;q=0.8', ...(s.etag ? { 'if-none-match': s.etag } : {}) },
        allowNotModified: true,
        // 確認ページなどへの転送は追わず、取得できなかったものとして扱う
        redirect: 'manual',
      }),
    );
    if (this.stopped) return;
    const now = this.opts.now();
    if (res.status === 304) {
      for (const guid of s.current) this.seen(guid, now);
      return;
    }
    const feed = parseRss(res.text);
    const silent = !s.loaded;
    const items = feed.items
      .map((item) => ({ item, at: Math.min(item.publishedAt ?? now, now) }))
      .filter(({ at }) => now - at <= MAX_AGE_MS)
      .sort((a, b) => a.at - b.at);
    for (const { item, at } of items) this.ingest(s, item, at, feed.copyright, silent, now);
    s.current = items.map(({ item }) => item.guid);
    s.etag = res.headers.get('etag');
    s.loaded = true;
  }

  private seen(guid: string, now: number): void {
    const e = this.entries.get(guid);
    if (e) e.lastSeen = now;
  }

  private ingest(s: Section, item: RssItem, publishedAt: number, copyright: string | null, silent: boolean, now: number): void {
    const prev = this.entries.get(item.guid);
    const labels = prev ? (prev.labels.includes(s.label) ? prev.labels : [...prev.labels, s.label]) : [s.label];
    const changed = !prev || prev.labels !== labels || prev.item.title !== item.title || prev.item.description !== item.description || prev.item.link !== item.link;
    if (!changed) {
      prev.lastSeen = now;
      return;
    }
    const url = bloombergUrl(item.link);
    const article = this.opts.tag({
      id: bloombergArticleId(item.guid),
      source: 'Bloomberg',
      publishedAt,
      receivedAt: prev?.article.receivedAt ?? now,
      language: 'en',
      headline: clip(item.title, 300),
      body: clip(item.description, 1_000),
      url,
      urgency: 'NORMAL',
      topics: url?.includes('/news/videos/') ? ['動画', ...labels] : labels,
      regions: [],
      tickers: [],
      sentiment: null,
      impact: null,
      headlineJa: null,
      summaryJa: null,
      enrichedBy: null,
      demo: false,
      rights: copyright ? clip(copyright, 200) : 'Copyright Bloomberg L.P.',
      noAi: true,
    });
    this.entries.set(item.guid, { article, item, labels, lastSeen: now });
    if (prev) this.opts.replace(article);
    else this.opts.publish(article, { silent });
  }

  private expire(): void {
    const now = this.opts.now();
    for (const [guid, e] of this.entries) {
      if (now - e.lastSeen <= KEEP_MS) continue;
      this.entries.delete(guid);
      this.opts.remove(e.article.id);
    }
  }
}
