/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** API サーバーの URL（例: https://atlas-api.example.com）。未設定なら同じオリジン */
  readonly VITE_ATLAS_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
