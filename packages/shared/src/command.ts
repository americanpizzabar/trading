import { INSTRUMENTS, getInstrument } from './instruments';
import type { BarInterval, Instrument } from './types';

// コマンドライン（仕様書 4.11）のパーサー
//   > 7203 JP CHART 1D
//   > AAPL US NEWS
//   > ECO JP
//   > HEAT US
//   > SCREEN "PER<15 RSI<30"
//   > ASK 半導体株が下がった理由は？

export type PanelKind =
  | 'chart'
  | 'news'
  | 'detail'
  | 'heatmap'
  | 'world'
  | 'economic'
  | 'earnings'
  | 'screener'
  | 'alerts'
  | 'assistant'
  | 'watchlist'
  | 'sentiment';

export type ParsedCommand =
  | { kind: 'open'; panel: PanelKind; instrumentId?: string; interval?: BarInterval; arg?: string }
  | { kind: 'ask'; question: string }
  | { kind: 'screen'; expression: string }
  | { kind: 'alert'; instrumentId: string; op: 'above' | 'below'; value: number }
  | { kind: 'watch'; instrumentId: string }
  | { kind: 'help' }
  | { kind: 'error'; message: string };

export interface FunctionDef {
  code: string;
  label: string;
  needsSecurity: boolean;
  example: string;
}

export const FUNCTIONS: FunctionDef[] = [
  { code: 'CHART', label: 'チャート', needsSecurity: true, example: '7203 JP CHART 1D' },
  { code: 'NEWS', label: 'ニュース', needsSecurity: false, example: 'AAPL US NEWS' },
  { code: 'DES', label: '銘柄詳細', needsSecurity: true, example: 'NVDA US DES' },
  { code: 'ALERT', label: 'アラート設定', needsSecurity: true, example: 'USDJPY ALERT >155' },
  { code: 'WATCH', label: 'ウォッチリストに追加', needsSecurity: true, example: '6758 JP WATCH' },
  { code: 'HEAT', label: 'セクターヒートマップ', needsSecurity: false, example: 'HEAT US' },
  { code: 'WORLD', label: '世界市場マップ', needsSecurity: false, example: 'WORLD' },
  { code: 'ECO', label: '経済指標カレンダー', needsSecurity: false, example: 'ECO JP' },
  { code: 'EARN', label: '決算カレンダー', needsSecurity: false, example: 'EARN' },
  { code: 'SCREEN', label: 'スクリーナー', needsSecurity: false, example: 'SCREEN "PER<15 RSI<30"' },
  { code: 'ASK', label: 'AI アシスタントに質問', needsSecurity: false, example: 'ASK 今日の日経平均の下落要因は？' },
  { code: 'SENT', label: 'マーケットセンチメント', needsSecurity: false, example: 'SENT' },
  { code: 'HELP', label: 'ヘルプ', needsSecurity: false, example: 'HELP' },
];

const FUNCTION_CODES = new Set(FUNCTIONS.map((f) => f.code));

const INTERVAL_ALIASES: Record<string, BarInterval> = {
  '1M': '1m',
  '1MIN': '1m',
  '5M': '5m',
  '15M': '15m',
  '1H': '1h',
  '60M': '1h',
  '1D': '1d',
  D: '1d',
  '1W': '1w',
  W: '1w',
};

export function parseInterval(token: string | undefined): BarInterval | undefined {
  if (!token) return undefined;
  return INTERVAL_ALIASES[token.toUpperCase()];
}

/** トークン列の先頭から銘柄を解決する。消費したトークン数も返す。 */
export function resolveSecurity(tokens: string[]): { instrument: Instrument; consumed: number } | null {
  const [t0, t1] = tokens;
  if (!t0) return null;
  const up0 = t0.toUpperCase();
  const up1 = t1?.toUpperCase();

  if (up1 === 'JP') {
    const inst = getInstrument(`${up0}.T`);
    if (inst) return { instrument: inst, consumed: 2 };
  }
  if (up1 === 'US') {
    const inst = getInstrument(`${up0}.US`);
    if (inst) return { instrument: inst, consumed: 2 };
  }

  const direct =
    getInstrument(up0) ??
    getInstrument(`${up0}.T`) ??
    getInstrument(`${up0}.US`) ??
    INSTRUMENTS.find((i) => i.symbol.toUpperCase() === up0) ??
    // 暗号資産の短縮形（BTC → BTCUSD）
    getInstrument(`${up0}USD`);
  if (direct) return { instrument: direct, consumed: 1 };

  // 日本語名・英語名・別名の完全一致
  const lower = t0.toLowerCase();
  const byAlias = INSTRUMENTS.find(
    (i) =>
      i.nameJa === t0 ||
      i.nameEn.toLowerCase() === lower ||
      (i.aliases ?? []).some((a) => a.toLowerCase() === lower),
  );
  if (byAlias) return { instrument: byAlias, consumed: 1 };
  return null;
}

