/** 小さな折れ線（ウォッチリスト用） */
export function Sparkline({ values, width = 72, height = 22, up }: { values: number[]; width?: number; height?: number; up: boolean }) {
  if (values.length < 2) return <svg width={width} height={height} />;
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = max - min || 1;
  const step = width / (values.length - 1);
  const pts = values.map((v, i) => `${(i * step).toFixed(1)},${(height - 2 - ((v - min) / span) * (height - 4)).toFixed(1)}`);
  const color = up ? 'var(--up)' : 'var(--down)';
  return (
    <svg width={width} height={height} aria-hidden="true" style={{ display: 'block' }}>
      <polyline points={pts.join(' ')} fill="none" stroke={color} strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  );
}
