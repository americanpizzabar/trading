import { useEffect, useState } from 'react';
import type { NewsArticle } from '@atlas/shared';
import { api, apiUrl } from '../lib/api';
import { fmtDateTime } from '../lib/format';
import { useNews } from '../state/news';
import { useUi } from '../state/ui';
import { SentimentBar } from './SentimentBar';
import { TickerChip } from './TickerChip';

/** ニュース記事の全文ビューア */
export function ArticleModal() {
  const id = useUi((s) => s.articleId);
  const close = useUi((s) => s.closeArticle);
  const fromStore = useNews((s) => (id ? s.articles.find((a) => a.id === id) : undefined));
  const [fetched, setFetched] = useState<NewsArticle | null>(null);

  useEffect(() => {
    setFetched(null);
    if (id && !fromStore) api.article(id).then(setFetched).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    if (!id) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [id, close]);

  if (!id) return null;
  const a = fromStore ?? fetched;
  return (
    <div className="modal-backdrop" onClick={close}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="ニュース記事" onClick={(e) => e.stopPropagation()}>
        {!a ? (
          <div className="empty">読み込み中…</div>
        ) : (
          <>
            <div className="news-meta" style={{ fontSize: 11 }}>
              <span className="num">{fmtDateTime(a.publishedAt)}</span>
              <span>{a.source}</span>
              {a.urgency !== 'NORMAL' && <span className="badge flash">{a.urgency === 'FLASH' ? 'FLASH' : '速報'}</span>}
              {a.demo && <span className="badge demo">DEMO 記事</span>}
              {a.source === 'EDINET' && <span className="badge disclosure">開示書類</span>}
              <span style={{ marginLeft: 'auto' }} />
              <SentimentBar value={a.sentiment} />
              <button className="icon-btn" onClick={close} aria-label="閉じる">
                ✕
              </button>
            </div>
            <h2 style={{ fontSize: 17, margin: '8px 0', lineHeight: 1.45 }}>{a.headlineJa ?? a.headline}</h2>
            {a.headlineJa && a.language !== 'ja' && <div className="news-orig" style={{ fontSize: 12 }}>{a.headline}</div>}
            {a.summaryJa && a.summaryJa.length > 0 && (
              <div className="modal-summary">
                <div className="dim" style={{ fontSize: 10.5, marginBottom: 4 }}>
                  {a.enrichedBy === 'llm' ? 'AI 要約（Claude）' : '要約（自動抽出）'}
                </div>
                <ul>
                  {a.summaryJa.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
              </div>
            )}
            <p style={{ lineHeight: 1.8, whiteSpace: 'pre-wrap' }}>{a.body}</p>
            {a.tickers.length > 0 && (
              <div className="chips">
                {a.tickers.map((t) => (
                  <TickerChip key={t} id={t} />
                ))}
              </div>
            )}
            {a.url && (
              <p>
                <a href={apiUrl(a.url)} target="_blank" rel="noreferrer noopener" style={{ color: 'var(--info)' }}>
                  {a.source === 'EDINET' ? '提出書類（PDF）を開く' : '元の記事を開く'}
                </a>
              </p>
            )}
            {a.source === 'EDINET' && (
              <div className="src-attr">
                出典：EDINET閲覧（提出）サイト（
                <a href="https://disclosure2.edinet-fsa.go.jp/" target="_blank" rel="noreferrer noopener">
                  https://disclosure2.edinet-fsa.go.jp/
                </a>
                ）。
                <a href="https://www.digital.go.jp/resources/open_data/public_data_license_v1.0" target="_blank" rel="noreferrer noopener">
                  公共データ利用規約（PDL1.0）
                </a>
                に基づき、見出し・要約は本アプリで加工して作成しています。
              </div>
            )}
            <div className="dim" style={{ fontSize: 10.5, marginTop: 12 }}>
              トピック: {a.topics.join(' / ') || '—'} ・ 地域: {a.regions.join(' / ') || '—'} ・ インパクト: {a.impact != null ? Math.round(a.impact) : '—'}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
