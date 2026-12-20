/** -1〜+1 のセンチメントを小さな横棒で表示 */
export function SentimentBar({ value }: { value: number | null }) {
  if (value == null) return <span className="sent-bar" title="センチメント: 未判定" />;
  const pct = Math.min(50, Math.abs(value) * 50);
  const color = value > 0.05 ? 'var(--up)' : value < -0.05 ? 'var(--down)' : 'var(--text-muted)';
  const style = value >= 0 ? { left: '50%', width: `${pct}%`, background: color } : { right: '50%', width: `${pct}%`, background: color };
  return (
    <span className="sent-bar" title={`センチメント: ${value >= 0 ? '+' : ''}${value.toFixed(2)}`}>
      <span style={style} />
    </span>
  );
}

export function sentimentColor(value: number | null): string {
  if (value == null) return 'var(--border-strong)';
  if (value > 0.15) return 'var(--up)';
  if (value < -0.15) return 'var(--down)';
  return 'var(--text-muted)';
}
