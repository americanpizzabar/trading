import { INSTRUMENTS, type NewsArticle, type NewsUrgency } from '@atlas/shared';
import { background, type Timer } from '../lib/timers';
import { NewsProvider } from './base';
import { errorMessage, fetchWithTimeout, getJson, HttpError, RequestQueue, type FetchFn } from './http';
import { UPSTREAM_URLS } from './urls';

/** EDINET API v2 書類一覧（type=2）の 1 件（必要な項目のみ） */
export interface EdinetDoc {
  docID: string;
  edinetCode: string | null;
  secCode: string | null;
  filerName: string | null;
  docTypeCode: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  submitDateTime: string | null;
  docDescription: string | null;
  currentReportReason: string | null;
  withdrawalStatus: string | null;
  disclosureStatus?: string | null;
  pdfFlag: string | null;
  parentDocID?: string | null;
}

interface EdinetList {
  metadata?: { status?: string; message?: string; resultset?: { count?: number } };
  results?: EdinetDoc[];
  // キーが無効な場合
  StatusCode?: number;
  message?: string;
}

interface DocType {
  label: string;
  urgency: NewsUrgency;
  impact: number;
}

/** 表示対象の書類種別（訂正・確認書などは除外） */
export const EDINET_DOC_TYPES: Record<string, DocType> = {
  '030': { label: '有価証券届出書', urgency: 'NORMAL', impact: 55 },
  '120': { label: '有価証券報告書', urgency: 'NORMAL', impact: 50 },
  '140': { label: '四半期報告書', urgency: 'NORMAL', impact: 45 },
  '160': { label: '半期報告書', urgency: 'NORMAL', impact: 45 },
  '180': { label: '臨時報告書', urgency: 'BREAKING', impact: 65 },
  '220': { label: '自己株券買付状況報告書', urgency: 'NORMAL', impact: 40 },
  '240': { label: '公開買付届出書', urgency: 'BREAKING', impact: 85 },
  '260': { label: '公開買付撤回届出書', urgency: 'BREAKING', impact: 80 },
  '270': { label: '公開買付報告書', urgency: 'NORMAL', impact: 60 },
  '290': { label: '意見表明報告書', urgency: 'BREAKING', impact: 75 },
  '350': { label: '大量保有報告書', urgency: 'NORMAL', impact: 55 },
};

export const EDINET_DOC_ID = /^S[0-9A-Z]{7}$/;
const JST_OFFSET_MS = 9 * 3_600_000;

/** EDINET の提出日時（"YYYY-MM-DD hh:mm", 日本時間）を UNIX ミリ秒に変換する */
export function parseJst(s: string | null): number | null {
  const m = s ? /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(s) : null;
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])) - JST_OFFSET_MS;
}

/** 日本時間での日付（YYYY-MM-DD） */
export function jstDate(ms: number): string {
  return new Date(ms + JST_OFFSET_MS).toISOString().slice(0, 10);
}

/** 証券コード（5 桁）→ 銘柄 ID */
function buildSecCodeMap(): Map<string, string> {
  const m = new Map<string, string>();
  for (const i of INSTRUMENTS) if (i.exchange === 'TSE' && i.assetClass === 'equity') m.set(`${i.symbol}0`, i.id);
  return m;
}

