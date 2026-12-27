import { getInstrument, type AssistantCitation, type AssistantResponse } from '@atlas/shared';
import type { HeuristicEnricher } from '../news/enrich';
import { economicCalendar, marketOverview, newsSummary, quoteSummary, topMovers, type DataKind, type ToolContext } from './tools';

// AI を使わない簡易アシスタント: 質問に含まれる銘柄や言葉から、主要なデータを選んで要約する

export const DISCLAIMER = '※本回答は情報提供を目的としたものであり、投資助言ではありません。';

/** hint: 注記に添える案内（Claude を設定できるサーバーでは、その方法） */
export function answerByRules(ctx: ToolContext, heuristic: HeuristicEnricher, question: string, hint = ''): AssistantResponse {
  const lines: string[] = [];
  const citations: AssistantCitation[] = [];
  const cite = (id: string, label: string) => {
    let idx = citations.findIndex((c) => c.id === id);
    if (idx < 0) {
      citations.push({ kind: 'news', id, label });
      idx = citations.length - 1;
    }
    return `[${idx + 1}]`;
  };
  const fmtPct = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;
  // 実データを使っているときだけ、値の出所を添える（すべてシミュレーションなら画面の表示で足りる）
  const mixed = ctx.market.instruments.some((i) => (ctx.sourceOf?.(i.id).kind ?? 'sim') !== 'sim');
  const note = (data: DataKind, asOf?: string) => (!mixed ? '' : data === 'simulated' ? '［シミュレーション］' : data === 'end_of_day' && asOf ? `［${asOf.split(' ')[0]} の終値］` : '');
  const quoteLine = (id: string) => {
    const q = quoteSummary(ctx, id);
    return q ? `- **${q.name}** ${q.last.toLocaleString('ja-JP')}（${fmtPct(q.changePct)}）${note(q.data, q.asOf)}` : null;
  };
  const newsLines = (opts: Parameters<typeof newsSummary>[1]) =>
    newsSummary(ctx, opts).map((n) => `- ${n.time} ${n.headline} ${cite(n.id, n.headline)}`);

  const tickers = heuristic.tagTickers(question);
  const wantsDown = /下落|値下がり|下げ|安い|急落|売られ/.test(question);
  const wantsUp = /上昇|値上がり|上げ|高い|急騰|買われ/.test(question);

  if (tickers.length > 0) {
    for (const id of tickers.slice(0, 3)) {
      const name = getInstrument(id)?.nameJa ?? id;
      lines.push(`### ${name}`);
      const ql = quoteLine(id);
      if (ql) lines.push(ql);
      const related = newsLines({ instrumentId: id, hours: 24, limit: 3 });
      lines.push(...(related.length ? ['関連ニュース:', ...related] : ['直近 24 時間の関連ニュースはありません。']));
      const inst = getInstrument(id);
      if ((wantsDown || wantsUp) && inst?.assetClass === 'index') {
        const movers = topMovers(ctx, { region: inst.region, assetClass: 'equity', direction: wantsDown ? 'down' : 'up', limit: 3 });
        if (movers.length) {
          lines.push(`${wantsDown ? '値下がり' : '値上がり'}寄与の大きい銘柄:`);
          for (const m of movers) lines.push(`- ${m.name}（${fmtPct(m.changePct)}）${note(m.data)}`);
        }
      }
      lines.push('');
    }
  } else if (/指標|カレンダー|予定|発表|イベント/.test(question)) {
    const events = economicCalendar(ctx, { daysBack: 0, daysAhead: 2, minImportance: 2 }).slice(0, 8);
    lines.push(`### 今後の主な経済指標${note('simulated')}`);
    for (const e of events) lines.push(`- ${e.time} [${e.country}] ${e.name}（予想 ${e.forecast ?? '-'}${e.unit} / 前回 ${e.previous ?? '-'}${e.unit}）`);
  } else if (wantsUp || wantsDown) {
    const dir = wantsDown ? 'down' : 'up';
    lines.push(`### ${wantsDown ? '値下がり' : '値上がり'}率上位（株式）`);
    for (const m of topMovers(ctx, { assetClass: 'equity', direction: dir, limit: 5 })) lines.push(`- ${m.name}（${fmtPct(m.changePct)}）${m.sector ? ` ${m.sector}` : ''}${note(m.data)}`);
    const related = newsLines({ hours: 6, limit: 3, minImpact: 40 });
    if (related.length) lines.push('', '注目ニュース:', ...related);
  } else {
    const ov = marketOverview(ctx);
    lines.push('### マーケット概況');
    for (const q of ov.indices.slice(0, 8)) lines.push(`- **${q.name}** ${q.last.toLocaleString('ja-JP')}（${fmtPct(q.changePct)}）${note(q.data, q.asOf)}`);
    lines.push(`- センチメント指数: **${ov.sentiment.score}**（${ov.sentiment.label}）`);
    const related = newsLines({ hours: 6, limit: 4, minImpact: 40 });
    if (related.length) lines.push('', '注目ニュース:', ...related);
  }

  lines.push('', `※ ルールベースの簡易応答です。${hint}`, DISCLAIMER);
  return { answer: lines.join('\n').replace(/\n{3,}/g, '\n\n'), citations, engine: 'rule' };
}
