import type { Instrument } from '@atlas/shared';

// 数値・日時の表示フォーマット（仕様書 6.3：等幅数字、日本語の大きな数の単位）

const nfCache = new Map<string, Intl.NumberFormat>();
function nf(min: number, max: number): Intl.NumberFormat {
  const key = `${min}:${max}`;
  let f = nfCache.get(key);
  if (!f) {
    f = new Intl.NumberFormat('ja-JP', { minimumFractionDigits: min, maximumFractionDigits: max });
    nfCache.set(key, f);
  }
  return f;
}

export function fmtPrice(v: number | null | undefined, decimals = 2): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return nf(decimals, decimals).format(v);
}

export function fmtNum(v: number | null | undefined, decimals = 2): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return nf(0, decimals).format(v);
}

export function fmtSigned(v: number | null | undefined, decimals = 2): string {
  if (v == null || !Number.isFinite(v)) return '—';
  const s = nf(decimals, decimals).format(Math.abs(v));
  return v > 0 ? `+${s}` : v < 0 ? `−${s}` : s;
}

export function fmtPct(v: number | null | undefined, decimals = 2): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return `${fmtSigned(v, decimals)}%`;
}

/** 方向クラス（.up / .down） */
export function dirClass(v: number | null | undefined): string {
  if (v == null || v === 0) return '';
  return v > 0 ? 'up' : 'down';
}

export function arrow(v: number | null | undefined): string {
  if (v == null || v === 0) return '';
  return v > 0 ? '▲' : '▼';
}

/** 日本語の大きな数（兆・億・万） */
export function fmtLargeJa(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  const sign = v < 0 ? '−' : '';
  if (a >= 1e12) return `${sign}${nf(0, 2).format(a / 1e12)}兆`;
  if (a >= 1e8) return `${sign}${nf(0, 1).format(a / 1e8)}億`;
  if (a >= 1e4) return `${sign}${nf(0, 1).format(a / 1e4)}万`;
  return `${sign}${nf(0, 0).format(a)}`;
}

/** 出来高の短縮表示（K / M / B） */
export function fmtVolume(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a >= 1e9) return `${nf(0, 2).format(v / 1e9)}B`;
  if (a >= 1e6) return `${nf(0, 2).format(v / 1e6)}M`;
  if (a >= 1e3) return `${nf(0, 1).format(v / 1e3)}K`;
  return nf(0, 0).format(v);
}

/** 時価総額（十億米ドル） */
export function fmtMcapUsdBn(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—';
  if (v >= 1000) return `$${nf(0, 2).format(v / 1000)}T`;
  return `$${nf(0, 1).format(v)}B`;
}

const timeFmt = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const hmFmt = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const dateFmt = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', weekday: 'short' });
const dateTimeFmt = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export const fmtTime = (ms: number) => timeFmt.format(ms);
export const fmtHm = (ms: number) => hmFmt.format(ms);
export const fmtDate = (ms: number) => dateFmt.format(ms);
export const fmtDateTime = (ms: number) => dateTimeFmt.format(ms);

/** JST の日付キー（YYYY-MM-DD） */
export function jstDayKey(ms: number): string {
  const d = new Date(ms + 9 * 3600_000);
  return d.toISOString().slice(0, 10);
}

export function fmtRelative(ms: number, now = Date.now()): string {
  const s = Math.round((now - ms) / 1000);
  if (s < 5) return 'たった今';
  if (s < 60) return `${s}秒前`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}分前`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}時間前`;
  return fmtDateTime(ms);
}

export function fmtCountdown(ms: number): string {
  if (ms <= 0) return '発表済';
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 24) return `${Math.floor(h / 24)}日後`;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

export function instDecimals(inst: Instrument | undefined): number {
  return inst?.decimals ?? 2;
}

const FLAGS: Record<string, string> = {
  JP: '🇯🇵', US: '🇺🇸', GB: '🇬🇧', DE: '🇩🇪', FR: '🇫🇷', CN: '🇨🇳', HK: '🇭🇰', KR: '🇰🇷', TW: '🇹🇼', IN: '🇮🇳',
  AU: '🇦🇺', CA: '🇨🇦', BR: '🇧🇷', EU: '🇪🇺',
};
export const flag = (country: string) => FLAGS[country] ?? '🌐';

export const ASSET_CLASS_LABEL: Record<string, string> = {
  equity: '株式',
  index: '指数',
  fx: '為替',
  crypto: '暗号資産',
  commodity: '商品',
  rate: '金利',
};
