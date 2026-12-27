import Anthropic from '@anthropic-ai/sdk';
import { getInstrument, type AssistantCitation, type AssistantMessage, type AssistantResponse } from '@atlas/shared';
import { FALLBACK_BETA, textOf } from '../ai/claude';
import type { HeuristicEnricher } from '../news/enrich';
import { economicCalendar, marketOverview, newsSummary, quoteSummary, runTool, TOOL_DEFS, topMovers, type DataKind, type ToolContext } from './tools';

// AI アシスタント（仕様書 4.10）
// - LLM あり: Claude がツールでデータを取得し、出典付きで回答する（自前のツールループ）
// - LLM なし: ルールベースで主要データを要約して返す

const DISCLAIMER = '※本回答は情報提供を目的としたものであり、投資助言ではありません。';

const SYSTEM_PROMPT = `あなたはプロ向け金融情報端末「ATLAS Terminal」の AI アシスタントです。日本語で、簡潔かつ具体的に回答してください。

厳守事項:
- 価格・騰落率・指標値などの数値は、必ずツールで取得した値だけを使う。推測や記憶の数値を書かない。
- ニュースに基づく説明をするときは、根拠にした記事を [n:記事ID] の形式で文中に引用する（例: 半導体株が下落した [n:n_abc123]）。
- データから言えないことは「データからは判断できない」と述べる。
- 特定銘柄の売買を推奨しない（「買うべき」「売るべき」と言わない）。客観的な情報と分析にとどめる。
- 回答は見出しや箇条書きを使って 300〜600 字程度にまとめる。

データの種類:
- ツールの結果で data が simulated の価格・記事・予定は、動作確認用に作られた架空のものです。使う場合は「シミュレーション」と明記し、実際の相場や出来事として説明しないでください。市場センチメント指数にも架空の値が含まれます。
- realtime はリアルタイムの実データ、end_of_day は asOf 時点の終値の実データです。終値を使う場合は日付を添えてください。`;

const MAX_TOOL_ROUNDS = 6;

export class Assistant {
  constructor(
    private readonly ctx: ToolContext,
    private readonly heuristic: HeuristicEnricher,
    private readonly client: Anthropic | null,
    private readonly model: string,
  ) {}

  get engine(): 'llm' | 'rule' {
    return this.client ? 'llm' : 'rule';
  }

  async chat(history: AssistantMessage[]): Promise<AssistantResponse> {
    const last = history[history.length - 1];
    if (!last || last.role !== 'user' || !last.content.trim()) throw new Error('最後のメッセージはユーザーの質問である必要があります');
    if (!this.client) return this.ruleBased(last.content);
    return this.llm(history);
  }

  // ------------------------------------------------------------------
  // LLM（Claude + ツール）
  // ------------------------------------------------------------------

