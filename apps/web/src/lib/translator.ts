// 端末内翻訳（英語 → 日本語）。Chrome / Edge に内蔵の Translator API を使う。
// 無料で、キーも登録も要らず、原文を外部に送らない。訳はメモリに置くだけで保存しない。

interface LanguagePair {
  sourceLanguage: string;
  targetLanguage: string;
}

/** Translator API のうち、このアプリで使う部分 */
export interface TranslatorSession {
  translate(text: string): Promise<string>;
  destroy(): void;
}

export interface TranslatorApi {
  availability(pair: LanguagePair): Promise<'unavailable' | 'downloadable' | 'downloading' | 'available'>;
  create(opts: LanguagePair & { signal?: AbortSignal; monitor?: (m: EventTarget) => void }): Promise<TranslatorSession>;
}

export interface TranslationSnapshot {
  status: 'off' | 'preparing' | 'on';
  /** 翻訳データのダウンロードの進み具合（0〜1）。不明・不要なら null */
  progress: number | null;
  /** 原文 → 訳。訳せなかった原文は空文字 */
  texts: Record<string, string>;
}

export interface TranslatorDeps {
  /** ブラウザーが対応していなければ null */
  api: () => TranslatorApi | null;
  /** 訳したい原文（優先順） */
  wanted: () => string[];
  onChange: (patch: Partial<TranslationSnapshot>) => void;
  notify: (message: string) => void;
  /** 次に開いたときのために、使っているかどうかを覚える */
  remember: (on: boolean) => void;
  /** 準備が進まないときに知らせるまでの時間 */
  stallMs?: number;
}

const EN_JA: LanguagePair = { sourceLanguage: 'en', targetLanguage: 'ja' };
const MAX_FAILURES = 3;

export const UNSUPPORTED = 'このブラウザーには翻訳機能がありません。パソコンの Chrome か Edge の最新版で開くと、無料で使えます。';

export function translatorApi(scope: object = globalThis): TranslatorApi | null {
  return 'Translator' in scope ? (scope as { Translator: TranslatorApi }).Translator : null;
}

function reason(err: unknown): string {
  const name = err instanceof Error || err instanceof DOMException ? err.name : '';
  if (name === 'NotAllowedError') return 'ブラウザーに止められました。もう一度ボタンを押しても使えない場合は、ブラウザーの設定で翻訳が無効になっています。';
  if (name === 'NotSupportedError') return 'この端末では翻訳を使えませんでした。ディスクの空き容量と、データ節約の設定を確認してください。';
  return `翻訳の準備に失敗しました${name ? `（${name}）` : ''}。時間をおいて、もう一度お試しください。`;
}

export class OnDeviceTranslator {
  private session: TranslatorSession | null = null;
  private abort: AbortController | null = null;
  /** 訳している最中のセッション（同じセッションで二重に動かさない） */
  private pumping: TranslatorSession | null = null;
  private failures = 0;
  private texts: Record<string, string> = {};

  constructor(private readonly deps: TranslatorDeps) {}

  /** ボタンが押されたとき。最初のダウンロードにはユーザーの操作が必要なため、押された直後に準備を始める */
  toggle(): void {
    if (this.session || this.abort) {
      this.stop();
      this.deps.remember(false);
      return;
    }
    const api = this.deps.api();
    if (api) void this.start(api, true);
    else this.deps.notify(UNSUPPORTED);
  }

  /** 前回使っていた場合に、ダウンロードなしで始められるなら再開する */
  async resume(): Promise<void> {
    const api = this.deps.api();
    try {
      if (api && (await api.availability(EN_JA)) === 'available' && !this.session && !this.abort) await this.start(api, false);
    } catch {
      // 使えなければ、ボタンが押されるのを待つ
    }
  }

  private async start(api: TranslatorApi, byUser: boolean): Promise<void> {
    const abort = new AbortController();
    this.abort = abort;
    this.deps.onChange({ status: 'preparing', progress: null });
    let lastProgress = 0;
    const stalled = setInterval(() => {
      if (Date.now() - lastProgress < (this.deps.stallMs ?? 30_000)) return;
      clearInterval(stalled);
      if (byUser) this.deps.notify('翻訳の準備に時間がかかっています。翻訳データをダウンロードできない環境では使えません。ボタンをもう一度押すと中止します。');
    }, this.deps.stallMs ?? 30_000);
    try {
      const session = await api.create({
        ...EN_JA,
        signal: abort.signal,
        monitor: (m) =>
          m.addEventListener('downloadprogress', (e) => {
            const { loaded, total } = e as ProgressEvent;
            lastProgress = Date.now();
            if (!abort.signal.aborted) this.deps.onChange({ progress: Math.min(1, Math.max(0, total > 0 ? loaded / total : loaded)) });
          }),
      });
      if (abort.signal.aborted) {
        session.destroy();
        return;
      }
      this.session = session;
      this.failures = 0;
      this.deps.onChange({ status: 'on', progress: null });
      this.deps.remember(true);
      void this.pump();
    } catch (err) {
      if (abort.signal.aborted) return;
      this.deps.onChange({ status: 'off', progress: null });
      if (byUser) this.deps.notify(reason(err));
    } finally {
      clearInterval(stalled);
      if (this.abort === abort) this.abort = null;
    }
  }

  private stop(): void {
    this.abort?.abort();
    this.abort = null;
    this.session?.destroy();
    this.session = null;
    this.deps.onChange({ status: 'off', progress: null });
  }

  /** まだ訳していない原文を 1 つずつ訳す。記事が増えたときにも呼ぶ */
  async pump(): Promise<void> {
    const session = this.session;
    if (!session || this.pumping === session) return;
    this.pumping = session;
    try {
      // 止められたり、やり直されたりしたら（session が変わったら）終わる
      while (this.session === session) {
        const wanted = this.deps.wanted();
        const next = wanted.find((t) => !(t in this.texts));
        if (next === undefined) break;
        let text = '';
        try {
          text = (await session.translate(next)).trim();
          this.failures = 0;
        } catch {
          if (this.session !== session) break;
          if (++this.failures >= MAX_FAILURES) {
            this.stop();
            this.deps.notify('翻訳に続けて失敗したため、止めました。ボタンを押すとやり直せます。');
            break;
          }
        }
        // 一覧から消えた記事の訳は捨てる
        const keep = new Set(wanted);
        this.texts = { ...Object.fromEntries(Object.entries(this.texts).filter(([source]) => keep.has(source))), [next]: text };
        this.deps.onChange({ texts: this.texts });
      }
    } finally {
      if (this.pumping === session) this.pumping = null;
    }
  }
}
