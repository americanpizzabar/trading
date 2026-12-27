import { useNews } from '../state/news';
import { needsTranslation, toggleTranslation, useTranslation } from '../state/translation';

/** 英語の見出しを端末内翻訳で日本語にするボタン。英語の記事がなければ表示しない */
export function TranslateButton() {
  const status = useTranslation((s) => s.status);
  const progress = useTranslation((s) => s.progress);
  const hasEnglish = useNews((s) => s.articles.some(needsTranslation));
  if (!hasEnglish && status === 'off') return null;
  const label = status === 'preparing' ? `翻訳を準備中${progress == null ? '…' : ` ${Math.round(progress * 100)}%`}` : '日本語訳';
  return (
    <button
      className={`btn ${status === 'on' ? 'active' : ''}`}
      aria-pressed={status !== 'off'}
      onClick={toggleTranslation}
      title="英語の見出しと概要を、この端末の中で日本語に訳します（無料。原文は外部に送りません。初回だけ翻訳データをダウンロードします）"
    >
      {label}
    </button>
  );
}