  private async llm(history: AssistantMessage[]): Promise<AssistantResponse> {
    const client = this.client as Anthropic;
    const nowJst = new Date(this.ctx.now()).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' });
    // 可変の現在時刻はキャッシュ対象のシステムプロンプトに入れず、最新の質問に添える
    const messages: Anthropic.Beta.BetaMessageParam[] = history.slice(-12).map((m, i, arr) => ({
      role: m.role,
      content: i === arr.length - 1 ? `（現在時刻: ${nowJst} JST）\n${m.content}` : m.content,
    }));
    const seenNews = new Set<string>();

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const response = await client.beta.messages.create({
        model: this.model,
        max_tokens: 16000,
        betas: [FALLBACK_BETA],
        fallbacks: 'default',
        system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
        tools: TOOL_DEFS,
        messages,
      });

      if (response.stop_reason === 'refusal') {
        return { answer: `この質問にはお答えできません。\n\n${DISCLAIMER}`, citations: [], engine: 'llm' };
      }
      // 思考ブロックを含む応答全体をそのまま履歴に戻す
      messages.push({ role: 'assistant', content: response.content });

      if (response.stop_reason === 'pause_turn') continue;
      if (response.stop_reason !== 'tool_use') return this.finalize(textOf(response.content), seenNews);

      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const block of response.content) {
        if (block.type !== 'tool_use') continue;
        try {
          const out = runTool(this.ctx, block.name, block.input);
          if (block.name === 'search_news' && Array.isArray(out)) {
            for (const a of out as Array<{ id: string }>) seenNews.add(a.id);
          }
          results.push({ type: 'tool_result', tool_use_id: block.id, content: JSON.stringify(out) });
        } catch (err) {
          results.push({ type: 'tool_result', tool_use_id: block.id, content: err instanceof Error ? err.message : String(err), is_error: true });
        }
      }
      // すべてのツール結果を 1 つのユーザーメッセージで返す
      messages.push({ role: 'user', content: results });
    }
    return { answer: `ツール呼び出しの上限に達したため、回答を完了できませんでした。質問を絞って再度お試しください。\n\n${DISCLAIMER}`, citations: [], engine: 'llm' };
  }

  /** [n:ID] 引用を番号付きに置き換え、出典リストを作る */
  private finalize(text: string, allowed: Set<string>): AssistantResponse {
    const citations: AssistantCitation[] = [];
    const answer = text.replace(/\[n:([\w:-]+)\]/g, (_, id: string) => {
      const article = this.ctx.news.get(id);
      if (!article || !allowed.has(id)) return '';
      let idx = citations.findIndex((c) => c.id === id);
      if (idx < 0) {
        citations.push({ kind: 'news', id, label: article.headlineJa ?? article.headline });
        idx = citations.length - 1;
      }
      return `[${idx + 1}]`;
    });
    return { answer: `${answer.trim()}\n\n${DISCLAIMER}`, citations, engine: 'llm' };
  }

  // ------------------------------------------------------------------
  // ルールベース（LLM 未設定時）
  // ------------------------------------------------------------------

  ruleBased(question: string): AssistantResponse {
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
    const mixed = this.ctx.market.instruments.some((i) => (this.ctx.sourceOf?.(i.id).kind ?? 'sim') !== 'sim');
    const note = (data: DataKind, asOf?: string) => (!mixed ? '' : data === 'simulated' ? '［シミュレーション］' : data === 'end_of_day' && asOf ? `［${asOf.split(' ')[0]} の終値］` : '');
    const quoteLine = (id: string) => {
      const q = quoteSummary(this.ctx, id);
      return q ? `- **${q.name}** ${q.last.toLocaleString('ja-JP')}（${fmtPct(q.changePct)}）${note(q.data, q.asOf)}` : null;
    };
    const newsLines = (opts: Parameters<typeof newsSummary>[1]) =>
      newsSummary(this.ctx, opts).map((n) => `- ${n.time} ${n.headline} ${cite(n.id, n.headline)}`);

    const tickers = this.heuristic.tagTickers(question);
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
          const movers = topMovers(this.ctx, { region: inst.region, assetClass: 'equity', direction: wantsDown ? 'down' : 'up', limit: 3 });
          if (movers.length) {
            lines.push(`${wantsDown ? '値下がり' : '値上がり'}寄与の大きい銘柄:`);
            for (const m of movers) lines.push(`- ${m.name}（${fmtPct(m.changePct)}）${note(m.data)}`);
          }
        }
        lines.push('');
      }
    } else if (/指標|カレンダー|予定|発表|イベント/.test(question)) {
      const events = economicCalendar(this.ctx, { daysBack: 0, daysAhead: 2, minImportance: 2 }).slice(0, 8);
      lines.push(`### 今後の主な経済指標${note('simulated')}`);
      for (const e of events) lines.push(`- ${e.time} [${e.country}] ${e.name}（予想 ${e.forecast ?? '-'}${e.unit} / 前回 ${e.previous ?? '-'}${e.unit}）`);
    } else if (wantsUp || wantsDown) {
      const dir = wantsDown ? 'down' : 'up';
      lines.push(`### ${wantsDown ? '値下がり' : '値上がり'}率上位（株式）`);
      for (const m of topMovers(this.ctx, { assetClass: 'equity', direction: dir, limit: 5 })) lines.push(`- ${m.name}（${fmtPct(m.changePct)}）${m.sector ? ` ${m.sector}` : ''}${note(m.data)}`);
      const related = newsLines({ hours: 6, limit: 3, minImpact: 40 });
      if (related.length) lines.push('', '注目ニュース:', ...related);
    } else {
      const ov = marketOverview(this.ctx);
      lines.push('### マーケット概況');
      for (const q of ov.indices.slice(0, 8)) lines.push(`- **${q.name}** ${q.last.toLocaleString('ja-JP')}（${fmtPct(q.changePct)}）${note(q.data, q.asOf)}`);
      lines.push(`- センチメント指数: **${ov.sentiment.score}**（${ov.sentiment.label}）`);
      const related = newsLines({ hours: 6, limit: 4, minImpact: 40 });
      if (related.length) lines.push('', '注目ニュース:', ...related);
    }

    lines.push('', '※ ルールベースの簡易応答です。サーバーに Claude API の認証情報を設定すると、AI が質問を理解して自然文で回答します。', DISCLAIMER);
    return { answer: lines.join('\n').replace(/\n{3,}/g, '\n\n'), citations, engine: 'rule' };
  }
}
