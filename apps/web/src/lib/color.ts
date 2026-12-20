/**
 * 騰落率をヒートマップ色に変換（±maxPct で飽和）。
 * CSS 変数 --up / --down を使うため、配色設定（欧米式・アジア式・色覚対応）に追従する。
 */
export function heatColor(changePct: number | null | undefined, maxPct = 3): string {
  if (changePct == null || !Number.isFinite(changePct)) return 'var(--heat-neutral)';
  const t = Math.min(1, Math.abs(changePct) / maxPct);
  const pct = Math.round(18 + t * 72);
  const base = changePct >= 0 ? 'var(--up)' : 'var(--down)';
  return `color-mix(in srgb, ${base} ${pct}%, var(--heat-neutral))`;
}
