import { useMemo, useState } from 'react';
import { displayTicker, getInstrument, type NewsArticle, type Region } from '@atlas/shared';
import { fmtTime } from '../lib/format';
import { useNews } from '../state/news';
import { useRealData } from '../state/sources';
import { useUi } from '../state/ui';
import { useWorkspace } from '../state/workspace';
import { LinkPicker } from '../components/LinkPicker';
import { SentimentBar, sentimentColor } from '../components/SentimentBar';
import { TickerChip } from '../components/TickerChip';
import { openPanel, usePanelConfig } from '../workspace/controller';
import type { PanelConfig, PanelHandle } from '../workspace/types';

// ニュースフィード（仕様書 4.1）

interface NewsConfig extends PanelConfig {
  region: Region | 'ALL';
  minImpact: number;
  query: string;
}

const REGIONS: Array<[Region | 'ALL', string]> = [
  ['ALL', '全て'],
  ['JP', '日本'],
  ['US', '米国'],
  ['EU', '欧州'],
  ['ASIA', 'アジア'],
  ['GLOBAL', '世界'],
];

function NewsRow({ a, expanded, onToggle }: { a: NewsArticle; expanded: boolean; onToggle: () => void }) {
  const real = useRealData();
  const arrival = useNews((s) => s.arrivals[a.id]);
  const fresh = arrival != null && Date.now() - arrival < 2500;
  const headline = a.headlineJa ?? a.headline;
  const translated = a.language !== 'ja' && a.headlineJa != null;
  return (
    <div
      className={`news-row ${fresh ? 'fresh' : ''} ${fresh && a.urgency !== 'NORMAL' ? 'flash-news' : ''}`}
      style={{ ['--sent-color' as string]: sentimentColor(a.sentiment) }}
      onClick={onToggle}
      role="button"
      tabIndex={0}
      aria-expanded={expanded}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onToggle();
      }}
    >
      <div className="news-meta">
        <span className="num">{fmtTime(a.publishedAt)}</span>
        {a.urgency === 'FLASH' && <span className="badge flash">FLASH</span>}
        {a.urgency === 'BREAKING' && <span className="badge breaking">速報</span>}
        <span>{a.source}</span>
        {a.source === 'EDINET' && (
          <span className="badge disclosure" title="金融庁 EDINET の法定開示書類（実データ）">
            開示
          </span>
        )}
        {real && a.demo && (
          <span className="badge demo" title="シミュレーションで生成した記事です">
            DEMO
          </span>
        )}
        {a.language === 'en' && <span className="badge">EN</span>}
        {a.enrichedBy === 'llm' && (
          <span className="badge ai" title="Claude による翻訳・要約・タグ付け">
            AI
          </span>
        )}
        {a.enrichedBy === 'heuristic' && <span className="badge" title="辞書ベースの簡易解析">辞書</span>}
        <span style={{ marginLeft: 'auto' }} />
        {a.impact != null && (
          <span className="num" title="インパクトスコア（0〜100）" style={{ color: a.impact >= 70 ? 'var(--accent)' : undefined }}>
            IMP {Math.round(a.impact)}
          </span>
        )}
        <SentimentBar value={a.sentiment} />
      </div>
      <div className="news-headline" style={{ fontWeight: a.urgency !== 'NORMAL' ? 600 : undefined }}>
        {headline}
      </div>
      {translated && <div className="news-orig">{a.headline}</div>}
      {a.tickers.length > 0 && (
        <div className="chips">
          {a.tickers.slice(0, 6).map((t) => (
            <TickerChip key={t} id={t} />
          ))}
        </div>
      )}
      {expanded && (
        <div onClick={(e) => e.stopPropagation()}>
          {a.summaryJa && a.summaryJa.length > 0 ? (
            <ul className="news-summary">
              {a.summaryJa.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          ) : (
            <p className="news-summary" style={{ paddingLeft: 0 }}>
              {a.body.slice(0, 280)}
              {a.body.length > 280 ? '…' : ''}
            </p>
          )}
          <div className="chips" style={{ marginTop: 6 }}>
            <button className="btn" onClick={() => useUi.getState().openArticle(a.id)}>
              全文を表示
            </button>
            {a.tickers[0] && (
              <button className="btn" onClick={() => openPanel('chart', { symbol: a.tickers[0] })}>
                チャート
              </button>
            )}
            <button
              className="btn"
              onClick={() => {
                useWorkspace.getState().ask(`このニュースが市場に与える影響を教えて: 「${headline}」`);
                openPanel('assistant');
              }}
            >
              AI に影響を質問
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function NewsPanel({ panel }: { panel: PanelHandle }) {
  const [cfg, update] = usePanelConfig<NewsConfig>(panel, { link: null, region: 'ALL', minImpact: 0, query: '' });
  const linked = useWorkspace((s) => (cfg.link ? s.links[cfg.link] : null));
  const filterSymbol = cfg.link ? linked : (cfg.symbol ?? null);
  const articles = useNews((s) => s.articles);
  const loaded = useNews((s) => s.loaded);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [pausedAt, setPausedAt] = useState<number | null>(null);

  const filtered = useMemo(() => {
    const q = cfg.query.trim().toLowerCase();
    return articles.filter((a) => {
      if (filterSymbol && !a.tickers.includes(filterSymbol)) return false;
      if (cfg.region !== 'ALL' && !a.regions.includes(cfg.region)) return false;
      if (cfg.minImpact > 0 && (a.impact ?? 0) < cfg.minImpact) return false;
      if (q && !`${a.headline} ${a.headlineJa ?? ''} ${a.body}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [articles, filterSymbol, cfg.region, cfg.minImpact, cfg.query]);

  const visible = pausedAt ? filtered.filter((a) => a.receivedAt <= pausedAt) : filtered;
  const pending = pausedAt ? filtered.length - visible.length : 0;
  const inst = filterSymbol ? getInstrument(filterSymbol) : undefined;

  return (
    <div className="panel">
      <div className="panel-toolbar">
        <LinkPicker value={cfg.link ?? null} onChange={(c) => update({ link: c })} />
        {inst && (
          <span className="chip" style={{ cursor: 'default' }}>
            {displayTicker(inst)} {inst.nameJa}
            {!cfg.link && (
              <button className="lg-chip-x" onClick={() => update({ symbol: undefined })} aria-label="銘柄フィルタを解除" style={{ marginLeft: 4, border: 0, background: 'none', color: 'inherit', cursor: 'pointer' }}>
                ×
              </button>
            )}
          </span>
        )}
        <div className="seg">
          {REGIONS.map(([r, label]) => (
            <button key={r} className={cfg.region === r ? 'on' : ''} onClick={() => update({ region: r })}>
              {label}
            </button>
          ))}
        </div>
        <select className="select" value={cfg.minImpact} onChange={(e) => update({ minImpact: Number(e.target.value) })} aria-label="インパクトで絞り込み">
          <option value={0}>重要度: すべて</option>
          <option value={40}>重要度 40+</option>
          <option value={70}>重要度 70+（高）</option>
        </select>
        <input className="input" placeholder="キーワード検索" value={cfg.query} onChange={(e) => update({ query: e.target.value })} style={{ width: 130 }} />
        <span className="spacer" />
        <button className={`btn ${pausedAt ? 'active' : ''}`} onClick={() => setPausedAt(pausedAt ? null : Date.now())} title="読んでいる間フィードを止める">
          {pausedAt ? '▶ 再開' : '❚❚ 一時停止'}
        </button>
      </div>
      {pending > 0 && (
        <button className="btn" style={{ margin: 6, justifyContent: 'center', borderColor: 'var(--accent)', color: 'var(--accent)' }} onClick={() => setPausedAt(null)}>
          新着 {pending} 件を表示
        </button>
      )}
      <div className="panel-body">
        {visible.slice(0, 250).map((a) => (
          <NewsRow key={a.id} a={a} expanded={expanded === a.id} onToggle={() => setExpanded(expanded === a.id ? null : a.id)} />
        ))}
        {loaded && visible.length === 0 && <div className="empty">条件に合うニュースはありません</div>}
        {!loaded && <div className="empty">読み込み中…</div>}
      </div>
    </div>
  );
}
