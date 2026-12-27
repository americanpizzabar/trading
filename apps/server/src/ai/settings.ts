// Claude を使うときの設定（SDK を読み込まずに参照できるよう、クライアントとは分けておく）

export interface LlmSettings {
  enabled: boolean;
  /** AI アシスタント用モデル */
  assistantModel: string;
  /** ニュース付加処理（翻訳・要約・センチメント）用モデル */
  enrichModel: string;
}

export const DEFAULT_MODEL = 'claude-opus-5-5';