export function docToArticle(doc: EdinetDoc, instrumentId: string, receivedAt: number): NewsArticle | null {
  const type = doc.docTypeCode ? EDINET_DOC_TYPES[doc.docTypeCode] : undefined;
  const publishedAt = parseJst(doc.submitDateTime);
  if (!type || publishedAt == null || !EDINET_DOC_ID.test(doc.docID)) return null;
  const filer = doc.filerName ?? '提出者不明';
  const desc = doc.docDescription ?? type.label;
  const summary: string[] = [`書類種別: ${type.label}`];
  if (doc.periodStart && doc.periodEnd) summary.push(`対象期間: ${doc.periodStart} 〜 ${doc.periodEnd}`);
  if (doc.currentReportReason) summary.push(`提出事由: ${doc.currentReportReason}`);
  summary.push('出典: EDINET（金融庁）。本アプリで加工して表示しています。');
  const headline = `${filer}、${desc}を提出`;
  return {
    id: `edinet:${doc.docID}`,
    source: 'EDINET',
    publishedAt,
    receivedAt,
    language: 'ja',
    headline,
    body: summary.join('\n'),
    url: doc.pdfFlag === '1' ? `/v1/disclosures/${doc.docID}/pdf` : null,
    urgency: type.urgency,
    topics: ['開示'],
    regions: ['JP'],
    tickers: [instrumentId],
    // 書類の種類だけでは方向性は判断できない
    sentiment: null,
    impact: type.impact,
    headlineJa: headline,
    summaryJa: summary,
    enrichedBy: 'heuristic',
    demo: false,
  };
}

/**
 * 書類一覧を、表示する銘柄・書類種別・項目だけに絞る。
 * 全社分の一覧は 1 日で数 MB になることがあり、中継サーバーの応答の上限（4.5 MB）を超えるため
 */
export function trimEdinetList(list: unknown): unknown {
  const { results, ...rest } = (list ?? {}) as EdinetList;
  if (!Array.isArray(results)) return list;
  const codes = buildSecCodeMap();
  const kept = results.filter((d) => d.withdrawalStatus === '0' && d.secCode != null && codes.has(d.secCode) && d.docTypeCode != null && d.docTypeCode in EDINET_DOC_TYPES);
  return {
    ...rest,
    results: kept.map(
      ({ docID, edinetCode, secCode, filerName, docTypeCode, periodStart, periodEnd, submitDateTime, docDescription, currentReportReason, withdrawalStatus, pdfFlag }): EdinetDoc => ({
        docID,
        edinetCode,
        secCode,
        filerName,
        docTypeCode,
        periodStart,
        periodEnd,
        submitDateTime,
        docDescription,
        currentReportReason,
        withdrawalStatus,
        pdfFlag,
      }),
    ),
  };
}

export interface EdinetOptions {
  apiKey: string;
  /** 記事を配信する（既に配信済みなら false を返す） */
  publish: (article: NewsArticle, opts: { silent: boolean }) => boolean;
  fetch?: FetchFn;
  baseUrl?: string;
  pollMs?: number;
  /** 起動時にさかのぼって読み込む日数（通知はしない） */
  seedDays?: number;
  now?: () => number;
}

/**
 * EDINET（金融庁）: ウォッチ対象の日本株について、法定開示書類の提出をニュースとして配信する。
 * 書類 PDF は API キーをサーバー内に留めたまま中継する（/v1/disclosures/:docID/pdf）。
 */
export class EdinetProvider extends NewsProvider {
  readonly id = 'edinet' as const;
  readonly name = 'EDINET';
  readonly description = '日本株の法定開示（有報・臨時報告書・大量保有など）';
  override readonly attribution =
    '出典：EDINET閲覧（提出）サイト（https://disclosure2.edinet-fsa.go.jp/）。公共データ利用規約（PDL1.0）に基づき、本アプリで加工して表示しています。';
  override readonly termsUrl = 'https://www.digital.go.jp/resources/open_data/public_data_license_v1.0';

  private readonly opts: Required<Omit<EdinetOptions, 'fetch'>> & { fetch: FetchFn };
  private readonly secCodes = buildSecCodeMap();
  private readonly queue = new RequestQueue(1000);
  /** 配信した書類（PDF 中継の対象） */
  private readonly known = new Set<string>();
  private timer: Timer | null = null;
  private stopped = true;
  private delivered = 0;

