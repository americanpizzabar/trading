import Anthropic from '@anthropic-ai/sdk';

// Claude API クライアントの生成。
// 認証情報は SDK の既定の解決順（ANTHROPIC_API_KEY → ANTHROPIC_AUTH_TOKEN → `ant auth login` のプロファイル）に従う。

export interface LlmSettings {
  enabled: boolean;
  /** AI アシスタント用モデル */
  assistantModel: string;
  /** ニュース付加処理（翻訳・要約・センチメント）用モデル */
  enrichModel: string;
}

export const DEFAULT_MODEL = 'claude-opus-5-5';

/** 拒否（refusal）時にサーバー側で代替モデルへ自動フォールバックする */
export const FALLBACK_BETA = 'server-side-fallback-2026-07-01' as const;

export function createClaudeClient(settings: LlmSettings): Anthropic | null {
  if (!settings.enabled) return null;
  return new Anthropic({ maxRetries: 2, timeout: 60_000 });
}

/** 応答のテキストブロックを連結して返す */
export function textOf(content: Anthropic.Beta.BetaContentBlock[]): string {
  return content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('');
}
