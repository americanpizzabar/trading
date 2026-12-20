import type { ScreenerCondition, ScreenerField, ScreenerOp, ScreenerRow } from './types';

// スクリーナー条件式（仕様書 4.4）
//   "PER<15 RSI<30 REGION=JP MCAP>=100"

const FIELD_ALIASES: Record<string, ScreenerField> = {
  PER: 'per',
  PE: 'per',
  PBR: 'pbr',
  PB: 'pbr',
  DY: 'dividendYield',
  YIELD: 'dividendYield',
  配当: 'dividendYield',
  MCAP: 'marketCapUsdBn',
  時価総額: 'marketCapUsdBn',
  CHG: 'changePct',
  CHANGE: 'changePct',
  騰落率: 'changePct',
  RSI: 'rsi14',
  VOL: 'volumeRatio',
  VOLRATIO: 'volumeRatio',
  出来高倍率: 'volumeRatio',
  SENT: 'newsSentiment',
  SENTIMENT: 'newsSentiment',
  HIGH52: 'distFrom52wHigh',
  REGION: 'region',
  SECTOR: 'sector',
  業種: 'sector',
  CLASS: 'assetClass',
};

export const SCREENER_FIELD_LABELS: Record<ScreenerField, string> = {
  per: 'PER',
  pbr: 'PBR',
  dividendYield: '配当利回り(%)',
  marketCapUsdBn: '時価総額(十億ドル)',
  changePct: '騰落率(%)',
  rsi14: 'RSI(14)',
  volumeRatio: '出来高倍率',
  newsSentiment: 'ニュースセンチメント',
  distFrom52wHigh: '52週高値からの乖離(%)',
  region: '地域',
  sector: '業種',
  assetClass: '資産クラス',
};

const STRING_FIELDS = new Set<ScreenerField>(['region', 'sector', 'assetClass']);

export class ScreenerParseError extends Error {}

export function parseScreenerExpression(expr: string): ScreenerCondition[] {
  const conds: ScreenerCondition[] = [];
  const cleaned = expr.replace(/\s+(AND|and|かつ)\s+/g, ' ').trim();
  if (!cleaned) return conds;
  const re = /([^\s<>=!]+)\s*(<=|>=|!=|<|>|=)\s*("[^"]*"|[^\s]+)/g;
  let consumed = '';
  let m: RegExpExecArray | null;
  while ((m = re.exec(cleaned)) !== null) {
    consumed += m[0];
    const rawField = (m[1] as string).toUpperCase();
    const field = FIELD_ALIASES[rawField] ?? FIELD_ALIASES[m[1] as string];
    if (!field) throw new ScreenerParseError(`不明な項目: ${m[1]}`);
    const op = m[2] as ScreenerOp;
    const rawValue = (m[3] as string).replace(/^"|"$/g, '');
    if (STRING_FIELDS.has(field)) {
      if (op !== '=' && op !== '!=') throw new ScreenerParseError(`${m[1]} には = または != のみ使用できます`);
      const value = field === 'sector' ? rawValue : field === 'assetClass' ? rawValue.toLowerCase() : rawValue.toUpperCase();
      conds.push({ field, op, value });
    } else {
      const value = Number(rawValue.replace(/%$/, ''));
      if (!Number.isFinite(value)) throw new ScreenerParseError(`数値ではありません: ${rawValue}`);
      conds.push({ field, op, value });
    }
  }
  if (consumed.replace(/\s/g, '').length !== cleaned.replace(/\s/g, '').length) {
    throw new ScreenerParseError(`解釈できない条件があります: ${expr}`);
  }
  return conds;
}

function compare(a: number | string, op: ScreenerOp, b: number | string): boolean {
  switch (op) {
    case '<':
      return a < b;
    case '<=':
      return a <= b;
    case '>':
      return a > b;
    case '>=':
      return a >= b;
    case '=':
      return a === b;
    case '!=':
      return a !== b;
  }
}

export function matchesConditions(row: ScreenerRow, conds: ScreenerCondition[]): boolean {
  return conds.every((c) => {
    const v = row[c.field];
    if (v == null) return false; // 値がない銘柄は条件を満たさない
    return compare(v, c.op, c.value);
  });
}

export interface ScreenerPreset {
  id: string;
  label: string;
  expression: string;
  sort: { field: keyof ScreenerRow; dir: 'asc' | 'desc' };
}

export const SCREENER_PRESETS: ScreenerPreset[] = [
  { id: 'gainers', label: '値上がり率上位', expression: 'CLASS=equity CHG>0', sort: { field: 'changePct', dir: 'desc' } },
  { id: 'losers', label: '値下がり率上位', expression: 'CLASS=equity CHG<0', sort: { field: 'changePct', dir: 'asc' } },
  { id: 'volume', label: '出来高急増', expression: 'CLASS=equity VOL>=1.5', sort: { field: 'volumeRatio', dir: 'desc' } },
  { id: 'oversold', label: '売られ過ぎ (RSI<30)', expression: 'RSI<30', sort: { field: 'rsi14', dir: 'asc' } },
  { id: 'overbought', label: '買われ過ぎ (RSI>70)', expression: 'RSI>70', sort: { field: 'rsi14', dir: 'desc' } },
  { id: 'high52', label: '52週高値圏', expression: 'CLASS=equity HIGH52>=-3', sort: { field: 'distFrom52wHigh', dir: 'desc' } },
  { id: 'value', label: '割安・高配当', expression: 'PER<15 PBR<1.5 DY>=3', sort: { field: 'dividendYield', dir: 'desc' } },
  { id: 'goodnews', label: 'ポジティブニュース', expression: 'SENT>0.3', sort: { field: 'newsSentiment', dir: 'desc' } },
];