/** ダブルクォートを考慮したトークン分割 */
export function tokenize(input: string): string[] {
  const tokens: string[] = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input)) !== null) tokens.push(m[1] ?? m[2] ?? '');
  return tokens;
}

const OPEN_BY_CODE: Record<string, PanelKind> = {
  CHART: 'chart',
  NEWS: 'news',
  DES: 'detail',
  HEAT: 'heatmap',
  WORLD: 'world',
  ECO: 'economic',
  EARN: 'earnings',
  SENT: 'sentiment',
};

export function parseCommand(raw: string): ParsedCommand {
  const input = raw.trim().replace(/^>\s*/, '');
  if (!input) return { kind: 'error', message: 'コマンドを入力してください' };

  const tokens = tokenize(input);
  const head = (tokens[0] ?? '').toUpperCase();

  // --- 銘柄を伴わないグローバル機能 ---
  if (head === 'ASK') {
    const question = input.slice(3).trim();
    return question ? { kind: 'ask', question } : { kind: 'open', panel: 'assistant' };
  }
  if (head === 'SCREEN') {
    return { kind: 'screen', expression: tokens.slice(1).join(' ') };
  }
  if (head === 'HELP' || head === '?') return { kind: 'help' };
  if (FUNCTION_CODES.has(head) && OPEN_BY_CODE[head] && !resolveSecurity(tokens)) {
    const panel = OPEN_BY_CODE[head] as PanelKind;
    if (panel === 'chart' || panel === 'detail') {
      return { kind: 'error', message: `${head} には銘柄の指定が必要です（例: 7203 JP ${head}）` };
    }
    return { kind: 'open', panel, arg: tokens[1]?.toUpperCase() };
  }

  // --- 銘柄 + 機能 ---
  const sec = resolveSecurity(tokens);
  if (!sec) {
    // 疑問文らしき入力は AI アシスタントへ
    if (/[？?]$/.test(input) || /(なぜ|理由|教えて|どう|何)/.test(input)) {
      return { kind: 'ask', question: input };
    }
    return { kind: 'error', message: `銘柄または機能が見つかりません: ${tokens[0]}` };
  }
  const id = sec.instrument.id;
  const rest = tokens.slice(sec.consumed);
  const fn = (rest[0] ?? 'CHART').toUpperCase();

  switch (fn) {
    case 'CHART':
    case 'GP':
      return { kind: 'open', panel: 'chart', instrumentId: id, interval: parseInterval(rest[1]) };
    case 'NEWS':
    case 'CN':
      return { kind: 'open', panel: 'news', instrumentId: id };
    case 'DES':
      return { kind: 'open', panel: 'detail', instrumentId: id };
    case 'WATCH':
      return { kind: 'watch', instrumentId: id };
    case 'ALERT': {
      const expr = rest.slice(1).join('');
      const m = /^(>=?|<=?)\s*(-?\d+(?:\.\d+)?)$/.exec(expr);
      if (!m) return { kind: 'error', message: 'アラートの書式: <銘柄> ALERT >155 または <150' };
      return { kind: 'alert', instrumentId: id, op: (m[1] as string).startsWith('>') ? 'above' : 'below', value: Number(m[2]) };
    }
    default: {
      const interval = parseInterval(fn);
      if (interval) return { kind: 'open', panel: 'chart', instrumentId: id, interval };
      return { kind: 'error', message: `不明な機能: ${fn}` };
    }
  }
}

// ---------------- 銘柄検索（オートコンプリート） ----------------

export interface SearchHit {
  instrument: Instrument;
  score: number;
}

export function searchInstruments(query: string, limit = 10): SearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: SearchHit[] = [];
  for (const inst of INSTRUMENTS) {
    const symbol = inst.symbol.toLowerCase();
    const id = inst.id.toLowerCase();
    let score = 0;
    if (symbol === q || id === q) score = 100;
    else if (symbol.startsWith(q) || id.startsWith(q)) score = 80;
    else if (inst.nameJa.startsWith(query.trim())) score = 70;
    else if (inst.nameEn.toLowerCase().startsWith(q)) score = 65;
    else if ((inst.aliases ?? []).some((a) => a.toLowerCase().startsWith(q))) score = 60;
    else if (inst.nameJa.includes(query.trim()) || inst.nameEn.toLowerCase().includes(q)) score = 40;
    else if ((inst.aliases ?? []).some((a) => a.toLowerCase().includes(q))) score = 30;
    if (score > 0) {
      // 時価総額が大きいほど僅かに優先
      score += Math.min(9, Math.log10((inst.marketCapUsdBn ?? 1) + 1) * 2);
      hits.push({ instrument: inst, score });
    }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}

/** 表示用のセキュリティ表記（例: 7203 JP / AAPL US / USDJPY） */
export function displayTicker(inst: Instrument): string {
  if (inst.id.endsWith('.T')) return `${inst.symbol} JP`;
  if (inst.id.endsWith('.US')) return `${inst.symbol} US`;
  return inst.symbol;
}