  constructor(opts: EdinetOptions) {
    super();
    this.opts = {
      fetch: opts.fetch ?? ((u, i) => fetch(u, i)),
      baseUrl: (opts.baseUrl ?? UPSTREAM_URLS.edinet).replace(/\/$/, ''),
      pollMs: opts.pollMs ?? 10 * 60_000,
      seedDays: opts.seedDays ?? 3,
      now: opts.now ?? Date.now,
      apiKey: opts.apiKey,
      publish: opts.publish,
    };
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.setState('starting', '直近の開示書類を読み込み中');
    void this.seed();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(ms: number): void {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.poll(), ms);
    background(this.timer);
  }

  /** 起動時: 直近数日分を通知なしで読み込む */
  async seed(): Promise<void> {
    const now = this.opts.now();
    const dates: string[] = [];
    for (let d = this.opts.seedDays; d >= 1; d--) dates.push(jstDate(now - d * 86_400_000));
    try {
      for (const date of dates) {
        if (this.stopped) return;
        await this.ingest(date, true);
      }
    } catch (err) {
      if (this.fail(err)) return;
    }
    await this.poll(true);
  }

  /** 当日分を取得し、新しい書類を配信する */
  async poll(silent = false): Promise<void> {
    if (this.stopped) return;
    try {
      const count = await this.ingest(jstDate(this.opts.now()), silent);
      this.touch(this.opts.now());
      this.setState('ok', `直近の配信: ${this.delivered} 件（今回 ${count} 件）`);
      this.schedule(this.opts.pollMs);
    } catch (err) {
      if (!this.fail(err)) this.schedule(this.opts.pollMs);
    }
  }

  /** エラー時の状態更新。再試行しても無駄な場合は true を返す */
  private fail(err: unknown): boolean {
    if (err instanceof HttpError && (err.status === 401 || err.status === 403)) {
      this.setState('error', 'API キーが無効です（EDINET_API_KEY を確認してください）');
      this.stop();
      return true;
    }
    this.setState(this.delivered > 0 ? 'degraded' : 'error', `取得に失敗: ${errorMessage(err)}`);
    return false;
  }

  private async ingest(date: string, silent: boolean): Promise<number> {
    const qs = new URLSearchParams({ date, type: '2', 'Subscription-Key': this.opts.apiKey });
    const url = `${this.opts.baseUrl}/documents.json?${qs.toString()}`;
    const res = await this.queue.run(() => getJson<EdinetList>(this.opts.fetch, url));
    if (res.StatusCode && res.StatusCode !== 200) throw new HttpError(res.StatusCode, url, res.message ?? '');
    const status = res.metadata?.status;
    if (status && status !== '200') throw new HttpError(Number(status) || 500, url, res.metadata?.message ?? '');
    let count = 0;
    const receivedAt = this.opts.now();
    for (const doc of res.results ?? []) {
      if (doc.withdrawalStatus !== '0') continue;
      const instrumentId = doc.secCode ? this.secCodes.get(doc.secCode) : undefined;
      if (!instrumentId) continue;
      const article = docToArticle(doc, instrumentId, receivedAt);
      if (!article) continue;
      this.known.add(doc.docID);
      if (this.opts.publish(article, { silent })) {
        count++;
        this.delivered++;
      }
    }
    return count;
  }

  /** 配信済みの書類の PDF を取得する（キーはサーバー内に留める） */
  async fetchPdf(docID: string): Promise<Response | null> {
    if (!EDINET_DOC_ID.test(docID) || !this.known.has(docID)) return null;
    const qs = new URLSearchParams({ type: '2', 'Subscription-Key': this.opts.apiKey });
    const url = `${this.opts.baseUrl}/documents/${docID}?${qs.toString()}`;
    const res = await fetchWithTimeout(this.opts.fetch, url, { timeoutMs: 60_000 });
    // 書類がない・キーが無効な場合は PDF ではなく JSON が返る
    if (!(res.headers.get('content-type') ?? '').includes('pdf')) return null;
    return res;
  }
}
