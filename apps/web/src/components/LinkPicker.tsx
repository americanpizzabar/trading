import { LINK_COLORS, LINK_LABEL, type LinkColor } from '../workspace/types';

/** リンクグループ切替（クリックで 独立 → 赤 → 青 → 緑 → 黄 を巡回） */
export function LinkPicker({ value, onChange }: { value: LinkColor | null; onChange: (c: LinkColor | null) => void }) {
  const next = () => {
    if (!value) return onChange(LINK_COLORS[0] as LinkColor);
    const i = LINK_COLORS.indexOf(value);
    onChange(i === LINK_COLORS.length - 1 ? null : (LINK_COLORS[i + 1] as LinkColor));
  };
  const title = value ? `リンク: ${LINK_LABEL[value]}グループ（同じ色のパネルと銘柄が連動）` : 'リンクなし（独立）';
  return <button className="link-dot" data-link={value ?? undefined} title={title} aria-label={title} onClick={next} />;
}
