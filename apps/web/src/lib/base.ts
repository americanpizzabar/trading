/**
 * API サーバーの URL。画面とサーバーを別の場所に置く場合に、ビルド時の環境変数 VITE_ATLAS_API_URL で指定する。
 * 未設定なら画面と同じ場所。
 */
export const API_BASE = (import.meta.env?.VITE_ATLAS_API_URL ?? '').trim().replace(/\/+$/, '');

/** サーバー内のパス（/v1/...）を API サーバーの URL に変換する。外部 URL はそのまま */
export const apiUrl = (path: string) => (path.startsWith('/v1/') ? `${API_BASE}${path}` : path);
