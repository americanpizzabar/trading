import Anthropic from '@anthropic-ai/sdk';
import { answerByRules, DISCLAIMER, runTool, TOOL_DEFS, type HeuristicEnricher, type ToolContext } from '@atlas/engine';
import type { AssistantCitation, AssistantMessage, AssistantResponse } from '@atlas/shared';
import { FALLBACK_BETA, textOf } from '../ai/claude';

// AI アシスタント（仕様書 4.10）
// - LLM あり: Claude がツールでデータを取得し、出典付きで回答する（自前のツールループ）
// - LLM なし: ルールベースで主要データを要約して返す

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
    if (!this.client) return answerByRules(this.ctx, this.heuristic, last.content, 'サーバーに Claude API の認証情報を設定すると、AI が質問を理解して自然文で回答します。');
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
}
